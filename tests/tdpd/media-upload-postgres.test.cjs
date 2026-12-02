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
