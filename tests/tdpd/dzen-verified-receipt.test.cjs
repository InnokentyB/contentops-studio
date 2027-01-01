const test=require('node:test');const assert=require('node:assert/strict');
const base=process.env.PLANNER_DIST||'/app/dist';
const {deliverDzenViaRemoteAdapter}=require(base+'/services/dzen_remote_delivery.client.js');
const env={DZEN_DELIVERY_ENDPOINT:'https://adapter.example.invalid/dzen/deliver',DZEN_DELIVERY_BEARER_TOKEN:'fixture-token',
 DZEN_DELIVERY_INSTALLATION_ID:'fixture-slot',DZEN_DELIVERY_PROJECT_ID:'7',DZEN_DELIVERY_ACCOUNT_ID:'fixture-account'};
const input={projectId:7,taskId:41,channel:{type:'dzen',config:{channel_id:'fixture-account'}},placement:'article',
 title:'Synthetic title',text:'Synthetic accepted article.',idempotencyKey:'fixture-send',attemptId:81,revision:2};
function transport(receiptChange={}){return async(_url,init)=>{const packet=JSON.parse(init.body);return new Response(JSON.stringify({state:'custody_acknowledged',receipt:{attemptId:packet.binding.attemptId,generation:packet.binding.generation,packageDigest:packet.binding.packageDigest,
 objectId:'fixture-object',publicUrl:'https://dzen.ru/a/fixture-object',publishedAt:new Date().toISOString(),...receiptChange}}),{status:200});};}
