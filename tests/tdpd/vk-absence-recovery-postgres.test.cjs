const test=require('node:test'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
require('ts-node/register/transpile-only');const{prisma:db,pool}=require('../../src/db.ts');
const{recoverAbsentVkPublication,vkAbsenceRecoveryDependencies}=require('../../src/services/vk_absence_recovery.ts');
const{computePublicationPackageHash}=require('../../src/services/unified_publication_contract.ts');
const target=new URL(process.env.DATABASE_URL);assert.equal(target.hostname,'synthetic-db');assert.equal(target.pathname,'/vk_release_synthetic');
let native=0;global.fetch=async()=>{native++;throw Error('NO_NATIVE_CALLS');};
test.after(async()=>{await db.$disconnect();await pool.end();});
async function fixture(t){
 const key=randomUUID(),user=await db.user.create({data:{email:`absence-${key}@example.invalid`,name:'Fixture',password_hash:'not-a-login'}}),project=await db.project.create({data:{name:'Synthetic absence',slug:`absence-${key}`}});
 await db.projectMember.create({data:{project_id:project.id,user_id:user.id,role:'owner'}});
 const actorId=`user:${user.id}`,channel=await db.socialChannel.create({data:{project_id:project.id,name:'Fixture',type:'vk',config:{vk_id:'-7654321'}}});
 const date=new Date('2026-11-01T12:00:00Z'),item=await db.contentItem.create({data:{project_id:project.id,channel_id:channel.id,type:'publication',draft_text:'Accepted clip',content_revision:2,accepted_revision:2,text_state:'accepted',status:'publishing',handoff_state:'ready',publication_mode:'owner_released',visual_state:'APPROVED',visual_placement:'clip',visual_decision_version:1,schedule_at:date,publish_at:date,quality_report:{publication_task_delivery:{state:'provider_result_uncertain'},provider_result_uncertain:true,other_marker:'retained'}}});
 const art=await db.artDirectionDecision.create({data:{project_id:project.id,content_item_id:item.id,decision_version:1,source_content_revision:2,channel:'vk',placement:'clip',decision:'SOURCE_REQUIRED',reason:'Fixture',actor_id:actorId}});
 const sha='a'.repeat(64),asset=await db.imageAsset.create({data:{project_id:project.id,content_item_id:item.id,decision_id:art.id,content_revision:2,placement:'clip',prompt:'Fixture',file_url:'https://assets.example.invalid/clip.mp4',status:'approved',provenance:{planner_storage:{sha256:sha,mime_type:'video/mp4'}}}});
 await db.contentItem.update({where:{id:item.id},data:{selected_asset_id:asset.id}});
 const scope={projectId:project.id,taskId:item.id,actorId},packageHash=computePublicationPackageHash({...scope,channelId:channel.id,placement:'clip',text:item.draft_text,mediaSha256:sha});
 const event=data=>db.workflowEvent.create({data:{project_id:project.id,content_item_id:item.id,actor_id:actorId,...data}});
 await event({command:'ba_approve_publication',idempotency_key:'original-send',after_state:{package_hash:packageHash}});
 await event({command:'publication_delivery_trace',after_state:{version:1,projectId:project.id,taskId:item.id,traceId:'b'.repeat(32),at:date.toISOString(),event:'remote_response',elapsedMs:100,httpStatus:422}});
 await event({command:'ba_reconcile_publication',after_state:{resolution:'owner_confirmed_absent',remote_resolved:true,previous_state:'uncertain'}});
 t.after(async()=>{await db.project.delete({where:{id:project.id}});await db.user.delete({where:{id:user.id}});});
 return{scope,item,project,event,deps:vkAbsenceRecoveryDependencies(db)};
}
test('ARPG01 real locks, transaction, audit and idempotent replay preserve original trace; no provider/fact/send',async t=>{
 const f=await fixture(t);await recoverAbsentVkPublication(f.scope,f.deps);await recoverAbsentVkPublication(f.scope,f.deps);
 const row=await db.contentItem.findUnique({where:{id:f.item.id}});assert.equal(row.status,'ready_for_execution');assert.equal(row.publication_mode,'approval_required');assert.equal(row.quality_report.other_marker,'retained');
 const events=await db.workflowEvent.findMany({where:{project_id:f.project.id}});assert.equal(events.length,4);assert.equal(events.filter(x=>x.command==='publication_delivery_trace').length,1);
 assert.equal(await db.publicationFact.count({where:{project_id:f.project.id}}),0);assert.equal(native,0);
});
test('ARPG02 parallel recoveries serialize or reject; never duplicate recovery authority',async t=>{
 const f=await fixture(t);const r=await Promise.allSettled([recoverAbsentVkPublication(f.scope,f.deps),recoverAbsentVkPublication(f.scope,f.deps)]);
 assert.ok(r.some(x=>x.status==='fulfilled'));assert.equal(await db.workflowEvent.count({where:{project_id:f.project.id,command:'ba_reconcile_publication.absence_recovered'}}),1);assert.equal(native,0);
});
test('ARPG03 a package edit after archived proof blocks recovery without a new provider action',async t=>{
 const f=await fixture(t);await db.contentItem.update({where:{id:f.item.id},data:{draft_text:'Changed caption'}});
 await assert.rejects(recoverAbsentVkPublication(f.scope,f.deps),/PACKAGE_CHANGED|PROOF_STALE/);
 assert.equal((await db.contentItem.findUnique({where:{id:f.item.id}})).status,'publishing');assert.equal(await db.workflowEvent.count({where:{project_id:f.project.id}}),3);assert.equal(native,0);
});
