const test=require('node:test'),assert=require('node:assert/strict');require('ts-node/register/transpile-only');
const{fetchVkRemoteCapabilities}=require('../../src/services/vk_remote_capabilities.ts');
const config={endpoint:'https://adapter.example.invalid/deliver',bearerToken:'CANARY_SECRET',projectId:71,accountId:'-7654321',installationId:'fixture'};
const report={protocol:'planner-delivery-capabilities/1',provider:'vk',projectId:71,accountId:'-7654321',installationId:'fixture',buildSha256:'a'.repeat(64),evidenceBasis:'self_reported_code',formats:['feed_image','clip_mp4'],maxVideoBytes:52428800,chromiumSandbox:true,mediaOriginsConfigured:true,nativeSession:'NOT_CHECKED',nativeClipPermission:'NOT_CHECKED',publicationAuthorized:false};
test('Capability command calls only registered same-origin metadata and preserves native UNKNOWN',async()=>{
 const result=await fetchVkRemoteCapabilities(config,async(url,args)=>{assert.equal(url.href,'https://adapter.example.invalid/capabilities');assert.equal(args.method,'GET');assert.equal(args.redirect,'error');assert.equal(args.body,undefined);return Response.json(report);});
 assert.equal(result.nativeClipPermission,'NOT_CHECKED');assert.equal(result.publicationAuthorized,false);assert.ok(!JSON.stringify(result).includes('CANARY'));
});
test('Malformed/foreign/oversize/unsupported capability cannot prove readiness or leak provider response',async()=>{
 for(const body of [{...report,projectId:72},{...report,accountId:'-777'},{...report,secret:'CANARY_SECRET'},'x'.repeat(17000)])await assert.rejects(fetchVkRemoteCapabilities(config,async()=>Response.json(body)),/CAPABILITIES_UNVERIFIED/);
 await assert.rejects(fetchVkRemoteCapabilities(config,async()=>new Response('secret',{status:404})),/CAPABILITIES_UNVERIFIED/);
});
test('Capability failures identify repair boundary without leaking response, URL or bearer',async()=>{
 for(const status of [401,403,404,503])await assert.rejects(fetchVkRemoteCapabilities(config,async()=>new Response('CANARY_SECRET',{status})),error=>error.reason==='HTTP_STATUS'&&error.httpStatus===status&&!JSON.stringify(error).includes('CANARY'));
 await assert.rejects(fetchVkRemoteCapabilities(config,async()=>{throw new Error('CANARY_SECRET')}),error=>error.reason==='NETWORK_ERROR'&&!error.message.includes('CANARY'));
 await assert.rejects(fetchVkRemoteCapabilities(config,async()=>{throw new DOMException('CANARY_SECRET','TimeoutError')}),error=>error.reason==='TIMEOUT');
 await assert.rejects(fetchVkRemoteCapabilities(config,async()=>new Response('CANARY_SECRET')),error=>error.reason==='INVALID_JSON');
 await assert.rejects(fetchVkRemoteCapabilities(config,async()=>Response.json({...report,projectId:72})),error=>error.reason==='SCOPE_MISMATCH');
 await assert.rejects(fetchVkRemoteCapabilities(config,async()=>Response.json({...report,secret:'CANARY_SECRET'})),error=>error.reason==='INVALID_REPORT');
});
test('Publisher tool returns only closed diagnostics and never raw failure details',async()=>{
 const capabilities=require('../../src/services/vk_remote_capabilities.ts');
 const {registerVkRemoteCapabilitiesTools}=require('../../src/mcp/tools/vk_remote_capabilities_tools.ts');
 const original=capabilities.getVkRemoteCapabilities;let execute;
 registerVkRemoteCapabilitiesTools({registerTool(name,options,handler){assert.equal(name,'ba_get_vk_remote_capabilities');assert.equal(options.annotations.readOnlyHint,true);execute=handler;}},null);
 try{
  for(const failure of [new capabilities.VkCapabilityFailure('HTTP_STATUS',404),new Error('CANARY_SECRET https://secret.invalid')]){
   capabilities.getVkRemoteCapabilities=async()=>{throw failure;};
   const result=await execute({projectId:71,channelId:82});
   const serialized=JSON.stringify(result);assert.equal(result.isError,true);assert.ok(!serialized.includes('CANARY'));assert.ok(!serialized.includes('secret.invalid'));
   const body=JSON.parse(result.content[0].text);assert.equal(body.publicationReady,false);assert.equal(body.nativeReadiness,'NOT_CHECKED');assert.match(body.action,/Do not send/);
   assert.deepEqual(body.diagnostic,failure instanceof capabilities.VkCapabilityFailure?{reason:'HTTP_STATUS',httpStatus:404}:{reason:'CONFIGURATION_OR_AUTHORIZATION'});
  }
 }finally{capabilities.getVkRemoteCapabilities=original;}
});
