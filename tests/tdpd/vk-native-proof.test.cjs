const test=require('node:test'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
process.env.DATABASE_URL='postgresql://synthetic:synthetic@127.0.0.1:1/synthetic';process.env.TELEGRAM_BOT_TOKEN='123:synthetic';require('ts-node/register/transpile-only');
const {verifyVkRemotePublication}=require('../../src/services/vk_publication_verification.client.ts');const {deliveryTraceId}=require('../../src/services/publication_trace.ts');
const env={VK_DELIVERY_ENDPOINT:'https://synthetic.invalid/deliver',VK_DELIVERY_BEARER_TOKEN:'CANARY_SECRET',VK_DELIVERY_INSTALLATION_ID:'fixture',VK_DELIVERY_PROJECT_ID:'9',VK_DELIVERY_ACCOUNT_ID:'-987'};
const payload={placement:'clip',text:'Approved',videoUrl:'https://media.invalid/approved.mp4'};
const binding={projectId:9,provider:'vk',accountId:'-987',installationId:'fixture',taskId:42,attemptId:42,jobId:null,workItemId:null,generation:1,revision:2,packageDigest:createHash('sha256').update(JSON.stringify(payload)).digest('hex'),manifest:'vk-planner-task-42',key:'original-send'};
const input={projectId:9,taskId:42,accountId:'-987',revision:2,text:'Approved',videoUrl:payload.videoUrl,idempotencyKey:'original-send',traceId:deliveryTraceId(binding)};
function result(body){return{protocol:'planner-vk-publication-verification/1',binding:body.binding,traceId:body.traceId,state:'VERIFIED',retryAllowed:false,nativeReadOnly:true,collectionComplete:false,receipt:{attemptId:42,generation:1,packageDigest:binding.packageDigest,objectId:'clip-987_9',publicUrl:'https://vk.com/clip-987_9',publishedAt:new Date().toISOString()},timestampBasis:'confirmation_time',observed:{objectId:'clip-987_9',publicUrl:'https://vk.com/clip-987_9'}};}
test('native verification uses only authenticated verification endpoint and preserves original binding',async()=>{let calls=0;const r=await verifyVkRemotePublication(input,{env,fetchImpl:async(url,options)=>{calls++;assert.equal(url.pathname,'/verify-publication');assert.equal(options.redirect,'error');const body=JSON.parse(options.body);assert.deepEqual(body.binding,binding);assert.equal(body.operation,undefined);return Response.json(result(body));}});assert.equal(calls,1);assert.equal(r.receipt.publicUrl,'https://vk.com/clip-987_9');});
test('provider response cannot change original version, object owner, kind, trace or freshness',async()=>{const changes=[r=>r.binding.revision++,r=>r.receipt.packageDigest='f'.repeat(64),r=>r.receipt.objectId='clip-988_9',r=>r.receipt.publicUrl='https://vk.com/wall-987_9',r=>r.traceId='f'.repeat(32),r=>r.receipt.publishedAt='2020-01-01T00:00:00.000Z',r=>r.observed.objectId='clip-987_10'];for(const mutate of changes)await assert.rejects(verifyVkRemotePublication(input,{env,fetchImpl:async(_url,options)=>{const r=result(JSON.parse(options.body));mutate(r);return Response.json(r);}}));});
test('unconfirmed response cannot smuggle a receipt; changed approved package never calls provider',async()=>{await assert.rejects(verifyVkRemotePublication(input,{env,fetchImpl:async(_url,options)=>{const r=result(JSON.parse(options.body));r.state='NEEDS_OWNER_ATTESTATION';return Response.json(r);}}));let calls=0;await assert.rejects(verifyVkRemotePublication({...input,videoUrl:'https://media.invalid/changed.mp4'},{env,fetchImpl:async()=>{calls++;throw Error('must not fetch');}}),/ORIGINAL_BINDING_MISMATCH/);assert.equal(calls,0);});
test('unconfirmed native observation never calls the canonical writer; stale package cannot commit a fact',async()=>{
 const db=require('../../src/db.ts').default,remote=require('../../src/services/vk_publication_verification.client.ts'),writer=require('../../src/services/publication_fact.service.ts').default,{computePublicationPackageHash}=require('../../src/services/unified_publication_contract.ts');
 const {reconcileVerifiedVkPublication}=require('../../src/services/vk_verified_reconciliation.ts');const time=new Date();
 const task={id:42,project_id:9,channel_id:17,channel:{id:17,project_id:9,type:'vk',is_active:true,config:{vk_id:'-987'},updated_at:time},selected_asset:{id:22,project_id:9,content_item_id:42,status:'approved',content_revision:2,file_url:payload.videoUrl,provenance:{planner_storage:{sha256:'b'.repeat(64)}},updated_at:time},status:'publishing',publication_mode:'owner_released',text_state:'accepted',accepted_revision:2,content_revision:2,visual_state:'APPROVED',visual_placement:'clip',draft_text:'Approved',publication_fact:null,published_link:null,updated_at:time};
 const packageHash=computePublicationPackageHash({projectId:9,taskId:42,channelId:17,placement:'clip',text:'Approved',mediaSha256:'b'.repeat(64)}),approval={id:31,idempotency_key:'original-send',after_state:{package_hash:packageHash}};
 const replacements=[[db.contentItem,'findFirst',async()=>task],[db.workflowEvent,'findFirst',async({where})=>where.command==='ba_approve_publication'?approval:null],[db.connectorDispatchJob,'findFirst',async()=>null],[db.workItem,'findFirst',async()=>null],[db.workflowEvent,'create',async()=>({id:1})]];const originals=replacements.map(([obj,key])=>obj[key]);const verify=remote.verifyVkRemotePublication,record=writer.record;let writes=0;
 try{for(const[obj,key,fn]of replacements)obj[key]=fn;remote.verifyVkRemotePublication=async()=>({state:'NEEDS_OWNER_ATTESTATION',retryAllowed:false});writer.record=async()=>{writes++;throw Error('must not write');};const scope={projectId:9,taskId:42,actorId:'user:8',traceId:input.traceId};assert.equal((await reconcileVerifiedVkPublication(scope)).state,'NEEDS_OWNER_ATTESTATION');assert.equal(writes,0);
 task.selected_asset.project_id=10;await assert.rejects(reconcileVerifiedVkPublication(scope),/SCOPE_CHANGED/);task.selected_asset.project_id=9;
 task.selected_asset.content_item_id=44;await assert.rejects(reconcileVerifiedVkPublication(scope),/SCOPE_CHANGED/);task.selected_asset.content_item_id=42;
 task.channel.project_id=10;await assert.rejects(reconcileVerifiedVkPublication(scope),/SCOPE_CHANGED/);task.channel.project_id=9;
 approval.after_state.package_hash='c'.repeat(64);await assert.rejects(reconcileVerifiedVkPublication(scope),/APPROVED_PACKAGE_CHANGED/);assert.equal(writes,0);
 }finally{replacements.forEach(([obj,key],i)=>obj[key]=originals[i]);remote.verifyVkRemotePublication=verify;writer.record=record;await db.$disconnect();}
});
test('canonical completion uses guarded writer and real fact ID; races and duplicate native object roll back',async()=>{
 const db=require('../../src/db.ts').default,remote=require('../../src/services/vk_publication_verification.client.ts'),writer=require('../../src/services/publication_fact.service.ts').default,{computePublicationPackageHash}=require('../../src/services/unified_publication_contract.ts');const {reconcileVerifiedVkPublication}=require('../../src/services/vk_verified_reconciliation.ts');const time=new Date();
 const task={id:42,project_id:9,channel_id:17,channel:{id:17,project_id:9,type:'vk',is_active:true,config:{vk_id:'-987'},updated_at:time},selected_asset:{id:22,project_id:9,content_item_id:42,status:'approved',content_revision:2,file_url:payload.videoUrl,provenance:{planner_storage:{sha256:'b'.repeat(64)}},updated_at:time},status:'publishing',publication_mode:'owner_released',text_state:'accepted',accepted_revision:2,content_revision:2,visual_state:'APPROVED',visual_placement:'clip',draft_text:'Approved',publication_fact:null,published_link:null,updated_at:time};
 const hash=computePublicationPackageHash({projectId:9,taskId:42,channelId:17,placement:'clip',text:'Approved',mediaSha256:'b'.repeat(64)});let read=0,race=false,collision=false,commits=0;const audits=[];
 const replacements=[[db.contentItem,'findFirst',async()=>{read++;return{...task,updated_at:race&&read>1?new Date(time.getTime()+1):time};}],[db.workflowEvent,'findFirst',async({where})=>where.command==='ba_approve_publication'?{id:31,idempotency_key:'original-send',after_state:{package_hash:hash}}:null],[db.connectorDispatchJob,'findFirst',async()=>null],[db.workItem,'findFirst',async()=>null],[db.projectMember,'findUnique',async()=>({role:'owner',user:{is_demo:false}})],[db.publicationFact,'findFirst',async()=>collision?{id:88}:null],[db.socialChannel,'updateMany',async()=>({count:1})],[db.imageAsset,'updateMany',async()=>({count:1})],[db.workflowEvent,'create',async({data})=>{audits.push(data);return{id:1};}],[db,'$queryRaw',async()=>[]]];
 const originals=replacements.map(([obj,key])=>obj[key]),verify=remote.verifyVkRemotePublication,record=writer.record;
 try{for(const[obj,key,fn]of replacements)obj[key]=fn;remote.verifyVkRemotePublication=async()=>({...result({binding,traceId:input.traceId}),binding});writer.record=async args=>{assert.equal(args.confirmationMode,'reconciled');assert.equal(args.publicUrl,'https://vk.com/clip-987_9');assert.match(args.evidence.ref,/^vk-registered-verification:sha256:/);await args.beforeWrite(db);await args.afterWrite(db,99);commits++;return{publication_fact:{id:99,public_url:args.publicUrl}};};const scope={projectId:9,taskId:42,actorId:'user:8',traceId:input.traceId};
 const r=await reconcileVerifiedVkPublication(scope);assert.equal(r.factId,99);assert.notEqual(r.factId,task.id);assert.equal(audits.some(a=>a.command==='publication_delivery_trace'&&a.after_state.event==='receipt_verified'),true);assert.equal(audits.some(a=>a.after_state.fact_id===99&&a.after_state.retry_allowed===false),true);
 race=true;read=0;await assert.rejects(reconcileVerifiedVkPublication(scope),/SCOPE_CHANGED/);assert.equal(commits,1);race=false;collision=true;read=0;await assert.rejects(reconcileVerifiedVkPublication(scope),/OBJECT_CONFLICT/);assert.equal(commits,1);
 }finally{replacements.forEach(([obj,key],i)=>obj[key]=originals[i]);remote.verifyVkRemotePublication=verify;writer.record=record;await db.$disconnect();}
});

test('task-route verification uses the immutable send claim, not an older unified approval; still no fact without native proof',async()=>{
 const db=require('../../src/db.ts').default,remote=require('../../src/services/vk_publication_verification.client.ts'),writer=require('../../src/services/publication_fact.service.ts').default;
 const{reconcileVerifiedVkPublication}=require('../../src/services/vk_verified_reconciliation.ts');const{computePublicationPackageHash}=require('../../src/services/unified_publication_contract.ts');
 const time=new Date(),media='b'.repeat(64),hash=text=>createHash('sha256').update(text).digest('hex');
 const task={id:42,project_id:9,channel_id:17,selected_asset_id:22,visual_decision_version:3,schedule_at:time,publish_at:time,
 channel:{id:17,project_id:9,type:'vk',is_active:true,config:{vk_id:'-987'},updated_at:time},selected_asset:{id:22,project_id:9,content_item_id:42,decision_id:19,status:'approved',content_revision:2,file_url:payload.videoUrl,provenance:{planner_storage:{sha256:media}},updated_at:time},status:'publishing',publication_mode:'owner_released',text_state:'accepted',accepted_revision:2,content_revision:2,visual_state:'APPROVED',visual_placement:'clip',draft_text:'Approved',publication_fact:null,published_link:null,updated_at:time};
 const packageHash=computePublicationPackageHash({projectId:9,taskId:42,channelId:17,placement:'clip',text:task.draft_text,mediaSha256:media});
 const old={id:31,idempotency_key:'old-unified-send',after_state:{package_hash:packageHash}};
 const claim={id:41,idempotency_key:'new-task-send',after_state:{status:'publishing',delivery_method:'vk_remote_adapter',target:'configured_channel'}};
 const release={id:40,after_state:{protocol:'vk-remote-owner-release/1',project_id:9,task_id:42,channel_id:17,content_revision:2,accepted_revision:2,body_sha256:hash(task.draft_text),selected_asset_id:22,asset_sha256:media,decision_id:19,decision_version:3,schedule_at:time.toISOString(),publish_at:time.toISOString(),manifest_checksum:'sha256:'+hash('manifest'),account_id:'-987',installation_id:'fixture',endpoint_sha256:hash(env.VK_DELIVERY_ENDPOINT),asset_url_sha256:hash(payload.videoUrl),placement:'clip',publication_mode:'owner_released',published:false,explicit_send_required:true}};
 const traceId=deliveryTraceId({...binding,revision:1,key:claim.idempotency_key});
 const request={id:42,after_state:{version:1,projectId:9,taskId:42,traceId,at:time.toISOString(),event:'remote_request',elapsedMs:0}};
 const replacements=[[db.contentItem,'findFirst',async()=>task],[db.workflowEvent,'findFirst',async({where})=>where.command==='ba_approve_publication'?old:where.command==='ba_publish_publication_task_claim'?claim:where.command==='ba_release_approved_vk_remote_task'?release:where.command==='publication_delivery_trace'?request:null],[db.connectorDispatchJob,'findFirst',async()=>null],[db.workItem,'findFirst',async()=>null],[db.workflowEvent,'create',async()=>({id:1})]];
 const originals=replacements.map(([obj,key])=>obj[key]),verify=remote.verifyVkRemotePublication,record=writer.record,prior={...process.env};let reads=0,writes=0;
 try{Object.assign(process.env,env);for(const[obj,key,fn]of replacements)obj[key]=fn;
 remote.verifyVkRemotePublication=async input=>{reads++;assert.equal(input.idempotencyKey,'new-task-send');assert.equal(input.revision,1);assert.equal(input.traceId,traceId);return{state:'NEEDS_OWNER_ATTESTATION',retryAllowed:false};};writer.record=async()=>{writes++;throw Error('must not manufacture fact');};
 const scope={projectId:9,taskId:42,actorId:'user:8',traceId};assert.equal((await reconcileVerifiedVkPublication(scope)).state,'NEEDS_OWNER_ATTESTATION');assert.equal(reads,1);assert.equal(writes,0);
 const validProof={...release.after_state};
 for(const [key,value]of [['body_sha256','c'.repeat(64)],['asset_sha256','c'.repeat(64)],['selected_asset_id',23],['channel_id',18],['accepted_revision',3],['asset_url_sha256','c'.repeat(64)],['installation_id','other-installation'],['endpoint_sha256','c'.repeat(64)],['schedule_at','2020-01-01T00:00:00.000Z']]){
  release.after_state={...validProof,[key]:value};await assert.rejects(reconcileVerifiedVkPublication(scope));assert.equal(reads,1);assert.equal(writes,0);
 }
 release.after_state=validProof;claim.after_state.target='personal_profile';await assert.rejects(reconcileVerifiedVkPublication(scope));claim.after_state.target='configured_channel';
 request.id=40;await assert.rejects(reconcileVerifiedVkPublication(scope));request.id=42;
 request.after_state.traceId='c'.repeat(32);await assert.rejects(reconcileVerifiedVkPublication(scope));assert.equal(reads,1);assert.equal(writes,0);
 }finally{replacements.forEach(([obj,key],i)=>obj[key]=originals[i]);remote.verifyVkRemotePublication=verify;writer.record=record;for(const k of Object.keys(env)){if(prior[k]===undefined)delete process.env[k];else process.env[k]=prior[k];}await db.$disconnect();}
});

test('native verification preserves reviewed diagnostic codes but never raw provider bodies or unknown reasons',async()=>{
 for(const code of ['RPD_VK_CLIP_LISTING_UNCONFIRMED','RPD_VK_CLIP_METADATA_UNCONFIRMED','RPD_VK_CLIP_VIDEO_NOT_VISIBLE','RPD_LOGIN_REQUIRED']){
  await assert.rejects(verifyVkRemotePublication(input,{env,fetchImpl:async()=>Response.json({code,retryAllowed:false,private:'CANARY_COOKIE'},{status:409})}),error=>error.code===code&&!JSON.stringify(error).includes('CANARY'));
 }
 await assert.rejects(verifyVkRemotePublication(input,{env,fetchImpl:async()=>Response.json({code:'CANARY_UNKNOWN_SECRET'},{status:409})}),error=>error.code==='VK_NATIVE_VERIFICATION_UNAVAILABLE'&&!JSON.stringify(error).includes('CANARY'));
});

test('native diagnostic crosses actual MCP wire with remediation and no publication permission',async()=>{
 const{McpServer}=require('@modelcontextprotocol/sdk/server/mcp.js'),{Client}=require('@modelcontextprotocol/sdk/client/index.js'),{InMemoryTransport}=require('@modelcontextprotocol/sdk/inMemory.js');
 const{registerUnifiedPublicationTools}=require('../../src/mcp/tools/unified_publication_tools.ts'),{VkNativeVerificationError}=require('../../src/services/vk_native_verification_diagnostics.ts');
 const server=new McpServer({name:'readonly-native-fixture',version:'1'}),principal={userId:8,actorId:'user:8',projectId:9,profile:'publisher'};
 const deps={getMember:async()=>({role:'owner',isDemo:false}),getTask:async()=>({id:42,project_id:9,publication_fact:null}),reconcileVerifiedRemote:async()=>{throw new VkNativeVerificationError('RPD_VK_CLIP_LISTING_UNCONFIRMED');}};
 registerUnifiedPublicationTools(server,principal,async()=>deps);const client=new Client({name:'fixture-owner',version:'1'}),[a,b]=InMemoryTransport.createLinkedPair();
 try{await server.connect(a);await client.connect(b);const result=await client.callTool({name:'ba_reconcile_publication',arguments:{projectId:9,taskId:42,verifyExisting:true,traceId:'a'.repeat(32)}});
 assert.equal(result.isError,true);assert.equal(result.structuredContent.code,'RPD_VK_CLIP_LISTING_UNCONFIRMED');assert.equal(result.structuredContent.submission_permitted,false);assert.equal(result.structuredContent.retry_allowed,false);assert.match(result.structuredContent.action,/reconciliation only/);assert.equal(result.structuredContent.stage,'native_observation');}
 finally{await client.close();await server.close();}
});

test('owner attestation records canonical manual fact only when registered observation matches claimed URL and package',async()=>{
 const{reconcilePublicationInput}=require('../../src/services/unified_publication_contract.ts');
 const validArgs={projectId:9,taskId:42,verifyExisting:true,traceId:'a'.repeat(32),confirmedPermalink:'https://vk.com/clip-987_9',ownerAttestationReference:'Owner confirmed 2026-12-14 that clip-987_9 matches task 42.'};
 assert.equal(reconcilePublicationInput.safeParse(validArgs).success,true);
 assert.equal(reconcilePublicationInput.safeParse({projectId:9,taskId:42,ownerAttestationReference:'Owner confirmed without verification'}).success,false);
 assert.equal(reconcilePublicationInput.safeParse({...validArgs,confirmedAbsent:true}).success,false);
 assert.equal(reconcilePublicationInput.safeParse({...validArgs,ownerAttestationReference:'Bearer secret-token-value'}).success,false);

 const db=require('../../src/db.ts').default,remote=require('../../src/services/vk_publication_verification.client.ts'),writer=require('../../src/services/publication_fact.service.ts').default,{computePublicationPackageHash}=require('../../src/services/unified_publication_contract.ts');
 const{reconcileVerifiedVkPublication}=require('../../src/services/vk_verified_reconciliation.ts');const time=new Date('2026-12-11T09:00:00.000Z');
 const task={id:42,project_id:9,channel_id:17,schedule_at:time,channel:{id:17,project_id:9,type:'vk',is_active:true,config:{vk_id:'-987'},updated_at:time},selected_asset:{id:22,project_id:9,content_item_id:42,status:'approved',content_revision:2,file_url:payload.videoUrl,provenance:{planner_storage:{sha256:'b'.repeat(64)}},updated_at:time},status:'publishing',publication_mode:'owner_released',text_state:'accepted',accepted_revision:2,content_revision:2,visual_state:'APPROVED',visual_placement:'clip',draft_text:'Approved',publication_fact:null,published_link:null,updated_at:time};
 const packageHash=computePublicationPackageHash({projectId:9,taskId:42,channelId:17,placement:'clip',text:'Approved',mediaSha256:'b'.repeat(64)}),approval={id:31,idempotency_key:'original-send',after_state:{package_hash:packageHash}};
 const replacements=[[db.contentItem,'findFirst',async()=>task],[db.workflowEvent,'findFirst',async({where})=>where.command==='ba_approve_publication'?approval:null],[db.workflowEvent,'create',async()=>({id:1})],[db.connectorDispatchJob,'findFirst',async()=>null],[db.workItem,'findFirst',async()=>null]];
 const originals=replacements.map(([obj,key])=>obj[key]),verify=remote.verifyVkRemotePublication,record=writer.record,prior={...process.env};
 let writes=0,lastWriteArgs=null;
 try{
  Object.assign(process.env,env);for(const[obj,key,fn]of replacements)obj[key]=fn;
  remote.verifyVkRemotePublication=async()=>({state:'NEEDS_OWNER_ATTESTATION',retryAllowed:false,observed:{objectId:'clip-987_9',publicUrl:'https://vk.com/clip-987_9'}});
  writer.record=async(args)=>{writes++;lastWriteArgs=args;return{publication_fact:{id:777,public_url:args.publicUrl}};};
  // Mismatched claimed URL must NOT write a fact
  await assert.rejects(reconcileVerifiedVkPublication({projectId:9,taskId:42,actorId:'user:8',traceId:input.traceId,claimedPublicUrl:'https://vk.com/clip-987_10',ownerAttestationReference:validArgs.ownerAttestationReference}),/VK_ATTESTED_URL_MISMATCH/);
  assert.equal(writes,0);
  // Missing observation must NOT write a fact
  remote.verifyVkRemotePublication=async()=>({state:'NEEDS_OWNER_ATTESTATION',retryAllowed:false});
  const unobs=await reconcileVerifiedVkPublication({projectId:9,taskId:42,actorId:'user:8',traceId:input.traceId,claimedPublicUrl:'https://vk.com/clip-987_9',ownerAttestationReference:validArgs.ownerAttestationReference});
  assert.equal(unobs.state,'NEEDS_OWNER_ATTESTATION');assert.equal(writes,0);
  // Matching observed object + owner attestation records canonical manual fact
  remote.verifyVkRemotePublication=async()=>({state:'NEEDS_OWNER_ATTESTATION',retryAllowed:false,observed:{objectId:'clip-987_9',publicUrl:'https://vk.com/clip-987_9'}});
  const ok=await reconcileVerifiedVkPublication({projectId:9,taskId:42,actorId:'user:8',traceId:input.traceId,claimedPublicUrl:'https://vk.com/clip-987_9',ownerAttestationReference:validArgs.ownerAttestationReference});
  assert.equal(ok.state,'OWNER_ATTESTED_VERIFIED');assert.equal(ok.factId,777);assert.equal(ok.permalink,'https://vk.com/clip-987_9');assert.equal(ok.confirmationMode,'manual');assert.equal(writes,1);
  assert.equal(lastWriteArgs.confirmationMode,'manual');assert.equal(lastWriteArgs.evidence.type,'manual_note');
 }finally{replacements.forEach(([obj,key],i)=>obj[key]=originals[i]);remote.verifyVkRemotePublication=verify;writer.record=record;for(const k of Object.keys(env)){if(prior[k]===undefined)delete process.env[k];else process.env[k]=prior[k];}await db.$disconnect();}
});