test('DZEN-V01 custody receipt without native verification never becomes publication success',async()=>{
 await assert.rejects(deliverDzenViaRemoteAdapter(input,{env,fetchImpl:transport()}),/DZEN_REMOTE_VERIFICATION_REQUIRED/);
});
test('DZEN-V02 a mismatched original attempt cannot be accepted as this publication',async()=>{
 await assert.rejects(deliverDzenViaRemoteAdapter(input,{env,fetchImpl:transport({attemptId:999})}),/DZEN_REMOTE_(?:VERIFICATION_REQUIRED|DELIVERY_RECEIPT_INVALID)/);
});
const {createHash}=require('node:crypto');
const textHash=s=>createHash('sha256').update(s).digest('hex');
function verifiedTransport(change={},proofChange={},responseChange={}){return async(_url,init)=>{
 const p=JSON.parse(init.body),binding=p.binding;const at=new Date().toISOString();
 const verification={protocol:'dzen-native-publication/1',accountId:'fixture-account',objectId:'fixture-object',publicUrl:'https://dzen.ru/a/fixture-object',
 titleSha256:textHash(input.title),bodySha256:textHash(input.text),mediaSha256:null,observedAt:at,timestampBasis:'confirmation_time',accountBasis:'native_public_author',...proofChange};
 return new Response(JSON.stringify({state:'custody_acknowledged',receipt:{attemptId:binding.attemptId,generation:binding.generation,packageDigest:binding.packageDigest,
 objectId:'fixture-object',publicUrl:'https://dzen.ru/a/fixture-object',publishedAt:at,verification,...change},...responseChange}),{status:200});
};}
test('DZEN-V03 exact native proof is bound to the current wire attempt and accepted text',async()=>{
 const result=await deliverDzenViaRemoteAdapter(input,{env,fetchImpl:verifiedTransport()});assert.equal(result.receipt.verification.protocol,'dzen-native-publication/1');assert.match(result.traceId,/^[a-f0-9]{32}$/);
});
for(const [name,receipt,proof] of [['foreign attempt',{attemptId:999},{}],['foreign digest',{packageDigest:'b'.repeat(64)},{}],['foreign account',{}, {accountId:'foreign'}],['different accepted body',{}, {bodySha256:'c'.repeat(64)}],['stale native proof',{}, {observedAt:'2020-01-01T00:00:00.000Z'}],['editor URL',{publicUrl:'https://dzen.ru/profile/editor/id/fixture-account/fixture-object/edit'},{}]])test('DZEN-V04 '+name+' is rejected despite a success-shaped response',async()=>{
 await assert.rejects(deliverDzenViaRemoteAdapter(input,{env,fetchImpl:verifiedTransport(receipt,proof)}),/DZEN_REMOTE_DELIVERY_RECEIPT_INVALID/);
});
test('DZEN-V05 reconciliation uses only the verification route with the original binding',async()=>{
 let calls=0;const jobId='019c0000-0000-7000-8000-000000000001';
 const fetchImpl=async(url,init)=>{calls++;assert.equal(url,'https://adapter.example.invalid/dzen/verify-publication');const p=JSON.parse(init.body);assert.equal(p.binding.jobId,jobId);assert.equal(p.binding.attemptId,81);assert.equal(p.traceId.length,32);
 const response=await verifiedTransport()('',{body:JSON.stringify(p)});const body=await response.json();body.state='VERIFIED';body.protocol='planner-dzen-publication-verification/1';body.binding=p.binding;body.traceId=p.traceId;return new Response(JSON.stringify(body),{status:200});};
 assert.equal((await deliverDzenViaRemoteAdapter({...input,jobId},{env,fetchImpl,verifyExisting:true})).publishedLink,'https://dzen.ru/a/fixture-object');assert.equal(calls,1);
});
test('DZEN-V06 early editor diagnostic stays bound to original verify request and never becomes a receipt',async()=>{
 let calls=0;const fetchImpl=async(url,init)=>{calls++;assert.ok(url.endsWith('/verify-publication'));const p=JSON.parse(init.body);return new Response(JSON.stringify({code:'RPD_DZEN_EDITOR_OBJECT_NOT_RECORDED',binding:p.binding,traceId:p.traceId,editorInspection:{protocol:'dzen-editor-inspection/1',accountMatched:true,articleChoices:1,articleTarget:'blank',articleHrefPath:null,blockedWrites:0}}),{status:409});};
 await assert.rejects(deliverDzenViaRemoteAdapter(input,{env,fetchImpl,verifyExisting:true}),e=>{assert.equal(e.inspection.articleTarget,'blank');assert.match(e.message,/DZEN_EDITOR_OBJECT_NOT_RECORDED/);return true;});assert.equal(calls,1);
});
test('DZEN-V07 original offline request diagnostics survive MCP client validation without provider secrets',async()=>{
 const fetchImpl=async(_url,init)=>{const p=JSON.parse(init.body);return new Response(JSON.stringify({code:'RPD_DZEN_EDITOR_OBJECT_NOT_RECORDED',binding:p.binding,traceId:p.traceId,editorInspection:{protocol:'dzen-editor-inspection/1',accountMatched:true,articleChoices:1,articleTarget:'unspecified',articleHrefPath:null,blockedWrites:4,creationProbe:'static_assets_only',popupCount:0,creationRequestKinds:['legacy_create'],creationRequests:[{method:'POST',pathTemplate:'/editor-api/v2/publisher/:account/publication',target:'same_page'}],probeTruncated:false}}),{status:409});};
 await assert.rejects(deliverDzenViaRemoteAdapter(input,{env,fetchImpl,verifyExisting:true}),e=>{assert.equal(e.inspection.creationProbe,'static_assets_only');assert.equal(e.inspection.creationRequests[0].pathTemplate,'/editor-api/v2/publisher/:account/publication');return true;});
});
test('DZEN retained draft diagnostic is scoped and never accepted as a publication receipt',async()=>{const draft={protocol:'dzen-retained-draft/1',objectId:'fixture-object',accountMatched:true,editorLoaded:true,titleMatches:true,bodyMatches:true,fileInputCount:1,imageInputCount:0,fileAccepts:['.jpg,.png'],imageCount:0,imageControlLabels:['Добавить изображение'],publishControlCount:1,blockedWrites:0};await assert.rejects(deliverDzenViaRemoteAdapter(input,{env,verifyExisting:true,fetchImpl:async(_url,init)=>{const p=JSON.parse(init.body);return new Response(JSON.stringify({code:'RPD_DZEN_RETAINED_DRAFT',binding:p.binding,traceId:p.traceId,draftInspection:draft}),{status:409});}}),error=>error.message.startsWith('[DZEN_RETAINED_DRAFT_UNSUBMITTED]')&&error.inspection.fileInputCount===1);});
