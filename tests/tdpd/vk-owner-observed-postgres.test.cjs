const test=require('node:test'),assert=require('node:assert/strict'),{randomUUID,createHash}=require('node:crypto');
require('ts-node/register/transpile-only');
const target=new URL(process.env.DATABASE_URL);assert.equal(target.hostname,'synthetic-db');assert.equal(target.pathname,'/vk_release_synthetic');
const {prisma:db,pool}=require('../../src/db.ts');
const {withPublicationPrincipal}=require('../../src/mcp/publication-principal.ts');
const {registerUnifiedPublicationTools}=require('../../src/mcp/tools/unified_publication_tools.ts');
const {productionUnifiedPublicationDeps}=require('../../src/services/unified_publication_prisma.ts');
const {loadAgentWorkspaceManifest}=require('../../src/services/agent_workspace_manifest.service.ts');
const {computePublicationPackageHash}=require('../../src/services/unified_publication_contract.ts');
const {deliveryTraceId}=require('../../src/services/publication_trace.ts');
const {McpServer}=require('@modelcontextprotocol/sdk/server/mcp.js'),{Client}=require('@modelcontextprotocol/sdk/client/index.js'),{InMemoryTransport}=require('@modelcontextprotocol/sdk/inMemory.js');
test.after(async()=>{await db.$disconnect();await pool.end();});
async function fixture(t){
 const nonce=randomUUID(),user=await db.user.create({data:{email:`native-owner-${nonce}@example.invalid`,name:'Fixture',password_hash:'not-a-login'}}),project=await db.project.create({data:{name:'Synthetic native Owner',slug:nonce}});
 await db.projectMember.create({data:{project_id:project.id,user_id:user.id,role:'owner'}});
 const principal={userId:user.id,actorId:`user:${user.id}`,projectId:project.id,profile:'publisher'};
 const channel=await db.socialChannel.create({data:{project_id:project.id,name:'Fixture',type:'vk',config:{vk_id:'-7654321'}}});
 const task=await db.contentItem.create({data:{project_id:project.id,channel_id:channel.id,type:'publication',draft_text:'Accepted clip',content_revision:2,accepted_revision:2,text_state:'accepted',status:'publishing',handoff_state:'ready',publication_mode:'owner_released',visual_state:'APPROVED',visual_placement:'clip',visual_decision_version:1,quality_report:{publication_task_delivery:{state:'provider_result_uncertain'},provider_result_uncertain:true,retained:'history'}}});
 const decision=await db.artDirectionDecision.create({data:{project_id:project.id,content_item_id:task.id,decision_version:1,source_content_revision:2,channel:'vk',placement:'clip',decision:'SOURCE_REQUIRED',reason:'Fixture',actor_id:principal.actorId}});
 const media='a'.repeat(64),videoUrl='https://assets.example.invalid/clip.mp4',asset=await db.imageAsset.create({data:{project_id:project.id,content_item_id:task.id,decision_id:decision.id,content_revision:2,placement:'clip',prompt:'Fixture',file_url:videoUrl,status:'approved',provenance:{planner_storage:{sha256:media,mime_type:'video/mp4'}}}});
 await db.contentItem.update({where:{id:task.id},data:{selected_asset_id:asset.id}});
 const packageHash=computePublicationPackageHash({projectId:project.id,taskId:task.id,channelId:channel.id,placement:'clip',text:task.draft_text,mediaSha256:media});
 await db.workflowEvent.create({data:{project_id:project.id,content_item_id:task.id,actor_id:principal.actorId,command:'ba_approve_publication',idempotency_key:'original-send',after_state:{package_hash:packageHash}}});
 const payload={placement:'clip',text:task.draft_text,videoUrl},binding={projectId:project.id,provider:'vk',accountId:'-7654321',installationId:'synthetic-fixture',taskId:task.id,attemptId:task.id,jobId:null,workItemId:null,generation:1,revision:2,packageDigest:createHash('sha256').update(JSON.stringify(payload)).digest('hex'),manifest:`vk-planner-task-${task.id}`,key:'original-send'};
 const traceId=deliveryTraceId(binding);
 await db.workflowEvent.create({data:{project_id:project.id,content_item_id:task.id,actor_id:principal.actorId,command:'publication_delivery_trace',after_state:{version:1,projectId:project.id,taskId:task.id,traceId,at:new Date().toISOString(),event:'verification_failed',elapsedMs:100,causeCode:'RPD_OPERATION_FAILED'}}});
 const attempt=await db.deliveryAttempt.create({data:{project_id:project.id,content_item_id:task.id,channel_id:channel.id,mode:'manual',status:'verification_required',idempotency_key:'synthetic-unknown',attempt_number:1,requires_manual_confirmation:true,error_message:'Retained unknown'}});
 const prior={...process.env};Object.assign(process.env,{VK_DELIVERY_ENDPOINT:'https://synthetic.invalid/deliver',VK_DELIVERY_BEARER_TOKEN:'SYNTHETIC_SECRET_CANARY',VK_DELIVERY_INSTALLATION_ID:'synthetic-fixture',VK_DELIVERY_PROJECT_ID:String(project.id),VK_DELIVERY_ACCOUNT_ID:'-7654321'});
 let network=0,mutate=null,observation=true;
 t.mock.method(global,'fetch',async(url,options)=>{network++;assert.equal(new URL(url).pathname,'/verify-publication');assert.equal(options.method,'POST');const body=JSON.parse(options.body);assert.deepEqual(body.binding,binding);assert.equal(body.traceId,traceId);if(mutate)await mutate();return Response.json({protocol:'planner-vk-publication-verification/1',binding,traceId,state:'NEEDS_OWNER_ATTESTATION',retryAllowed:false,nativeReadOnly:true,collectionComplete:false,...(observation?{observed:{objectId:'clip-7654321_987',publicUrl:'https://vk.com/clip-7654321_987'}}:{})});});
 const server=new McpServer({name:'native-owner-acceptance',version:'1'});registerUnifiedPublicationTools(server,principal,async()=>productionUnifiedPublicationDeps());
 const client=new Client({name:'fixture',version:'1'}),[a,b]=InMemoryTransport.createLinkedPair();await server.connect(a);await client.connect(b);
 const manifest=(await loadAgentWorkspaceManifest(project.id,user.id)).checksum;
 const input={projectId:project.id,taskId:task.id,traceId,verifyExisting:true,confirmedPermalink:'https://vk.ru/clip-7654321_987',ownerAttestation:{expectedAcceptedRevision:2,expectedPackageHash:packageHash,expectedManifestChecksum:manifest,expectedFactSha256:null,ownerConfirmationReference:'Synthetic Owner explicitly confirms this exact existing object',idempotencyKey:'synthetic-observed-owner'}};
 t.after(async()=>{await client.close();await server.close();for(const key of Object.keys(process.env))if(!(key in prior))delete process.env[key];Object.assign(process.env,prior);await db.project.delete({where:{id:project.id}});await db.user.delete({where:{id:user.id}});});
 const call=(args=input,p=principal)=>withPublicationPrincipal(p,()=>client.callTool({name:'ba_reconcile_publication',arguments:args}));
 return{user,project,channel,task,asset,attempt,principal,input,call,get network(){return network;},set mutate(fn){mutate=fn;},set observation(value){observation=value;}};
}
const data=r=>r.structuredContent||JSON.parse(r.content[0].text);
async function state(f){return{task:await db.contentItem.findUnique({where:{id:f.task.id}}),attempt:await db.deliveryAttempt.findUnique({where:{id:f.attempt.id}}),events:await db.workflowEvent.findMany({where:{project_id:f.project.id},orderBy:{id:'asc'}})};}
async function noFact(f,r){assert.equal(r.isError,true,JSON.stringify(r));assert.equal(await db.publicationFact.count({where:{content_item_id:f.task.id}}),0);assert.ok(!JSON.stringify(r).includes('SYNTHETIC_SECRET_CANARY'));}
test('OAPG01 actual Publisher MCP creates real manual fact, preserves uncertain custody, returns provenance; replay never re-reads or resends',async t=>{
 const f=await fixture(t),before=await state(f),r=await f.call();assert.notEqual(r.isError,true,JSON.stringify(r));const p=data(r),fact=await db.publicationFact.findUnique({where:{content_item_id:f.task.id}});
 assert.equal(p.factId,fact.id);assert.equal(p.permalink,'https://vk.com/clip-7654321_987');assert.equal(p.receipt_verified,false);assert.equal(p.publication_fact.publication_origin,'owner_attested_v1');assert.equal(p.publication_fact.manual_confirmation.revision_binding,'external_object_only');assert.equal(p.publication_fact.manual_confirmation.time_basis,'REGISTERED_NATIVE_CONFIRMATION_TIME');assert.equal(fact.confirmation_mode,'manual');assert.equal(fact.provider_object_id,'clip-7654321_987');
 const after=await state(f);assert.deepEqual(after.attempt,before.attempt);assert.deepEqual(after.task.quality_report,before.task.quality_report);for(const row of before.events)assert.deepEqual(after.events.find(e=>e.id===row.id),row);assert.equal(after.events.some(e=>e.command==='publication_delivery_trace'&&e.after_state.event==='receipt_verified'),false);assert.equal(f.network,1);
 const replay=await f.call();assert.notEqual(replay.isError,true,JSON.stringify(replay));assert.equal(data(replay).factId,fact.id);assert.equal(data(replay).replayed,true);assert.equal(f.network,1);assert.deepEqual(await state(f),after);
 const conflict=await f.call({...f.input,ownerAttestation:{...f.input.ownerAttestation,ownerConfirmationReference:'A changed assertion under the original key'}});assert.equal(conflict.isError,true);assert.equal(f.network,1);
 const {default:writer}=require('../../src/services/publication_fact.service.ts');await assert.rejects(writer.record({projectId:f.project.id,taskId:f.task.id,actorId:f.principal.actorId,artifactKind:'video',outcome:'published',confirmationMode:'automatic',publishedAt:new Date().toISOString(),publicUrl:fact.public_url,providerObjectId:fact.provider_object_id,correctionReason:'Synthetic fake transport takeover'}),/TRANSPORT_PRESERVED/);
});
test('OAPG02 absent native observation cannot create fact or edit original trace',async t=>{const f=await fixture(t),before=await state(f);f.observation=false;await noFact(f,await f.call());assert.deepEqual(await state(f),before);assert.equal(f.network,1);});
for(const change of ['member','demo','profile','manifest','package','revision','foreign-url'])test(`OAPG03 ${change} fails before native observation`,async t=>{
 const f=await fixture(t);let args=f.input,p=f.principal;
 if(change==='member')await db.projectMember.update({where:{project_id_user_id:{project_id:f.project.id,user_id:f.user.id}},data:{role:'publisher'}});
 if(change==='demo')await db.user.update({where:{id:f.user.id},data:{is_demo:true}});
 if(change==='profile')p={...p,profile:'writer'};
 if(change==='foreign-url')args={...args,confirmedPermalink:'https://vk.com/clip-999_987'};
 if(['manifest','package','revision'].includes(change))args={...args,ownerAttestation:{...args.ownerAttestation,...(change==='manifest'?{expectedManifestChecksum:'sha256:'+'f'.repeat(64)}:change==='package'?{expectedPackageHash:'f'.repeat(64)}:{expectedAcceptedRevision:3})}};
 await noFact(f,await f.call(args,p));assert.equal(f.network,0);
});
for(const change of ['revision','member','asset'])test(`OAPG04 concurrent ${change} change after native read rolls back accounting`,async t=>{
 const f=await fixture(t);f.mutate=async()=>{if(change==='revision')await db.contentItem.update({where:{id:f.task.id},data:{draft_text:'Changed caption'}});if(change==='member')await db.projectMember.update({where:{project_id_user_id:{project_id:f.project.id,user_id:f.user.id}},data:{role:'editor'}});if(change==='asset')await db.imageAsset.update({where:{id:f.asset.id},data:{status:'candidate'}});};await noFact(f,await f.call());assert.equal(f.network,1);assert.equal((await db.deliveryAttempt.findUnique({where:{id:f.attempt.id}})).status,'verification_required');
});
test('OAPG05 another task canonical object blocks attestation without reassignment',async t=>{
 const f=await fixture(t),other=await db.contentItem.create({data:{project_id:f.project.id,channel_id:f.channel.id,type:'publication',status:'published'}});
 await db.publicationFact.create({data:{project_id:f.project.id,content_item_id:other.id,channel_id:f.channel.id,artifact_kind:'video',outcome:'published',public_url:'https://vk.ru/clip-7654321_987',provider_object_id:'clip-7654321_987',confirmation_mode:'automatic',confirmed_by:f.principal.actorId}});
 await noFact(f,await f.call());
});
test('OAPG06 storage failure rolls back real fact, task update and audit together',async t=>{
 const f=await fixture(t),before=await state(f),name=`synthetic_native_${f.project.id}`;
 await db.$executeRawUnsafe(`CREATE FUNCTION planner.${name}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.project_id = ${f.project.id} AND NEW.command='owner_manual_publication.confirmed' THEN RAISE EXCEPTION 'SYNTHETIC_PRIVATE_FAULT'; END IF; RETURN NEW; END $$`);
 await db.$executeRawUnsafe(`CREATE TRIGGER ${name} BEFORE INSERT ON planner.workflow_events FOR EACH ROW EXECUTE FUNCTION planner.${name}()`);
 try{await noFact(f,await f.call());assert.deepEqual(await state(f),before);}finally{await db.$executeRawUnsafe(`DROP TRIGGER ${name} ON planner.workflow_events`);await db.$executeRawUnsafe(`DROP FUNCTION planner.${name}()`);}
});

