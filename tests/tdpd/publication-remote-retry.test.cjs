const test=require('node:test'),assert=require('node:assert/strict');
require('ts-node/register/transpile-only');
const{deliverVkViaRemoteAdapter}=require('../../src/services/vk_remote_delivery.client.ts');
const{publicationRemoteFailureOutcome}=require('../../src/services/publication_remote_outcome.ts');
const env={VK_DELIVERY_ENDPOINT:'https://adapter.invalid/deliver',VK_DELIVERY_BEARER_TOKEN:'CANARY_TOKEN',VK_DELIVERY_INSTALLATION_ID:'fixture',VK_DELIVERY_PROJECT_ID:'71',VK_DELIVERY_ACCOUNT_ID:'-7654321'};
const args={projectId:71,taskId:41,channel:{config:{vk_id:'-7654321'}},placement:'clip',videoUrl:'https://CANARY.invalid/private.mp4',text:'CANARY_CAPTION',idempotencyKey:'CANARY_KEY'};
test('A repeated legacy delivery keeps exact binding and trace identity without inventing a canonical job',async()=>{
 const packets=[],events=[];
 for(const now of[1795700000000,1795700001000])await assert.rejects(deliverVkViaRemoteAdapter(args,{env,nowMs:()=>now,onTrace:async e=>events.push(e),fetchImpl:async(_url,init)=>{
  packets.push(JSON.parse(init.body));return Response.json({state:'failed_before_submit',reason:'RPD_UI_TIMEOUT',retryAllowed:true},{status:502});
 }}),/FAILED_BEFORE_SUBMIT/);
 assert.deepEqual(packets[0].binding,packets[1].binding);assert.equal(packets[0].binding.jobId,null);
 assert.notEqual(packets[0].requestId,packets[1].requestId);assert.equal(events[0].traceId,events[2].traceId);
 assert.ok(!JSON.stringify(events).includes('CANARY'));
});
test('An authenticated blocked response stays BLOCKED with retry denied instead of claiming native uncertainty',async()=>{
 let failure;
 await assert.rejects(deliverVkViaRemoteAdapter(args,{env,fetchImpl:async()=>Response.json({state:'blocked',reason:'RPD_OPERATION_FAILED',retryAllowed:false},{status:409})}),e=>{failure=e;return true;});
 const result=publicationRemoteFailureOutcome(failure);
 assert.equal(result.outcome,'blocked');assert.equal(result.reason,'VK_REMOTE_DELIVERY_BLOCKED');assert.equal(result.retryAllowed,false);
 assert.equal(result.transport_event.httpStatus,409);assert.match(result.traceId,/^[a-f0-9]{32}$/);assert.equal(result.diagnostic,undefined);
 assert.ok(!JSON.stringify(result).includes('CANARY'));
});
test('Lost transport and verified pre-submit failures retain their distinct retry decisions',async()=>{
 for(const[status,body,outcome,retry]of[[502,{state:'failed_before_submit',reason:'RPD_UI_TIMEOUT'},'failed_before_submit',true],[422,{state:'verification_required'},'uncertain_after_submit',false]]){
  let failure;await assert.rejects(deliverVkViaRemoteAdapter(args,{env,fetchImpl:async()=>Response.json(body,{status})}),e=>{failure=e;return true;});
  const result=publicationRemoteFailureOutcome(failure);assert.equal(result.outcome,outcome);assert.equal(result.retryAllowed,retry);
 }
});
