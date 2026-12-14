const test=require('node:test'),assert=require('node:assert/strict');
const root=process.env.PLANNER_DIST||'/tmp/source/dist';
const config={endpoint:'https://registered.invalid/vk/deliver',bearerToken:'TOKEN_CANARY',projectId:9,accountId:'-987',installationId:'synthetic'};
test('new collector calls only fixed registered endpoint with scoped object',async()=>{
 const {fetchVkClipMetrics}=require(root+'/services/vk_clip_metrics.client.js');let called=0;
 await assert.rejects(fetchVkClipMetrics(config,{objectId:'clip-988_9',requestId:'read-1'},async()=>{called++;}),/SCOPE/);
 assert.equal(called,0);
 await assert.rejects(fetchVkClipMetrics(config,{objectId:'clip-987_9',requestId:'read-1'},async(url,init)=>{
   called++;assert.equal(url.toString(),'https://registered.invalid/vk/clip-metrics');assert.equal(init.redirect,'error');
   assert.equal(JSON.parse(init.body).scope.accountId,'-987');return new Response('PRIVATE_CANARY',{status:503});
 }),e=>!e.message.includes('PRIVATE_CANARY')&&!e.message.includes('TOKEN_CANARY'));
 assert.equal(called,1);
});
test('foreign identity, malformed metrics and overlarge payloads cannot be persisted',async()=>{
 const {fetchVkClipMetrics}=require(root+'/services/vk_clip_metrics.client.js');
 for(const body of ['{}','PRIVATE_CANARY',' '.repeat(262145)])await assert.rejects(fetchVkClipMetrics(config,{objectId:'clip-987_9',requestId:'read-1'},async()=>new Response(body)),e=>!e.message.includes('PRIVATE_CANARY'));
});
