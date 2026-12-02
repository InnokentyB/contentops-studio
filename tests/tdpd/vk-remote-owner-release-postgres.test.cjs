const test=require('node:test'),assert=require('node:assert/strict'),{randomUUID,createHash}=require('node:crypto');
require('ts-node/register/transpile-only');const{prisma:db,pool}=require('../../src/db.ts');
const{releaseVkRemoteTask,assertVkRemoteRelease}=require('../../src/services/vk_remote_owner_release.service.ts');
const target=new URL(process.env.DATABASE_URL);assert.equal(target.hostname,'synthetic-db');assert.equal(target.pathname,'/vk_release_synthetic');
const hash=x=>createHash('sha256').update(x).digest('hex');let provider=0;global.fetch=async()=>{provider++;throw Error('NO_PROVIDER');};
test.after(async()=>{await db.$disconnect();await pool.end();});
async function fixture(t){
 const key=randomUUID(),user=await db.user.create({data:{email:`release-${key}@example.invalid`,name:'Fixture',password_hash:'not-a-login'}}),project=await db.project.create({data:{name:'Synthetic VK release',slug:`vkr-${key}`}});
 await db.projectMember.create({data:{project_id:project.id,user_id:user.id,role:'owner'}});
 const channel=await db.socialChannel.create({data:{project_id:project.id,name:'Synthetic VK',type:'vk',config:{vk_id:'-7654321'}}});
 const date=new Date('2026-11-01T12:00:00Z'),item=await db.contentItem.create({data:{project_id:project.id,channel_id:channel.id,type:'publication',draft_text:'Accepted fixture copy',content_revision:2,accepted_revision:2,text_state:'accepted',status:'ready_for_execution',handoff_state:'ready',publication_mode:'approval_required',visual_state:'APPROVED',visual_placement:'feed',visual_decision_version:3,schedule_at:date,publish_at:date}});
 const art=await db.artDirectionDecision.create({data:{project_id:project.id,content_item_id:item.id,decision_version:3,source_content_revision:2,channel:'vk',placement:'feed',decision:'GENERATE',reason:'Fixture',actor_id:`user:${user.id}`}});
 const asset=await db.imageAsset.create({data:{project_id:project.id,content_item_id:item.id,decision_id:art.id,content_revision:2,placement:'feed',prompt:'Fixture only',file_url:'https://assets.example.invalid/original.jpg',status:'approved',provenance:{planner_storage:{sha256:hash('original'),mime_type:'image/jpeg'}}}});
 await db.contentItem.update({where:{id:item.id},data:{selected_asset_id:asset.id}});
 t.after(async()=>{await db.project.delete({where:{id:project.id}});await db.user.delete({where:{id:user.id}});});
 const args={projectId:project.id,taskId:item.id,expectedChannelId:channel.id,expectedAcceptedRevision:2,expectedBodySha256:hash(item.draft_text),expectedSelectedAssetId:asset.id,expectedAssetSha256:hash('original'),expectedDecisionId:art.id,expectedDecisionVersion:3,expectedScheduleAt:date.toISOString(),expectedPublishAt:date.toISOString(),expectedManifestChecksum:'sha256:'+hash('manifest'),approvalReference:'owner-approved synthetic fixture',idempotencyKey:'release-v1'};
 const principal={userId:user.id,actorId:`user:${user.id}`,projectId:project.id,profile:'publisher'};
 const deps={transaction:fn=>db.$transaction(fn,{isolationLevel:'Serializable',timeout:10000}),manifest:async()=>args.expectedManifestChecksum,config:()=>({projectId:project.id,accountId:'-7654321',installationId:'fixture',endpoint:'https://adapter.example.invalid/deliver',bearerToken:'NO_TOKEN'})};
 return{args,principal,deps,item,project,user,asset};
}
test('VRPG01 actual PostgreSQL locks/schema/CAS/audit work without queue, attempt or provider',async t=>{
 const f=await fixture(t);await releaseVkRemoteTask(f.args,f.principal,f.deps);await releaseVkRemoteTask(f.args,f.principal,f.deps);
 const task=await db.contentItem.findUnique({where:{id:f.item.id},include:{channel:true,selected_asset:true,publication_fact:true}});
 assert.equal(task.publication_mode,'owner_released');assert.equal(task.status,'ready_for_execution');await db.$transaction(tx=>assertVkRemoteRelease(tx,task,f.project.id,f.deps),{isolationLevel:'Serializable'});
 assert.equal(await db.workflowEvent.count({where:{project_id:f.project.id}}),1);for(const model of[db.workItem,db.deliveryAttempt,db.publicationFact])assert.equal(await model.count({where:{project_id:f.project.id}}),0);assert.equal(provider,0);
});
test('VRPG02 simultaneous releases cannot create conflicting authority',async t=>{
 const f=await fixture(t),out=await Promise.allSettled([releaseVkRemoteTask(f.args,f.principal,f.deps),releaseVkRemoteTask({...f.args,idempotencyKey:'different-release'},f.principal,f.deps)]);
 assert.equal(out.filter(x=>x.status==='fulfilled').length,1);assert.equal(await db.workflowEvent.count({where:{project_id:f.project.id}}),1);assert.equal(provider,0);
});
test('VRPG03 revoked owner and changed asset block proof under actual transaction locks',async t=>{
 const f=await fixture(t);await releaseVkRemoteTask(f.args,f.principal,f.deps);
 const task=await db.contentItem.findUnique({where:{id:f.item.id},include:{channel:true,selected_asset:true,publication_fact:true}});
 await db.imageAsset.update({where:{id:f.asset.id},data:{file_url:'https://assets.example.invalid/replaced.jpg'}});
 await assert.rejects(db.$transaction(tx=>assertVkRemoteRelease(tx,task,f.project.id,f.deps),{isolationLevel:'Serializable'}));
 await db.projectMember.updateMany({where:{project_id:f.project.id},data:{role:'editor'}});await assert.rejects(releaseVkRemoteTask(f.args,f.principal,f.deps));assert.equal(provider,0);
});
test('VRPG04 actual source-provided MP4 Clip release binds placement, decision and asset inside locks',async t=>{
 const f=await fixture(t);await db.contentItem.update({where:{id:f.item.id},data:{visual_placement:'clip'}});
 await db.artDirectionDecision.updateMany({where:{content_item_id:f.item.id},data:{placement:'clip',decision:'MANUAL_ASSET_REQUIRED'}});
 await db.imageAsset.update({where:{id:f.asset.id},data:{placement:'clip',file_url:'https://assets.example.invalid/clip.mp4',provenance:{planner_storage:{sha256:hash('original'),mime_type:'video/mp4',byte_size:12345}}}});
 const proof=await releaseVkRemoteTask(f.args,f.principal,f.deps);assert.equal(proof.placement,'clip');
 const task=await db.contentItem.findUnique({where:{id:f.item.id},include:{channel:true,selected_asset:true,publication_fact:true}});
 await db.$transaction(tx=>assertVkRemoteRelease(tx,task,f.project.id,f.deps),{isolationLevel:'Serializable'});
 await db.contentItem.update({where:{id:f.item.id},data:{visual_placement:'feed'}});
 await assert.rejects(db.$transaction(tx=>assertVkRemoteRelease(tx,task,f.project.id,f.deps),{isolationLevel:'Serializable'}));assert.equal(provider,0);
});
