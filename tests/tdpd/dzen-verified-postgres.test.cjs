const test=require('node:test'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),path=require('node:path');
const url=new URL(process.env.DATABASE_URL);assert.equal(url.hostname,'synthetic-db');assert.equal(url.pathname,'/shared_browser_synthetic');
const base=process.env.PLANNER_DIST||'/opt/planner/dist';
const {prisma:db,pool}=require(path.join(base,'db.js'));
const {preparePublication,approvePublication}=require(path.join(base,'services/unified_publication.service.js'));
const {productionUnifiedPublicationDeps}=require(path.join(base,'services/unified_publication_prisma.js'));
const {publishVerifiedDzenTask,reconcileVerifiedDzenTask}=require(path.join(base,'services/dzen_verified_delivery.js'));
const {dzenTextHash}=require(path.join(base,'services/dzen_verification_contract.js'));
const originalFetch=global.fetch;
test.after(async()=>{global.fetch=originalFetch;await db.$disconnect();await pool.end();});
async function fixture(t){
 const nonce=randomUUID(),sha='a'.repeat(64),body='# Synthetic title\n\nSynthetic accepted body.';
 const user=await db.user.create({data:{email:`dzen-synthetic-${nonce}@example.invalid`,name:'Synthetic Owner',password_hash:'not-a-login'}});
 const project=await db.project.create({data:{name:'Synthetic Dzen verified delivery',slug:'dzen-synthetic-'+nonce}});
 t.after(async()=>{global.fetch=originalFetch;await db.project.delete({where:{id:project.id}});await db.user.delete({where:{id:user.id}});});
 await db.projectMember.create({data:{project_id:project.id,user_id:user.id,role:'owner'}});
 const channel=await db.socialChannel.create({data:{project_id:project.id,name:'synthetic_dzen',type:'dzen',is_active:true,config:{channel_id:'fixture-account'}}});
 const task=await db.contentItem.create({data:{project_id:project.id,channel_id:channel.id,type:'publication',item_key:'dzen-'+nonce,title:'Synthetic title',draft_text:body,
  content_revision:2,accepted_revision:2,text_state:'accepted',status:'ready_for_execution',publication_mode:'approval_required',handoff_state:'ready',visual_state:'APPROVED',visual_placement:'article_cover',visual_decision_version:1}});
 const actorId='user:'+user.id,scope={projectId:project.id,taskId:task.id,actorId};
 const decision=await db.artDirectionDecision.create({data:{project_id:project.id,content_item_id:task.id,decision_version:1,source_content_revision:2,channel:'dzen',placement:'article_cover',decision:'GENERATE',status:'active',actor_id:actorId,reason:'Synthetic approved image'}});
 const asset=await db.imageAsset.create({data:{project_id:project.id,content_item_id:task.id,decision_id:decision.id,content_revision:2,placement:'article_cover',prompt:'Synthetic',status:'approved',file_url:'https://assets.example.invalid/fixture.jpg',provenance:{planner_storage:{sha256:sha,mime_type:"image/jpeg",byte_size:1234}}}});
 await db.contentItem.update({where:{id:task.id},data:{selected_asset_id:asset.id}});
 Object.assign(process.env,{DZEN_DELIVERY_ENDPOINT:'https://adapter.example.invalid/dzen/deliver',DZEN_DELIVERY_BEARER_TOKEN:'fixture-token',DZEN_DELIVERY_INSTALLATION_ID:'fixture-slot',DZEN_DELIVERY_PROJECT_ID:String(project.id),DZEN_DELIVERY_ACCOUNT_ID:'fixture-account'});
 const principal={userId:user.id,actorId,profile:'publisher',projectId:project.id},deps=productionUnifiedPublicationDeps();
 const preview=await preparePublication({projectId:project.id,taskId:task.id},principal,deps);assert.deepEqual(preview.blockers,[]);
 const key='fixture-'+nonce;await approvePublication({projectId:project.id,taskId:task.id,packageHash:preview.packageHash,idempotencyKey:key},principal,deps);
 return{...scope,key,body,sha,objectId:'fixture-'+nonce,principal,assetId:asset.id,task,project};
}
function reply(f,request,verify=false,proofChange={}){
 const p=JSON.parse(request.body),b=p.binding,at=new Date().toISOString(),publicUrl='https://dzen.ru/a/'+f.objectId;
 const verification={protocol:'dzen-native-publication/1',accountId:b.accountId,objectId:f.objectId,publicUrl,titleSha256:dzenTextHash(p.payload.title??''),bodySha256:dzenTextHash(p.payload.text),mediaSha256:p.payload.imageSha256??null,observedAt:at,timestampBasis:'confirmation_time',accountBasis:'native_public_author',...proofChange};
 return new Response(JSON.stringify({state:verify?'VERIFIED':'custody_acknowledged',...(verify?{protocol:'planner-dzen-publication-verification/1',binding:b,traceId:p.traceId}:{}),receipt:{attemptId:b.attemptId,generation:b.generation,packageDigest:b.packageDigest,objectId:f.objectId,publicUrl,publishedAt:at,verification}}),{status:200});
}
test('DZEN-PG01 exact verified send atomically writes actual canonical fact/attempt/audit and replay never sends',async t=>{
 const f=await fixture(t);let sends=0;
 global.fetch=async(endpoint,request)=>{assert.equal(endpoint,process.env.DZEN_DELIVERY_ENDPOINT);sends++;const b=JSON.parse(request.body).binding;
  const attempt=await db.deliveryAttempt.findUnique({where:{id:b.attemptId}});assert.equal(attempt.status,'started');assert.equal(attempt.content_item_id,f.taskId);
  const retained=await db.workflowEvent.findFirst({where:{project_id:f.projectId,content_item_id:f.taskId,command:'dzen.verified_send_claim'}});assert.equal(retained.after_state.jobId,b.jobId);
  return reply(f,request);};
 const result=await publishVerifiedDzenTask(f,f.key);assert.equal(result.outcome,'published',JSON.stringify(result));assert.equal(result.receipt_verified,true);
 const fact=await db.publicationFact.findUnique({where:{content_item_id:f.taskId}});assert.equal(result.factId,fact.id);assert.equal(result.permalink,fact.public_url);assert.equal(fact.confirmation_mode,'automatic');assert.equal(fact.provider_object_id,f.objectId);
 assert.equal((await db.contentItem.findUnique({where:{id:f.taskId}})).status,'published');
 assert.equal((await db.deliveryAttempt.findFirst({where:{content_item_id:f.taskId}})).status,'delivered');
 const event=await db.workflowEvent.findFirst({where:{content_item_id:f.taskId,command:'dzen.verified_publication'}});assert.equal(event.after_state.fact_id,fact.id);assert.equal(event.after_state.receipt_verified,true);
 assert.equal((await publishVerifiedDzenTask(f,'another-key-is-not-another-send')).factId,fact.id);assert.equal(sends,1);
});
test('DZEN-PG02 lost response keeps the original durable attempt; only read-only verification can finish it',async t=>{
 const f=await fixture(t);let sends=0,reads=0,original;
 global.fetch=async(endpoint,request)=>{sends++;original=JSON.parse(request.body);throw Error('fixture network timeout; fixture-token must not escape');};
 const unknown=await publishVerifiedDzenTask(f,f.key);assert.equal(unknown.outcome,'uncertain_after_submit');assert.equal(JSON.stringify(unknown).includes('fixture-token'),false);
 assert.equal((await db.deliveryAttempt.findFirst({where:{content_item_id:f.taskId}})).status,'uncertain');assert.equal(await db.publicationFact.count({where:{content_item_id:f.taskId}}),0);
 await publishVerifiedDzenTask(f,'fresh-key-cannot-bypass');assert.equal(sends,1);
 global.fetch=async(endpoint,request)=>{reads++;assert.equal(endpoint,'https://adapter.example.invalid/dzen/verify-publication');assert.deepEqual(JSON.parse(request.body).binding,original.binding);return reply(f,request,true);};
 const result=await reconcileVerifiedDzenTask(f);assert.equal(result.state,'VERIFIED',JSON.stringify(result));assert.ok(result.factId);assert.equal(reads,1);assert.equal(sends,1);
 assert.equal(await db.deliveryAttempt.count({where:{content_item_id:f.taskId}}),1);assert.equal(await db.workflowEvent.count({where:{content_item_id:f.taskId,command:'dzen.verification_required'}}),1);
});
test('DZEN-PG03 two concurrent owner calls create at most one attempt and one Submit',async t=>{
 const f=await fixture(t);let sends=0;global.fetch=async(endpoint,request)=>{sends++;await new Promise(r=>setTimeout(r,40));return reply(f,request);};
 const results=await Promise.all([publishVerifiedDzenTask(f,f.key),publishVerifiedDzenTask(f,f.key)]);
 assert.ok(results.some(x=>x.outcome==='published'),JSON.stringify(results));assert.equal(sends,1);assert.equal(await db.deliveryAttempt.count({where:{content_item_id:f.taskId}}),1);assert.equal(await db.publicationFact.count({where:{content_item_id:f.taskId}}),1);
});
test('DZEN-PG04 a changed accepted revision after provider send cannot receive a fact',async t=>{
 const f=await fixture(t);global.fetch=async(endpoint,request)=>{await db.contentItem.update({where:{id:f.taskId},data:{content_revision:3}});return reply(f,request);};
 const result=await publishVerifiedDzenTask(f,f.key);assert.equal(result.outcome,'uncertain_after_submit');assert.equal(await db.publicationFact.count({where:{content_item_id:f.taskId}}),0);
});
test('DZEN-PG05 foreign native account never writes a canonical fact',async t=>{
 const f=await fixture(t);global.fetch=async(endpoint,request)=>reply(f,request,false,{accountId:'foreign'});
 const result=await publishVerifiedDzenTask(f,f.key);assert.equal(result.outcome,'uncertain_after_submit');assert.equal(await db.publicationFact.count({where:{content_item_id:f.taskId}}),0);
});
test('DZEN-PG06 non-Owner never allocates an attempt or calls the provider',async t=>{
 const f=await fixture(t);let calls=0;global.fetch=async()=>{calls++;throw Error('must not call');};
 const userId=Number(f.actorId.slice(5));await db.projectMember.update({where:{project_id_user_id:{project_id:f.projectId,user_id:userId}},data:{role:'editor'}});
 const result=await publishVerifiedDzenTask(f,f.key);assert.equal(result.outcome,'blocked');assert.equal(result.reason,'OWNER_REQUIRED');assert.equal(calls,0);assert.equal(await db.deliveryAttempt.count({where:{content_item_id:f.taskId}}),0);
});
test('DZEN-PG07 canonical fact readback requires the matching immutable verification audit',async t=>{
 const f=await fixture(t);global.fetch=async(endpoint,request)=>reply(f,request);
 const result=await publishVerifiedDzenTask(f,f.key);assert.equal(result.outcome,'published',JSON.stringify(result));
 const service=require(path.join(base,'services/publication_fact.service.js')).default;
 const fact=await service.get(f.projectId,f.taskId,f.actorId);assert.equal(fact.receipt_verified,true);assert.equal(fact.verification.original_attempt_id,(await db.deliveryAttempt.findFirst({where:{content_item_id:f.taskId}})).id);
 await db.publicationFact.update({where:{id:result.factId},data:{public_url:'https://dzen.ru/a/different-object'}});
 const altered=await service.get(f.projectId,f.taskId,f.actorId);assert.equal(altered.receipt_verified,false);assert.equal(altered.verification.state,'INCONSISTENT_EVIDENCE');
});
test('DZEN-PG08 a later identical approval never replaces the original claim during reconciliation',async t=>{
 const f=await fixture(t);let sends=0;global.fetch=async()=>{sends++;throw Error('fixture lost response');};
 await publishVerifiedDzenTask(f,f.key);
 const deps=productionUnifiedPublicationDeps(),preview=await preparePublication({projectId:f.projectId,taskId:f.taskId},f.principal,deps);
 await approvePublication({projectId:f.projectId,taskId:f.taskId,packageHash:preview.packageHash,idempotencyKey:'later-approval-'+f.key},f.principal,deps);
 global.fetch=async(endpoint,request)=>{assert.equal(endpoint,'https://adapter.example.invalid/dzen/verify-publication');return reply(f,request,true);};
 const result=await reconcileVerifiedDzenTask(f);assert.equal(result.state,'VERIFIED',JSON.stringify(result));assert.equal(sends,1);assert.equal(await db.deliveryAttempt.count({where:{content_item_id:f.taskId}}),1);
});
test('DZEN-PG09 independently failed text/image guards are reported together without provider access',async t=>{
 const f=await fixture(t);let calls=0;global.fetch=async()=>{calls++;throw Error('must not call');};
 await db.contentItem.update({where:{id:f.taskId},data:{text_state:'draft'}});await db.imageAsset.update({where:{id:f.assetId},data:{status:'candidate'}});
 const result=await publishVerifiedDzenTask(f,f.key);assert.equal(result.outcome,'blocked');assert.deepEqual(result.operatorDiagnostic.guardFailures.map(x=>x.code),['DZEN_TEXT_NOT_ACCEPTED','DZEN_ASSET_NOT_APPROVED']);assert.equal(calls,0);assert.equal(await db.deliveryAttempt.count({where:{content_item_id:f.taskId}}),0);
});
test('DZEN-PG10 missing original claim gives a closed actionable blocker without native access',async t=>{
 const f=await fixture(t);let calls=0;global.fetch=async()=>{calls++;throw Error('must not call');};await assert.rejects(reconcileVerifiedDzenTask(f),/DZEN_ORIGINAL_CLAIM_REQUIRED/);assert.equal(calls,0);assert.equal(await db.deliveryAttempt.count({where:{content_item_id:f.taskId}}),0);
});
test('DZEN-PG11 a generic fact request cannot forge reserved native verification provenance',async t=>{
 const f=await fixture(t),service=require(path.join(base,'services/publication_fact.service.js')).default;
 await assert.rejects(service.record({projectId:f.projectId,taskId:f.taskId,actorId:f.actorId,artifactKind:'article',outcome:'published',confirmationMode:'automatic',publishedAt:new Date().toISOString(),publicUrl:'https://dzen.ru/a/fixture-public',providerObjectId:'fixture-public',evidence:{type:'api',ref:'dzen-registered-native:sha256:'+'a'.repeat(64)}}),/DZEN_NATIVE_FACT_POLICY_REQUIRED/);assert.equal(await db.publicationFact.count({where:{content_item_id:f.taskId}}),0);
});

