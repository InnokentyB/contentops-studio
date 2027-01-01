const fs=require('node:fs'),path=require('node:path'),{spawnSync}=require('node:child_process');
const root='/tmp/dzen-provider',evidence='/workspace/docs/tdpd/dzen-verified-delivery';
function run(command,args,cwd=root){const p=spawnSync(command,args,{cwd,stdio:'inherit',env:process.env});if(p.status!==0)process.exit(p.status||1);}
run('sha256sum',['-c','provider-inputs.sha256'],evidence);fs.mkdirSync(root,{recursive:true});
run('tar',['-xzf',evidence+'/provider-baseline.tar.gz','-C',root]);
fs.symlinkSync('/opt/planner/node_modules',root+'/node_modules','dir');
run('/opt/planner/node_modules/.bin/tsc',['-p',root+'/services/provider-delivery/tsconfig.json','--outDir','/tmp/dzen-baseline-rpd']);
run('git',['apply',evidence+'/provider.patch']);
run('/opt/planner/node_modules/.bin/tsc',['-p',root+'/services/provider-delivery/tsconfig.json','--outDir','/opt/planner/rpd-dist']);
fs.symlinkSync('/opt/planner/rpd-dist',root+'/rpd-dist','dir');
process.env.TS_NODE_PROJECT=root+'/services/provider-delivery/tsconfig.json';
const tests=['provider-delivery','provider-delivery-journal','provider-delivery-runner','provider-delivery-storage-fault','provider-delivery-runtime','provider-delivery-observation','provider-delivery-tracing','vk-publication-verification','vk-clip-readback','vk-wall-readback','dzen-native-verification','dzen-verification-route','dzen-rollback-compatibility','dzen-write-fence','dzen-editor-open','dzen-continuation'];
run(process.execPath,['--test','--test-concurrency=1',...tests.map(name=>path.join(root,'tests/tdpd',name+'.test.cjs'))]);
if(process.env.PROVIDER_EXPORT_DIR){if(process.env.PROVIDER_EXPORT_DIR!=='/exports')throw Error('Export must use the explicit isolated /exports mount');fs.cpSync('/opt/planner/rpd-dist','/exports',{recursive:true});}
