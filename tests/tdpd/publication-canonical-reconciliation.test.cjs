const test=require('node:test'),assert=require('node:assert/strict');require('ts-node/register/transpile-only');
test('Production reconciliation cannot report a canonical fact by only changing task status/link',async()=>{
 const db=require('../../src/db.ts').default,{productionUnifiedPublicationDeps}=require('../../src/services/unified_publication_prisma.ts');
 const original=db.contentItem.updateMany,originalRead=db.contentItem.findFirst;let writes=0;db.contentItem.updateMany=async()=>{writes++;return{count:1};};db.contentItem.findFirst=async({where})=>{assert.deepEqual(where,{id:41,project_id:71});return{channel:{type:'vk'}};};
 try{await assert.rejects(productionUnifiedPublicationDeps().recordManualReconciliation(71,41,'https://vk.com/wall-7654321_39'),/CANONICAL_FACT_RECONCILIATION_REQUIRED/);assert.equal(writes,0);}
 finally{db.contentItem.updateMany=original;db.contentItem.findFirst=originalRead;await db.$disconnect();}
});
test('A channel-binding race cannot fall through to a task-only VK success',async()=>{
 const db=require('../../src/db.ts').default,{productionUnifiedPublicationDeps}=require('../../src/services/unified_publication_prisma.ts'),original=db.contentItem.updateMany,originalRead=db.contentItem.findFirst;let calls=0;
 db.contentItem.findFirst=async()=>({channel:{type:'telegram'}});db.contentItem.updateMany=async({where})=>{calls++;assert.deepEqual(where.channel,{type:{not:'vk'}});return{count:0};};
 try{await assert.rejects(productionUnifiedPublicationDeps().recordManualReconciliation(71,41,'https://vk.com/wall-7654321_39'),/CANONICAL_FACT_RECONCILIATION_REQUIRED/);assert.equal(calls,1);}finally{db.contentItem.updateMany=original;db.contentItem.findFirst=originalRead;await db.$disconnect();}
});