test('DZEN-PG12 Owner continuation retains original claim and one authorization then persists actual verified fact',async t=>{const f=await fixture(t);let initial;
 global.fetch=async(_endpoint,request)=>{initial=JSON.parse(request.body);throw Error('synthetic early response lost');};await publishVerifiedDzenTask(f,f.key);
 const claimBefore=await db.workflowEvent.findFirst({where:{content_item_id:f.taskId,command:'dzen.verified_send_claim'}});let continuations=0,reads=0;
 global.fetch=async(endpoint,request)=>{assert.equal(endpoint,'https://adapter.example.invalid/dzen/verify-publication');const body=JSON.parse(request.body);assert.deepEqual(body.binding,initial.binding);if(!body.continuation){reads++;return new Response(JSON.stringify({code:'RPD_DZEN_EDITOR_OBJECT_NOT_RECORDED',traceId:body.traceId,binding:body.binding,originalTraceSha256:'c'.repeat(64),editorInspection:{protocol:'dzen-editor-inspection/1',accountMatched:true,articleChoices:1,articleTarget:'unspecified',articleHrefPath:null,blockedWrites:1}}),{status:409});}
 continuations++;assert.equal(body.continuation.actorId,f.actorId);assert.equal(body.continuation.acceptPossibleBlankDraft,true);const audit=await db.workflowEvent.findUnique({where:{id:body.continuation.authorizationId}});assert.equal(audit.command,'dzen.pre_submit_continuation');assert.equal(audit.content_item_id,f.taskId);return reply(f,request,true);};
 const result=await reconcileVerifiedDzenTask(f,true);assert.equal(result.state,'VERIFIED',JSON.stringify(result));assert.equal(result.receipt_verified,true);assert.equal(continuations,1);assert.equal(reads,1);assert.equal(await db.deliveryAttempt.count({where:{content_item_id:f.taskId}}),1);assert.deepEqual((await db.workflowEvent.findUnique({where:{id:claimBefore.id}})).after_state,claimBefore.after_state);assert.equal(await db.workflowEvent.count({where:{content_item_id:f.taskId,command:'dzen.pre_submit_continuation'}}),1);const fact=await db.publicationFact.findUnique({where:{content_item_id:f.taskId}});assert.equal(fact.id,result.factId);});
test('DZEN-PG13 changed package cannot obtain a continuation authorization',async t=>{const f=await fixture(t);global.fetch=async()=>{throw Error('synthetic early failure');};await publishVerifiedDzenTask(f,f.key);await db.contentItem.update({where:{id:f.taskId},data:{draft_text:f.body+' changed'}});await assert.rejects(reconcileVerifiedDzenTask(f,true));assert.equal(await db.workflowEvent.count({where:{content_item_id:f.taskId,command:'dzen.pre_submit_continuation'}}),0);});
