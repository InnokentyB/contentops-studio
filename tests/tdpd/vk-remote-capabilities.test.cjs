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
