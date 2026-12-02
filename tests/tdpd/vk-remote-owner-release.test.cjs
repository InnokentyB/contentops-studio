const test=require('node:test'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
require('ts-node/register/transpile-only');
const{releaseVkRemoteTask,assertVkRemoteRelease}=require('../../src/services/vk_remote_owner_release.service.ts');
const hash=s=>createHash('sha256').update(s).digest('hex');
const principal={userId:51,actorId:'user:51',projectId:71,profile:'publisher'};
const conf={projectId:71,accountId:'-7654321',installationId:'fixture-install',endpoint:'https://adapter.example.invalid/deliver',bearerToken:'NEVER_STORE_TOKEN'};
function fixture(){
 const effects=[],events=[];const task={id:81,project_id:71,channel_id:91,content_revision:2,accepted_revision:2,text_state:'accepted',draft_text:'Fixture accepted copy',status:'ready_for_execution',handoff_state:'ready',publication_mode:'approval_required',visual_state:'APPROVED',visual_placement:'feed',visual_decision_version:3,selected_asset_id:101,schedule_at:new Date('2026-11-01T12:00:00Z'),publish_at:new Date('2026-11-01T12:00:00Z'),published_link:null,publication_fact:null,
 channel:{id:91,project_id:71,type:'vk',is_active:true,config:{vk_id:conf.accountId}},selected_asset:{id:101,project_id:71,content_item_id:81,decision_id:111,content_revision:2,status:'approved',placement:'feed',file_url:'https://assets.example.invalid/original.jpg',provenance:{planner_storage:{sha256:hash('original'),mime_type:'image/jpeg'}}}};
 const decision={id:111,decision_version:3,source_content_revision:2,status:'active',placement:'feed',decision:'GENERATE',project_id:71,content_item_id:81};
 const args={projectId:71,taskId:81,expectedChannelId:91,expectedAcceptedRevision:2,expectedBodySha256:hash(task.draft_text),expectedSelectedAssetId:101,expectedAssetSha256:hash('original'),expectedDecisionId:111,expectedDecisionVersion:3,expectedScheduleAt:task.schedule_at.toISOString(),expectedPublishAt:task.publish_at.toISOString(),expectedManifestChecksum:'sha256:'+hash('manifest'),approvalReference:'owner-approved exact fixture',idempotencyKey:'fixture-release-v1'};
 const tx={$queryRaw:async()=>{effects.push('lock');return[];},projectMember:{findUnique:async()=>({role:'owner',user:{is_demo:false}})},contentItem:{findFirst:async()=>structuredClone(task),updateMany:async()=>{effects.push('cas');task.publication_mode='owner_released';return{count:1};}},artDirectionDecision:{findFirst:async()=>decision},deliveryAttempt:{findFirst:async()=>null},workItem:{findFirst:async()=>null},workflowEvent:{findFirst:async q=>events.find(e=>(!q.where.idempotency_key||e.idempotency_key===q.where.idempotency_key)&&(!q.where.actor_id||e.actor_id===q.where.actor_id))||null,create:async({data})=>{effects.push('audit');events.push(structuredClone(data));return data;}}};
 const deps={transaction:async fn=>fn(tx),manifest:async()=>args.expectedManifestChecksum,config:()=>conf};return{task,decision,args,tx,deps,effects,events};
}
test('VRL01 exact reusable release changes only mode and audit, never queue/provider; replay is bound',async()=>{
 const f=fixture();const r=await releaseVkRemoteTask(f.args,principal,f.deps);assert.equal(r.publication_mode,'owner_released');assert.equal(r.published,false);assert.equal(f.task.status,'ready_for_execution');assert.equal(f.events.length,1);assert.ok(!JSON.stringify(f.events).includes('NEVER_STORE_TOKEN'));assert.equal(r.installation_id,conf.installationId);
 await releaseVkRemoteTask(f.args,principal,f.deps);assert.equal(f.events.length,1);await assert.rejects(releaseVkRemoteTask({...f.args,approvalReference:'different request'},principal,f.deps),/IDEMPOTENCY_CONFLICT/);
});
test('VRL02 missing/forged/foreign/nonPublisher/nonowner/demo identity cannot release',async()=>{
 for(const p of [null,{...principal,actorId:'user:99'},{...principal,projectId:72},{...principal,profile:'writer'}]){const f=fixture();await assert.rejects(releaseVkRemoteTask(f.args,p,f.deps));assert.ok(!f.effects.includes('cas'));}
 for(const member of [{role:'editor',user:{is_demo:false}},{role:'owner',user:{is_demo:true}},null]){const f=fixture();f.tx.projectMember.findUnique=async()=>member;await assert.rejects(releaseVkRemoteTask(f.args,principal,f.deps));assert.ok(!f.effects.includes('cas'));}
});
test('VRL03 changed content/visual/channel/schedule/art/history are held with zero writes',async()=>{
 for(const change of [{draft_text:'changed'},{content_revision:3},{selected_asset_id:102},{channel_id:92},{schedule_at:new Date()},{visual_decision_version:4},{handoff_state:'blocked'},{published_link:'https://vk.example.invalid/already'}]){const f=fixture();Object.assign(f.task,change);await assert.rejects(releaseVkRemoteTask(f.args,principal,f.deps));assert.ok(!f.effects.includes('cas'));}
 for(const name of ['deliveryAttempt','workItem']){const f=fixture();f.tx[name].findFirst=async()=>({id:1});await assert.rejects(releaseVkRemoteTask(f.args,principal,f.deps));assert.ok(!f.effects.includes('cas'));}
});
test('VRL04 revoked manifest/config and unapproved asset never release',async()=>{
 for(const change of [f=>f.deps.manifest=async()=> 'sha256:'+hash('other'),f=>f.deps.config=()=>({...conf,accountId:'-777'}),f=>f.task.selected_asset.status='rejected',f=>f.task.selected_asset.provenance.planner_storage.sha256=hash('replaced'),f=>f.decision.status='superseded']){const f=fixture();change(f);await assert.rejects(releaseVkRemoteTask(f.args,principal,f.deps));assert.ok(!f.effects.includes('cas'));}
});
test('VRL05 sender accepts only matching current owner, exact proof and installation; replay cannot widen',async()=>{
 const f=fixture();await releaseVkRemoteTask(f.args,principal,f.deps);await assertVkRemoteRelease(f.tx,f.task,71,f.deps);
 for(const field of ['body_sha256','asset_sha256','manifest_checksum','installation_id','account_id','endpoint_sha256']){const prior=f.events[0].after_state[field];f.events[0].after_state[field]='tampered';await assert.rejects(assertVkRemoteRelease(f.tx,f.task,71,f.deps));f.events[0].after_state[field]=prior;}
 f.tx.projectMember.findUnique=async()=>null;await assert.rejects(assertVkRemoteRelease(f.tx,f.task,71,f.deps));
});
test('VRL06 actual Publisher MCP release is discoverable, scoped and rejects forged argument fields',async()=>{
 const{McpServer}=require('@modelcontextprotocol/sdk/server/mcp.js'),{Client}=require('@modelcontextprotocol/sdk/client/index.js'),{InMemoryTransport}=require('@modelcontextprotocol/sdk/inMemory.js');
 const{registerVkRemoteReleaseTools}=require('../../src/mcp/tools/vk_remote_release_tools.ts');const{isToolAllowedForProfile}=require('../../src/mcp/capabilities.ts');
 assert.equal(isToolAllowedForProfile('publisher','ba_release_approved_vk_remote_task'),true);assert.equal(isToolAllowedForProfile('writer','ba_release_approved_vk_remote_task'),false);
 const f=fixture(),server=new McpServer({name:'release-fixture',version:'1'}),client=new Client({name:'owner',version:'1'}),[a,b]=InMemoryTransport.createLinkedPair();
 registerVkRemoteReleaseTools(server,principal,(args,p)=>releaseVkRemoteTask(args,p,f.deps));
 try{await server.connect(a);await client.connect(b);const t=(await client.listTools()).tools[0];assert.equal(t.annotations.readOnlyHint,false);assert.equal(t.annotations.openWorldHint,false);
 const bad=await client.callTool({name:t.name,arguments:{...f.args,actorId:'user:99'}});assert.equal(bad.isError,true);assert.equal(f.events.length,0);
 const good=await client.callTool({name:t.name,arguments:f.args});assert.ok(!good.isError);assert.equal(good.structuredContent.publication_mode,'owner_released');assert.equal(f.events.length,1);
 }finally{await client.close();await server.close();}
});
for(const placement of ['feed','clip'])test(`VRL07 ${placement} sender dry-run accepts VK proof, and claim rechecks before one explicit remote send`,async t=>{
 process.env.TELEGRAM_BOT_TOKEN||='test:fixture';process.env.SUPABASE_URL||='https://example.supabase.co';process.env.SUPABASE_KEY||='fixture';
 const{TelegramTaskPublicationService}=require('../../src/services/telegram_task_publication.service.ts');
 const f=fixture();if(placement==='clip'){f.task.visual_placement='clip';f.task.selected_asset.placement='clip';f.task.selected_asset.provenance.planner_storage={sha256:hash('original'),mime_type:'video/mp4',byte_size:12345};f.decision.placement='clip';f.decision.decision='MANUAL_ASSET_REQUIRED';}await releaseVkRemoteTask(f.args,principal,f.deps);
 const prior={...process.env};Object.assign(process.env,{VK_DELIVERY_ENDPOINT:conf.endpoint,VK_DELIVERY_BEARER_TOKEN:conf.bearerToken,VK_DELIVERY_INSTALLATION_ID:conf.installationId,VK_DELIVERY_PROJECT_ID:String(conf.projectId),VK_DELIVERY_ACCOUNT_ID:conf.accountId});t.after(()=>{for(const k of Object.keys(process.env))if(!(k in prior))delete process.env[k];Object.assign(process.env,prior);});
 let checks=0,sends=0,facts=0;f.tx.projectMember.findFirst=async()=>({user_id:principal.userId});f.tx.workflowEvent.findUnique=async()=>null;
 const itemUpdate=f.tx.contentItem.updateMany;f.tx.contentItem.updateMany=async({data})=>{if(data.status)f.task.status=data.status;return{count:1};};f.tx.contentItem.update=async()=>f.task;
 const db={...f.tx,$transaction:fn=>fn(f.tx)};
 const service=new TelegramTaskPublicationService({prisma:db,verifyVkRemoteRelease:async(tx,task,project)=>{checks++;await assertVkRemoteRelease(tx,task,project,f.deps);},publisher:{publishVkTask:async()=>{sends++;return{publishedLink:placement==='clip'?'https://vk.com/clip-7654321_501':'https://vk.com/wall-7654321_501',metrics:{vk_owner_id:conf.accountId,vk_post_id:'501',vk_object_id:placement==='clip'?'clip-7654321_501':'-7654321_501'}};}},publicationFacts:{record:async()=>{facts++;}}});
 const preview=await service.execute({projectId:71,taskId:81,dryRun:true});assert.equal(preview.route_executable,true);assert.equal(preview.delivery,'vk_remote_adapter');assert.equal(sends,0);assert.equal(checks,1);
 const result=await service.execute({projectId:71,taskId:81,dryRun:false,idempotencyKey:'fixture-send-v1'});assert.equal(result.mode,'published');assert.equal(sends,1);assert.equal(facts,1);assert.equal(checks,3);
});
test('VRL08 original sender stops changed proof at claim and sends nothing',async t=>{
 process.env.TELEGRAM_BOT_TOKEN||='test:fixture';process.env.SUPABASE_URL||='https://example.supabase.co';process.env.SUPABASE_KEY||='fixture';
 const{TelegramTaskPublicationService}=require('../../src/services/telegram_task_publication.service.ts');const f=fixture();await releaseVkRemoteTask(f.args,principal,f.deps);
 const prior={...process.env};Object.assign(process.env,{VK_DELIVERY_ENDPOINT:conf.endpoint,VK_DELIVERY_BEARER_TOKEN:conf.bearerToken,VK_DELIVERY_INSTALLATION_ID:conf.installationId,VK_DELIVERY_PROJECT_ID:'71',VK_DELIVERY_ACCOUNT_ID:conf.accountId});t.after(()=>{for(const k of Object.keys(process.env))if(!(k in prior))delete process.env[k];Object.assign(process.env,prior);});
 f.tx.projectMember.findFirst=async()=>({user_id:51});f.tx.workflowEvent.findUnique=async()=>null;let checks=0,sends=0;
 const service=new TelegramTaskPublicationService({prisma:{...f.tx,$transaction:fn=>fn(f.tx)},verifyVkRemoteRelease:async(tx,task,project)=>{if(++checks===2)f.task.draft_text='changed during claim';await assertVkRemoteRelease(tx,task,project,f.deps);},publisher:{publishVkTask:async()=>{sends++;}},publicationFacts:{record:async()=>assert.fail('no fact')}});
 await assert.rejects(service.execute({projectId:71,taskId:81,dryRun:false,idempotencyKey:'fixture-send-race'}));assert.equal(sends,0);assert.equal(f.task.status,'ready_for_execution');
});
test('VRL09 history appearing after release revokes send admission',async()=>{
 for(const name of ['deliveryAttempt','workItem']){const f=fixture();await releaseVkRemoteTask(f.args,principal,f.deps);f.tx[name].findFirst=async()=>({id:1});await assert.rejects(assertVkRemoteRelease(f.tx,f.task,71,f.deps));assert.equal(f.events.length,1);}
});
test('VRL10 public release errors are actionable and never expose raw exception text',()=>{
 const{vkRemoteReleaseDiagnostic}=require('../../src/mcp/tools/vk_remote_release_diagnostic.ts');
 const unknown=vkRemoteReleaseDiagnostic(Error('CANARY_TOKEN_DATABASE_ERROR'));assert.equal(unknown.isError,true);assert.equal(unknown.structuredContent.code,'VK_REMOTE_RELEASE_UNAVAILABLE');assert.ok(!JSON.stringify(unknown).includes('CANARY'));
 const known=vkRemoteReleaseDiagnostic(Error('[DELIVERY_ATTEMPT_EXISTS] CANARY_SECRET'));assert.equal(known.structuredContent.code,'DELIVERY_ATTEMPT_EXISTS');assert.match(known.structuredContent.action,/Reconcile/);assert.ok(!JSON.stringify(known).includes('CANARY'));
});
test('VRL11 registered remote Clip routing retains video payload and exact provider identity',async t=>{
 process.env.TELEGRAM_BOT_TOKEN||='test:fixture';process.env.SUPABASE_URL||='https://example.supabase.co';process.env.SUPABASE_KEY||='fixture';
 const{TelegramTaskPublicationService}=require('../../src/services/telegram_task_publication.service.ts');const f=fixture();
 Object.assign(f.task,{publication_mode:'connector_auto',visual_placement:'clip'});Object.assign(f.task.selected_asset,{placement:'clip',file_url:'https://assets.example.invalid/clip.mp4',provenance:{planner_storage:{mime_type:'video/mp4'}}});
 const prior={...process.env};Object.assign(process.env,{VK_DELIVERY_ENDPOINT:conf.endpoint,VK_DELIVERY_BEARER_TOKEN:conf.bearerToken,VK_DELIVERY_INSTALLATION_ID:conf.installationId,VK_DELIVERY_PROJECT_ID:'71',VK_DELIVERY_ACCOUNT_ID:conf.accountId});t.after(()=>{for(const k of Object.keys(process.env))if(!(k in prior))delete process.env[k];Object.assign(process.env,prior);});
 f.tx.projectMember.findFirst=async()=>({user_id:51});f.tx.workflowEvent.findUnique=async()=>null;f.tx.contentItem.updateMany=async()=>({count:1});f.tx.contentItem.update=async()=>f.task;let calls=0;
 const service=new TelegramTaskPublicationService({prisma:{...f.tx,$transaction:fn=>fn(f.tx)},publisher:{publishVkTask:async payload=>{calls++;assert.equal(payload.placement,'clip');assert.equal(payload.videoUrl,f.task.selected_asset.file_url);assert.equal(payload.imageUrl,undefined);return{publishedLink:'https://vk.com/clip-7654321_502',metrics:{vk_owner_id:conf.accountId,vk_object_id:'clip-7654321_502'}};}},publicationFacts:{record:async()=>{}}});
 const result=await service.execute({projectId:71,taskId:81,idempotencyKey:'fixture-clip-route'});assert.equal(result.mode,'published');assert.equal(result.delivery_method,'vk_remote_adapter');assert.equal(calls,1);
});

test('VRC01 source-provided approved Clip receives exact reusable release and rechecks at send',async()=>{
 const f=fixture();f.task.visual_placement='clip';f.task.selected_asset.placement='clip';
 f.task.selected_asset.provenance.planner_storage={sha256:hash('original'),mime_type:'video/mp4',byte_size:12345};
 f.decision.placement='clip';f.decision.decision='MANUAL_ASSET_REQUIRED';
 const proof=await releaseVkRemoteTask(f.args,principal,f.deps);assert.equal(proof.placement,'clip');
 await assertVkRemoteRelease(f.tx,f.task,71,f.deps);
 f.task.visual_placement='feed';await assert.rejects(assertVkRemoteRelease(f.tx,f.task,71,f.deps));
});
test('VRC02 Clip rejects wrong format, oversize, wrong decision and placement without audit',async()=>{
 for(const mutate of [f=>f.task.selected_asset.provenance.planner_storage.mime_type='image/jpeg',f=>f.task.selected_asset.provenance.planner_storage.byte_size=52428801,f=>f.decision.placement='feed',f=>f.decision.decision='NO_VISUAL_NEEDED',f=>f.task.draft_text='x'.repeat(4001)]){
 const f=fixture();f.task.visual_placement='clip';f.task.selected_asset.placement='clip';f.task.selected_asset.provenance.planner_storage={sha256:hash('original'),mime_type:'video/mp4',byte_size:12345};f.decision.placement='clip';f.decision.decision='MANUAL_ASSET_REQUIRED';mutate(f);
 await assert.rejects(releaseVkRemoteTask(f.args,principal,f.deps));assert.equal(f.events.length,0);
 }
});
test('VRC03 existing binary inspector admits bounded MP4 above image limit but preserves image limit',()=>{
 const{inspectVisualBinary}=require('../../src/services/visual_asset_binding.service.ts');
 const mp4=Buffer.alloc(10*1024*1024+1);mp4.write('ftyp',4);assert.equal(inspectVisualBinary(mp4,'video/mp4').byte_size,mp4.length);
 const tooLarge=Buffer.alloc(50*1024*1024+1);tooLarge.write('ftyp',4);assert.throws(()=>inspectVisualBinary(tooLarge,'video/mp4'),/TOO_LARGE/);
 const png=Buffer.alloc(10*1024*1024+1);Buffer.from([137,80,78,71,13,10,26,10]).copy(png);assert.throws(()=>inspectVisualBinary(png,'image/png'),/TOO_LARGE/);
});
test('VRC04 a feed MP4 never silently changes placement to Clip or calls the remote service',async t=>{
 process.env.TELEGRAM_BOT_TOKEN||='test:fixture';process.env.SUPABASE_URL||='https://example.supabase.co';process.env.SUPABASE_KEY||='fixture';
 const{TelegramTaskPublicationService}=require('../../src/services/telegram_task_publication.service.ts'),f=fixture();f.task.publication_mode='connector_auto';f.task.selected_asset.provenance.planner_storage={mime_type:'video/mp4'};
 const prior={...process.env};Object.assign(process.env,{VK_DELIVERY_ENDPOINT:conf.endpoint,VK_DELIVERY_BEARER_TOKEN:conf.bearerToken,VK_DELIVERY_INSTALLATION_ID:conf.installationId,VK_DELIVERY_PROJECT_ID:'71',VK_DELIVERY_ACCOUNT_ID:conf.accountId});t.after(()=>{for(const k of Object.keys(process.env))if(!(k in prior))delete process.env[k];Object.assign(process.env,prior);});
 let sends=0;f.tx.projectMember.findFirst=async()=>({user_id:51});f.tx.workflowEvent.findUnique=async()=>null;
 const service=new TelegramTaskPublicationService({prisma:{...f.tx,$transaction:fn=>fn(f.tx)},publisher:{publishVkTask:async()=>{sends++;}},publicationFacts:{record:async()=>assert.fail('no fact')}});
 await assert.rejects(service.execute({projectId:71,taskId:81,idempotencyKey:'fixture-feed-video'}),/VK_NATIVE_VIDEO_ADAPTER_UNSUPPORTED/);assert.equal(sends,0);assert.equal(f.task.visual_placement,'feed');
});
