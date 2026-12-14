const test=require('node:test'),assert=require('node:assert/strict');
const root=process.env.PLANNER_DIST||'/tmp/source/dist';
const dbPath=require.resolve(root+'/db.js');
let facts,stored,reads,writes,revoked;
const db={projectMember:{async findUnique(){return{id:1};}},publicationFact:{async findFirst(){return revoked?null:facts;}},metricSnapshot:{async findUnique(){return stored;},async create({data}){writes++;stored={id:1,...data};return stored;}}};
require.cache[dbPath]={id:dbPath,filename:dbPath,loaded:true,exports:{__esModule:true,default:db,prisma:db}};
const client=require(root+'/services/vk_clip_metrics.client.js');
client.fetchVkClipMetrics=async(_config,{objectId})=>{reads++;return{objectId,capturedAt:new Date().toISOString(),source:`https://vk.com/${objectId}`,protocol:'planner-vk-clip-metrics/1',metrics:{views:{value:12,status:'observed'},average_watch_seconds:{value:null,status:'unknown'}}};};
const {collectVkClipMetrics}=require(root+'/services/vk_clip_metrics.service.js');
const {withPublicationPrincipal}=require(root+'/mcp/publication-principal.js');
const {isToolAllowedForProfile}=require(root+'/mcp/capabilities.js');
const input={projectId:9,contentItemId:42,requestId:'synthetic-capture'};
function setup(){
 Object.assign(process.env,{VK_DELIVERY_ENDPOINT:'https://registered.invalid/vk/deliver',VK_DELIVERY_BEARER_TOKEN:'fixture-token',VK_DELIVERY_INSTALLATION_ID:'fixture',VK_DELIVERY_PROJECT_ID:'9',VK_DELIVERY_ACCOUNT_ID:'-987'});
 facts={id:7,project_id:9,provider_object_id:'clip-987_9',public_url:'https://vk.com/clip-987_9',published_at:new Date('2026-01-01'),updated_at:new Date('2026-01-01'),channel:{id:4,project_id:9,type:'vk',is_active:true,config:{vk_id:'-987'}},content_item:{channel_id:4,project_id:9}};
 stored=null;reads=0;writes=0;revoked=false;
}
function call(profile='growth_analyst',projectId=9){return withPublicationPrincipal({actorId:'user:1',userId:1,profile,projectId},()=>collectVkClipMetrics(input));}
test('only owner and growth analyst can enter collection; no unauthenticated or foreign principal',async()=>{
 setup();await assert.rejects(collectVkClipMetrics(input));await assert.rejects(call('writer'));await assert.rejects(call('growth_analyst',10));
 assert.equal(reads,0);assert.equal(writes,0);
 assert.equal(isToolAllowedForProfile('growth_analyst','ba_collect_vk_clip_metrics'),true);
 assert.equal(isToolAllowedForProfile('writer','ba_collect_vk_clip_metrics'),false);
});
test('missing publication, wrong community or channel never calls adapter',async()=>{
 for(const change of [()=>{facts=null;},()=>{facts.provider_object_id='clip-988_9';},()=>{facts.channel.project_id=10;},()=>{facts.content_item.channel_id=5;},()=>{facts.public_url='https://evil.invalid';}]){
  setup();change();await assert.rejects(call());assert.equal(reads,0);assert.equal(writes,0);
 }
});
test('capture is lifetime, unknown retention stays null and replay does not collect twice',async()=>{
 setup();const first=await call();assert.equal(first.replayed,false);assert.equal(first.snapshot.collection_status,'partial');
 assert.equal(first.snapshot.metrics.values.average_watch_seconds.value,null);assert.equal(first.snapshot.scheduled_for,null);
 assert.match(first.snapshot.checkpoint,/^vk_lifetime_/);assert.equal(first.snapshot.metrics.publication_fact_id,7);
 const next=await call();assert.equal(next.replayed,true);assert.equal(reads,1);assert.equal(writes,1);
});
test('fact changed during read cannot save a stale capture',async()=>{
 setup();const original=client.fetchVkClipMetrics;client.fetchVkClipMetrics=async(...args)=>{const result=await original(...args);revoked=true;return result;};
 try{await assert.rejects(call(),/FACT_CHANGED/);assert.equal(writes,0);}finally{client.fetchVkClipMetrics=original;}
});
