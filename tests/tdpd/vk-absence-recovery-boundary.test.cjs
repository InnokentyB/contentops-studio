const test=require('node:test'),assert=require('node:assert/strict');
require('ts-node/register/transpile-only');
const {recoverAbsentVkPublication}=require('../../src/services/vk_absence_recovery.ts');
const {computePublicationPackageHash}=require('../../src/services/unified_publication_contract.ts');
const scope={projectId:23,taskId:501,actorId:'user:8'},sha='a'.repeat(64),now=new Date('2026-11-02T00:00:00Z');
function fixture(options={}){
 const task={id:501,project_id:23,channel_id:31,content_revision:2,accepted_revision:2,text_state:'accepted',draft_text:'Accepted clip',
 status:'publishing',publication_mode:'owner_released',handoff_state:'ready',visual_state:'APPROVED',visual_placement:'clip',
 selected_asset_id:61,visual_decision_version:1,published_link:null,publication_fact:null,updated_at:now,schedule_at:now,publish_at:now,
 quality_report:{other_marker:'retained',provider_result_uncertain:true,publication_task_delivery:{state:'provider_result_uncertain'}},
 channel:{id:31,project_id:23,type:'vk',is_active:true,updated_at:now,config:{vk_id:'-7654321'}},
 selected_asset:{id:61,project_id:23,content_item_id:501,content_revision:2,placement:'clip',status:'approved',updated_at:now,provenance:{planner_storage:{sha256:sha}}}};
 const packageHash=computePublicationPackageHash({projectId:23,taskId:501,channelId:31,placement:'clip',text:task.draft_text,mediaSha256:sha});
 const approval={id:2,command:'ba_approve_publication',after_state:{package_hash:packageHash}};
 const trace={id:3,after_state:{version:1,projectId:23,taskId:501,traceId:'b'.repeat(32),at:now.toISOString(),event:'remote_response',elapsedMs:100,httpStatus:422}};
 const proof={id:4,actor_id:'user:8',created_at:new Date(now.getTime()+1),after_state:{resolution:'owner_confirmed_absent',remote_resolved:true,previous_state:'uncertain'}};
 let recovered=null,remoteCalls=0,txCalls=0;const writes=[],events=[];
 const tx={
 $queryRaw:async()=>[],projectMember:{findUnique:async()=>({role:options.role||'owner',user:{is_demo:options.demo||false}})},
 contentItem:{findFirst:async()=>task,updateMany:async x=>{writes.push(x);if(options.casFail)return{count:0};Object.assign(task,x.data);return{count:1};}},
 socialChannel:{updateMany:async()=>({count:options.channelRace?0:1})},imageAsset:{updateMany:async()=>({count:1})},
 deliveryAttempt:{findFirst:async()=>options.attempt?{id:91}:null},connectorDispatchJob:{findFirst:async()=>null},workItem:{findFirst:async()=>options.claim?{id:99}:null},
 workflowEvent:{findFirst:async({where})=>{
  if(typeof where.command==='object'&&where.command?.startsWith)return null;
  if(where.command==='publication_delivery_trace')return where.after_state?(options.receipt?{id:5}:null):trace;
  if(where.command==='ba_reconcile_publication.absence_recovered')return recovered;
  if(typeof where.command==='object'&&where.id)return options.staleProof?{id:5}:null;
  if(typeof where.command==='object')return approval;
  if(where.command==='ba_reconcile_publication')return options.noProof?null:proof;
  throw Error('UNEXPECTED_QUERY');},
 create:async({data})=>{events.push(data);recovered={id:6,...data};return recovered;}}
 };
 const deps={transaction:async fn=>{txCalls++;if(options.scopeRace&&txCalls===2)task.updated_at=new Date(now.getTime()+1);return fn(tx);},
 remote:async()=>{remoteCalls++;return options.remote||{resolved:true,previousState:'uncertain'};}};
 return{task,approval,trace,proof,deps,writes,events,remoteCalls:()=>remoteCalls};
}
test('AR04 complete retained successful archive without a second remote reset, fresh release required; replay is idempotent',async()=>{
 const f=fixture();const r=await recoverAbsentVkPublication(scope,f.deps);
 assert.equal(r.ownerReleaseRequired,true);assert.equal(f.task.status,'ready_for_execution');assert.equal(f.task.publication_mode,'approval_required');
 assert.equal(f.task.quality_report.provider_result_uncertain,undefined);assert.equal(f.task.quality_report.other_marker,'retained');
 assert.equal(f.events.length,1);assert.equal(f.events[0].before_state.provider_result_uncertain,true);assert.equal(f.events[0].after_state.source_reconciliation_event_id,4);
 assert.equal(f.remoteCalls(),0);assert.equal(f.trace.id,3);assert.equal(f.approval.id,2);
 await recoverAbsentVkPublication(scope,f.deps);assert.equal(f.events.length,1);assert.equal(f.remoteCalls(),0);
});
test('AR05 fresh registered archive followed by scoped transaction; no send/fact port',async()=>{
 const f=fixture({noProof:true});await recoverAbsentVkPublication(scope,f.deps);assert.equal(f.remoteCalls(),1);assert.equal(f.events.length,1);
});
for(const [label,opts,code] of [
 ['unresolved remote',{noProof:true,remote:{resolved:false,previousState:null}},'REMOTE_NOT_RESOLVED'],
 ['wrong remote state',{noProof:true,remote:{resolved:true,previousState:'receipt'}},'REMOTE_NOT_RESOLVED'],
 ['revoked owner',{role:'editor'},'OWNER_REQUIRED'],['demo',{demo:true},'OWNER_REQUIRED'],
 ['other attempt',{attempt:true},'OTHER_LIFECYCLE_HELD'],['live claim',{claim:true},'OTHER_LIFECYCLE_HELD'],
 ['verified receipt',{receipt:true},'RECEIPT_EXISTS'],['stale archive',{staleProof:true},'PROOF_STALE'],
 ['concurrent edit',{scopeRace:true},'SCOPE_CHANGED'],['channel race',{channelRace:true},'SCOPE_CHANGED'],['CAS conflict',{casFail:true},'CAS_CONFLICT']
])test('AR06 fail closed: '+label,async()=>{const f=fixture(opts);await assert.rejects(recoverAbsentVkPublication(scope,f.deps),new RegExp(code));assert.equal(f.events.length,0);assert.equal(f.task.status,'publishing');});
for(const [label,mutate] of [
 ['foreign tenant',f=>{f.task.channel.project_id=24;}],['changed caption',f=>{f.task.draft_text+=' changed';}],
 ['independent publication hold',f=>{f.task.quality_report.publication_hold={reason:'separate owner hold'};}],
 ['other provider claim',f=>{f.task.quality_report.dzen_publish_claim={state:'claimed'};}],
 ['retirement uncertainty',f=>{f.task.quality_report.retirement={provider_result_uncertain:true};}],
 ['changed asset hash',f=>{f.task.selected_asset.provenance.planner_storage.sha256='c'.repeat(64);}],
 ['existing fact',f=>{f.task.publication_fact={id:72};}],['foreign asset',f=>{f.task.selected_asset.content_item_id=502;}]
])test('AR07 fail closed: '+label,async()=>{const f=fixture();mutate(f);await assert.rejects(recoverAbsentVkPublication(scope,f.deps));assert.equal(f.writes.length,0);assert.equal(f.remoteCalls(),0);});
