const test=require('node:test'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),fs=require('node:fs');
require('ts-node/register/transpile-only');const{prisma:db,pool}=require('../../src/db.ts');
const{MediaUploadService}=require('../../src/services/media_upload.service.ts'),{mediaDigest,MEDIA_CHUNK_BYTES}=require('../../src/services/media_upload_contract.ts');
const url=new URL(process.env.DATABASE_URL);assert.equal(url.hostname,'synthetic-db');assert.equal(url.pathname,'/vk_release_synthetic');
let providerCalls=0;global.fetch=async()=>{providerCalls++;throw Error('NO_PROVIDER');};
test.before(async()=>{if((await pool.query("SELECT to_regclass('planner.media_uploads') AS existing")).rows[0].existing)return;await pool.query(fs.readFileSync(require('node:path').resolve(__dirname,'../../prisma/migrations/20261202100000_media_upload_sessions/migration.sql'),'utf8'));});
test.after(async()=>{assert.equal(providerCalls,0);await db.$disconnect();await pool.end();});
async function fixture(t,size=MEDIA_CHUNK_BYTES+37){
 const key=randomUUID(),user=await db.user.create({data:{email:`upload-${key}@example.invalid`,name:'Fixture',password_hash:'not-a-login'}}),project=await db.project.create({data:{name:'Synthetic clip upload',slug:`mu-${key}`}});
 await db.projectMember.create({data:{project_id:project.id,user_id:user.id,role:'owner'}});
 const channel=await db.socialChannel.create({data:{project_id:project.id,name:'Synthetic VK',type:'vk',config:{vk_id:'-7654321'}}});
 const item=await db.contentItem.create({data:{project_id:project.id,channel_id:channel.id,type:'publication',draft_text:'Accepted caption',content_revision:2,accepted_revision:2,text_state:'accepted',status:'drafted',handoff_state:'blocked',publication_mode:'approval_required',visual_state:'MANUAL_ASSET_REQUIRED',visual_placement:'clip',visual_decision_version:3}});
 const art=await db.artDirectionDecision.create({data:{project_id:project.id,content_item_id:item.id,decision_version:3,source_content_revision:2,channel:'vk',placement:'clip',decision:'MANUAL_ASSET_REQUIRED',reason:'Owner supplied video',actor_id:`user:${user.id}`}});
 t.after(async()=>{await pool.query('DELETE FROM planner.media_uploads WHERE project_id=$1',[project.id]);await db.project.delete({where:{id:project.id}});await db.user.delete({where:{id:user.id}});});
 const principal={userId:user.id,actorId:`user:${user.id}`,projectId:project.id,profile:'publisher'};
 const bytes=Buffer.alloc(size,7);bytes.write('ftyp',4);let stored=0,attached=0;
 const service=new MediaUploadService({transaction:fn=>db.$transaction(fn,{isolationLevel:'Serializable',timeout:15000}),store:async(data,key)=>{stored++;assert.deepEqual(data,bytes);return`https://assets.example.invalid/${key}`;},attach:async(tx,row,fileUrl,metadata,actorId)=>{
 attached++;const artService=require('../../src/services/art_direction.service.ts').default;
 const result=await artService.attachVisualSource({projectId:row.project_id,actorId,contentItemId:row.task_id,fileUrl,decisionId:art.id,provenance:{source:'owner_provided_video',planner_storage:{managed:true,...metadata}}},tx);return result.asset_id;}});
 const args={projectId:project.id,taskId:item.id,expectedAcceptedRevision:2,expectedDecisionId:art.id,sha256:mediaDigest(bytes),byteSize:size,fileName:'clip.mp4',idempotencyKey:'fixture-upload'};
 async function upload(){const receipt=await service.begin(args,principal);const scope={projectId:project.id,uploadId:receipt.upload_id};for(let start=0,part=0;start<size;start+=MEDIA_CHUNK_BYTES,part++){const data=bytes.subarray(start,start+MEDIA_CHUNK_BYTES);await service.part({...scope,part,dataBase64:data.toString('base64'),sha256:mediaDigest(data)},principal);}return scope;}
 return{service,principal,args,bytes,item,project,user,art,upload,get stored(){return stored;},get attached(){return attached;}};
}
test('MUPG01 >10MiB MP4 traverses resumable upload and canonical source review once, never auto-approved',async t=>{
 const f=await fixture(t,10*MEDIA_CHUNK_BYTES+37),scope=await f.upload();const receipt=await f.service.complete(scope,f.principal);
 assert.equal(receipt.state,'completed');assert.equal(receipt.visual_state,'IN_REVIEW');await f.service.complete(scope,f.principal);assert.equal(f.stored,1);assert.equal(f.attached,1);
 const task=await db.contentItem.findUnique({where:{id:f.item.id},include:{image_assets:true,publication_fact:true}});
 assert.equal(task.visual_state,'IN_REVIEW');assert.equal(task.publication_mode,'approval_required');assert.equal(task.image_assets.length,1);assert.equal(task.image_assets[0].status,'candidate');assert.equal(task.selected_asset_id,null);assert.equal(task.publication_fact,null);
 assert.equal((await pool.query('SELECT count(*) FROM planner.media_upload_chunks WHERE upload_id=$1',[scope.uploadId])).rows[0].count,'0');
});
test('MUPG02 ownership, stable keys, incomplete/hash-conflicting chunks and quota are enforced',async t=>{
 const f=await fixture(t),begin=await f.service.begin(f.args,f.principal),scope={projectId:f.project.id,uploadId:begin.upload_id};
 assert.equal((await f.service.begin(f.args,f.principal)).upload_id,scope.uploadId);
 await assert.rejects(f.service.begin({...f.args,fileName:'changed.mp4'},f.principal),/IDEMPOTENCY_CONFLICT/);
 await assert.rejects(f.service.status(scope,{...f.principal,actorId:'user:999'}),/OWNER_REQUIRED/);
 await assert.rejects(f.service.status({...scope,projectId:f.project.id+1},f.principal),/OWNER_REQUIRED/);
 await assert.rejects(f.service.complete(scope,f.principal),/INCOMPLETE/);assert.equal(f.stored,0);
 const data=f.bytes.subarray(0,MEDIA_CHUNK_BYTES),part={...scope,part:0,dataBase64:data.toString('base64'),sha256:mediaDigest(data)};
 await f.service.part(part,f.principal);await f.service.part(part,f.principal);
 const changed=Buffer.alloc(MEDIA_CHUNK_BYTES,8);await assert.rejects(f.service.part({...part,dataBase64:changed.toString('base64'),sha256:mediaDigest(changed)},f.principal),/IDEMPOTENCY_CONFLICT/);
 await f.service.begin({...f.args,idempotencyKey:'second'},f.principal);await assert.rejects(f.service.begin({...f.args,idempotencyKey:'third'},f.principal),/QUOTA/);
 await f.service.abort(scope,f.principal);await assert.rejects(f.service.part(part,f.principal),/NOT_OPEN/);
});
test('MUPG03 changed accepted package or revoked owner prevents completion without a candidate',async t=>{
 const f=await fixture(t),scope=await f.upload();await db.contentItem.update({where:{id:f.item.id},data:{draft_text:'Changed caption'}});
 await assert.rejects(f.service.complete(scope,f.principal),/PACKAGE_CHANGED/);assert.equal(f.stored,0);
 await db.projectMember.updateMany({where:{project_id:f.project.id},data:{role:'editor'}});await assert.rejects(f.service.status(scope,f.principal),/OWNER_REQUIRED/);assert.equal(f.attached,0);
});
test('MUPG04 concurrent completions commit at most one candidate and preserve status on replay',async t=>{
 const f=await fixture(t),scope=await f.upload(),out=await Promise.allSettled([f.service.complete(scope,f.principal),f.service.complete(scope,f.principal)]);
 assert.ok(out.some(result=>result.status==='fulfilled'));assert.equal(await db.imageAsset.count({where:{content_item_id:f.item.id}}),1);
 assert.equal((await f.service.status(scope,f.principal)).state,'completed');await f.service.complete(scope,f.principal);
});
test('MUPG05 expired uploads are held and private staging can be explicitly aborted',async t=>{
 const f=await fixture(t),scope=await f.upload();await pool.query("UPDATE planner.media_uploads SET expires_at=now()-interval '1 minute' WHERE id=$1",[scope.uploadId]);
 assert.equal((await f.service.status(scope,f.principal)).state,'expired');await assert.rejects(f.service.complete(scope,f.principal),/NOT_OPEN/);await f.service.abort(scope,f.principal);assert.equal(f.stored,0);
});
test('MUPG06 interrupted storage frees only its processing lease and allows safe ingestion retry',async t=>{
 const f=await fixture(t),scope=await f.upload();const original=f.service.deps.store;let failed=true;
 f.service.deps.store=async(...args)=>{if(failed){failed=false;throw Error('synthetic storage interruption');}return original(...args);};
 await assert.rejects(f.service.complete(scope,f.principal),/storage interruption/);assert.equal((await f.service.status(scope,f.principal)).state,'open');
 await f.service.complete(scope,f.principal);assert.equal(f.attached,1);
});
async function ownerConsent(f,scope){
 const assets=await db.imageAsset.findMany({where:{content_item_id:f.item.id}}),asset=assets[0];
 const{approveOwnerVideo}=require('../../src/services/owner_video_consent.service.ts');
 const deps={transaction:fn=>db.$transaction(fn,{isolationLevel:'Serializable',timeout:15000}),manifest:async()=>`sha256:${'a'.repeat(64)}`,review:async(tx,args)=>require('../../src/services/image_asset.service.ts').default.reviewImageAsset(args,tx)};
 const args={projectId:f.project.id,taskId:f.item.id,assetId:asset.id,expectedUploadId:scope.uploadId,expectedAssetVersion:asset.asset_version,
 expectedChannelId:f.item.channel_id,expectedAcceptedRevision:2,expectedDecisionId:f.art.id,expectedDecisionVersion:3,expectedBodySha256:mediaDigest('Accepted caption'),
 expectedAssetSha256:mediaDigest(f.bytes),expectedFileUrlSha256:mediaDigest(asset.file_url),expectedManifestChecksum:`sha256:${'a'.repeat(64)}`,
 ownerConfirmation:'approve_exact_video_and_caption',approvalReference:'Fixture human explicitly approved this exact video and caption',idempotencyKey:'fixture-owner-review'};
 return{args,deps,approve:(input=args,principal=f.principal)=>approveOwnerVideo(input,principal,deps)};
}
test('MUPG07 exact human-owner video consent selects the candidate, audits once and never releases or sends',async t=>{
 const f=await fixture(t),scope=await f.upload();await f.service.complete(scope,f.principal);const c=await ownerConsent(f,scope);
 const result=await c.approve();assert.equal(result.approved,true);assert.equal(result.released,false);assert.equal(result.published,false);assert.equal((await c.approve()).replayed,true);
 const task=await db.contentItem.findUnique({where:{id:f.item.id},include:{publication_fact:true}});assert.equal(task.visual_state,'APPROVED');assert.equal(task.status,'ready_for_execution');assert.equal(task.selected_asset_id,c.args.assetId);assert.equal(task.publication_mode,'approval_required');assert.equal(task.publication_fact,null);
 assert.equal(await db.workflowEvent.count({where:{project_id:f.project.id,command:'ba_approve_owner_video'}}),1);
 assert.equal(await db.workItem.count({where:{project_id:f.project.id,kind:'visual_review',state:'completed'}}),1);
 await assert.rejects(c.approve({...c.args,approvalReference:'A different statement cannot reuse this same review key'}),/IDEMPOTENCY_CONFLICT/);
});
test('MUPG08 owner consent rejects changed binding/manifest/identity and cannot take an existing Art claim',async t=>{
 const f=await fixture(t),scope=await f.upload();await f.service.complete(scope,f.principal);const c=await ownerConsent(f,scope);
 for(const field of ['expectedBodySha256','expectedAssetSha256','expectedFileUrlSha256'])await assert.rejects(c.approve({...c.args,[field]:'b'.repeat(64)}),/PACKAGE_CHANGED/);
 await assert.rejects(c.approve({...c.args,expectedManifestChecksum:`sha256:${'b'.repeat(64)}`}),/PACKAGE_CHANGED/);
 for(const principal of [null,{...f.principal,profile:'art_director'},{...f.principal,actorId:'user:999'}])await assert.rejects(c.approve(c.args,principal),/OWNER_REQUIRED/);
 const work=await db.workItem.findFirst({where:{project_id:f.project.id,kind:'visual_review'}});await db.workItem.update({where:{id:work.id},data:{state:'claimed',lease_actor_id:'other-reviewer',lease_token:'existing-lease',lease_expires_at:new Date(Date.now()+300000)}});
 await assert.rejects(c.approve(),/REVIEW_BUSY/);const preserved=await db.workItem.findUnique({where:{id:work.id}});assert.equal(preserved.lease_token,'existing-lease');assert.equal(preserved.lease_actor_id,'other-reviewer');assert.equal(await db.workflowEvent.count({where:{project_id:f.project.id}}),0);
 const asset=await db.imageAsset.findUnique({where:{id:c.args.assetId}});assert.equal(asset.status,'candidate');
});
test('MUPG09 concurrent owner consent commits at most one exact review and cannot approve a replacement file',async t=>{
 const f=await fixture(t),scope=await f.upload();await f.service.complete(scope,f.principal);const c=await ownerConsent(f,scope);
 const out=await Promise.allSettled([c.approve(),c.approve()]);assert.ok(out.some(result=>result.status==='fulfilled'));assert.equal(await db.workflowEvent.count({where:{project_id:f.project.id,command:'ba_approve_owner_video'}}),1);
 await db.imageAsset.update({where:{id:c.args.assetId},data:{file_url:'https://assets.example.invalid/changed.mp4'}});await assert.rejects(c.approve(),/PACKAGE_CHANGED/);
});
test('MUPG10 actual MCP requires explicit owner confirmation and rejects actor injection before canonical review',async t=>{
 const f=await fixture(t),scope=await f.upload();await f.service.complete(scope,f.principal);const c=await ownerConsent(f,scope);
 const{McpServer}=require('@modelcontextprotocol/sdk/server/mcp.js'),{Client}=require('@modelcontextprotocol/sdk/client/index.js'),{InMemoryTransport}=require('@modelcontextprotocol/sdk/inMemory.js');
 const{registerOwnerVideoConsentTools}=require('../../src/mcp/tools/owner_video_consent_tools.ts'),{approveOwnerVideo}=require('../../src/services/owner_video_consent.service.ts');
 const server=new McpServer({name:'owner-video-fixture',version:'1'}),client=new Client({name:'owner',version:'1'}),[a,b]=InMemoryTransport.createLinkedPair();
 registerOwnerVideoConsentTools(server,f.principal,(raw,p)=>approveOwnerVideo(raw,p,c.deps));
 try{await server.connect(a);await client.connect(b);const missing={...c.args};delete missing.ownerConfirmation;
 for(const args of [missing,{...c.args,actorId:'user:999'}]){const result=await client.callTool({name:'ba_approve_owner_video',arguments:args});assert.equal(result.isError,true);}
 assert.equal((await db.imageAsset.findUnique({where:{id:c.args.assetId}})).status,'candidate');
 const approved=await client.callTool({name:'ba_approve_owner_video',arguments:c.args});assert.ok(!approved.isError);assert.equal(approved.structuredContent.approved,true);assert.equal(approved.structuredContent.published,false);
 }finally{await client.close();await server.close();}
});
test('MUPG11 failed canonical review rolls back consent and claim, and never leaves an approved asset',async t=>{
 const f=await fixture(t),scope=await f.upload();await f.service.complete(scope,f.principal);const c=await ownerConsent(f,scope);c.deps.review=async()=>{throw Error('synthetic review failure');};
 await assert.rejects(c.approve(),/review failure/);assert.equal((await db.imageAsset.findUnique({where:{id:c.args.assetId}})).status,'candidate');
 assert.equal(await db.workflowEvent.count({where:{project_id:f.project.id}}),0);assert.equal((await db.workItem.findFirst({where:{project_id:f.project.id,kind:'visual_review'}})).state,'available');
});
test('MUPG12 original uncertain publication marker blocks owner video consent without review changes',async t=>{
 const f=await fixture(t),scope=await f.upload();await f.service.complete(scope,f.principal);const c=await ownerConsent(f,scope);
 await db.contentItem.update({where:{id:f.item.id},data:{quality_report:{publication_task_delivery:{state:'provider_call_started'}}}});
 await assert.rejects(c.approve(),/SOURCE_REQUEST_REQUIRED/);assert.equal((await db.imageAsset.findUnique({where:{id:c.args.assetId}})).status,'candidate');assert.equal(await db.workflowEvent.count({where:{project_id:f.project.id}}),0);
});
test('MUPG13 owner consent flows into the existing generic Clip release without a special business path',async t=>{
 const f=await fixture(t),date=new Date('2026-11-01T12:00:00Z');await db.contentItem.update({where:{id:f.item.id},data:{schedule_at:date,publish_at:date}});
 const scope=await f.upload();await f.service.complete(scope,f.principal);const c=await ownerConsent(f,scope);await c.approve();
 const{releaseVkRemoteTask,assertVkRemoteRelease}=require('../../src/services/vk_remote_owner_release.service.ts');
 const release={projectId:f.project.id,taskId:f.item.id,expectedChannelId:f.item.channel_id,expectedAcceptedRevision:2,
 expectedBodySha256:c.args.expectedBodySha256,expectedSelectedAssetId:c.args.assetId,expectedAssetSha256:c.args.expectedAssetSha256,
 expectedDecisionId:f.art.id,expectedDecisionVersion:3,expectedScheduleAt:date.toISOString(),expectedPublishAt:date.toISOString(),expectedManifestChecksum:c.args.expectedManifestChecksum,
 approvalReference:'Fixture owner separately authorized sending this exact Clip',idempotencyKey:'fixture-clip-release'};
 const deps={transaction:fn=>db.$transaction(fn,{isolationLevel:'Serializable',timeout:15000}),manifest:c.deps.manifest,
 config:()=>({projectId:f.project.id,accountId:'-7654321',installationId:'fixture-installation',endpoint:'https://adapter.example.invalid/deliver',bearerToken:'NO_REAL_TOKEN'})};
 const proof=await releaseVkRemoteTask(release,f.principal,deps);assert.equal(proof.placement,'clip');
 const task=await db.contentItem.findUnique({where:{id:f.item.id},include:{channel:true,selected_asset:true,publication_fact:true}});
 await db.$transaction(tx=>assertVkRemoteRelease(tx,task,f.project.id,deps),{isolationLevel:'Serializable'});assert.equal(task.publication_mode,'owner_released');assert.equal(task.publication_fact,null);assert.equal(providerCalls,0);
});
