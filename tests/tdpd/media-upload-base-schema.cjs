// Synthetic database bootstrap only: apply the real additive migration in the test itself.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{execFileSync}=require('node:child_process');
const target=new URL(process.env.DATABASE_URL);assert.equal(target.hostname,'synthetic-db');assert.equal(target.pathname,'/vk_release_synthetic');
let schema=fs.readFileSync(path.resolve(__dirname,'../../prisma/schema.prisma'),'utf8');
for(const model of ['MediaUpload','MediaUploadChunk']){
 const start=schema.indexOf(`model ${model} {`),end=schema.indexOf('\n}',start);assert.ok(start>=0&&end>start);
 schema=schema.slice(0,start)+schema.slice(end+2);
}
schema=schema.split('\n').filter(line=>line.trim()!=='media_uploads MediaUpload[]').join('\n');
assert.ok(!schema.includes('model MediaUpload'));
const temporary='/tmp/media-upload-base.prisma';fs.writeFileSync(temporary,schema);
execFileSync('/opt/planner/node_modules/.bin/prisma',['db','push','--schema',temporary],{stdio:'inherit'});
