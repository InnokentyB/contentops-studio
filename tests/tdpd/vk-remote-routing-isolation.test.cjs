const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const{scanRepository}=require('../../scripts/runtime_policy_scanner.cjs');
test('VK remote routing preserves the exact approved legacy sender findings without baseline growth or stale exceptions',()=>{
 const previous=process.cwd();process.chdir(path.resolve(__dirname,'../..'));
 try {
  const file='src/services/telegram_task_publication.service.ts',baseline=JSON.parse(fs.readFileSync('docs/code-quality/runtime-policy-baseline.json','utf8')).entries;
  const scan=scanRepository();assert.deepEqual(scan.errors,[]);
  const key=x=>[x.rule,x.identity,x.count].join(':');
  assert.deepEqual(scan.findings.filter(x=>x.file===file).map(key).sort(),baseline.filter(x=>x.file===file).map(key).sort());
 } finally {process.chdir(previous);}
});