test('OAPG07 parallel same task confirmations create one canonical fact and one attestation authority',async t=>{
 const f=await fixture(t),results=await Promise.all([f.call(),f.call()]);assert.ok(results.some(r=>!r.isError),JSON.stringify(results));assert.equal(await db.publicationFact.count({where:{content_item_id:f.task.id}}),1);assert.equal(await db.workflowEvent.count({where:{project_id:f.project.id,command:'owner_manual_publication.confirmed'}}),1);
 const prior=f.network,replay=await f.call();assert.notEqual(replay.isError,true,JSON.stringify(replay));assert.equal(data(replay).replayed,true);assert.equal(f.network,prior);
});
test('OAPG08 reciprocal generic writer cannot adopt an Owner-attested Clip through either URL or object ID',async t=>{
 const f=await fixture(t),result=await f.call();assert.notEqual(result.isError,true,JSON.stringify(result));const other=await db.contentItem.create({data:{project_id:f.project.id,channel_id:f.channel.id,type:'publication',status:'drafted'}}),{default:writer}=require('../../src/services/publication_fact.service.ts');
 for(const identity of [{publicUrl:'https://vk.ru/clip-7654321_987'},{providerObjectId:'clip-7654321_987',publicUrl:'https://vk.com/clip-7654321_999'}])await assert.rejects(writer.record({projectId:f.project.id,taskId:other.id,actorId:f.principal.actorId,artifactKind:'video',outcome:'published',confirmationMode:'automatic',publishedAt:new Date().toISOString(),...identity}),/OBJECT_CONFLICT/);
 assert.equal(await db.publicationFact.count({where:{content_item_id:other.id}}),0);
});
