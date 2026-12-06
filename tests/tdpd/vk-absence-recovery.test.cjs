const test=require('node:test'),assert=require('node:assert/strict');
require('ts-node/register/transpile-only');
const {reconcilePublication}=require('../../src/services/unified_publication.service.ts');
const principal={userId:8,actorId:'user:8',profile:'publisher',projectId:23};
function fixture(remote){let writes=0,recovery=0;const task={id:501,project_id:23,channel:{type:'vk'},published_link:null,publication_fact:null};
 const deps={getMember:async()=>({role:'owner',isDemo:false}),getTask:async()=>task,
 reconcileRemoteAbsent:async()=>remote,recordEvent:async()=>{writes++;},
 recoverRemoteAbsence:async(t,actor)=>{recovery++;assert.equal(t,task);assert.equal(actor,'user:8');return{state:'RECONCILED_ABSENT',retryAllowed:true,remoteResolved:true,previousState:'uncertain',ownerReleaseRequired:true};}};
 return{deps,counts:()=>({writes,recovery})};}
test('AR01 VK uses the protected lifecycle rather than returning a bare remote archive as readiness',async()=>{
 const f=fixture({resolved:true,previousState:'uncertain'});const r=await reconcilePublication({projectId:23,taskId:501,confirmedAbsent:true},principal,f.deps);
 assert.equal(r.ownerReleaseRequired,true);assert.deepEqual(f.counts(),{writes:0,recovery:1});
});
test('AR02 unresolved remote absence never grants retry',async()=>{
 const f=fixture({resolved:false,previousState:null});delete f.deps.recoverRemoteAbsence;
 const r=await reconcilePublication({projectId:23,taskId:501,confirmedAbsent:true},principal,f.deps);
 assert.equal(r.retryAllowed,false);assert.equal(r.state,'RECONCILIATION_REQUIRED');
});
test('AR03 non-owner cannot invoke protected recovery',async()=>{
 const f=fixture();f.deps.getMember=async()=>({role:'editor',isDemo:false});
 await assert.rejects(reconcilePublication({projectId:23,taskId:501,confirmedAbsent:true},principal,f.deps),/OWNER_REQUIRED/);
 assert.deepEqual(f.counts(),{writes:0,recovery:0});
});

test('AR08 actual MCP error serialization is actionable, denies Submit and excludes provider exception details',async()=>{
 const {McpServer}=require('@modelcontextprotocol/sdk/server/mcp.js');const{Client}=require('@modelcontextprotocol/sdk/client/index.js');const{InMemoryTransport}=require('@modelcontextprotocol/sdk/inMemory.js');
 const{registerUnifiedPublicationTools}=require('../../src/mcp/tools/unified_publication_tools.ts');const{VkAbsenceRecoveryError}=require('../../src/services/vk_absence_recovery.ts');
 const f=fixture();f.deps.recoverRemoteAbsence=async()=>{throw new VkAbsenceRecoveryError('VK_ABSENCE_PROOF_STALE');};
 const server=new McpServer({name:'synthetic-absence',version:'1'});registerUnifiedPublicationTools(server,principal,async()=>f.deps);
 const client=new Client({name:'synthetic-owner',version:'1'}),[a,b]=InMemoryTransport.createLinkedPair();
 try{await server.connect(a);await client.connect(b);const r=await client.callTool({name:'ba_reconcile_publication',arguments:{projectId:23,taskId:501,confirmedAbsent:true}});
 assert.equal(r.isError,true);assert.equal(r.structuredContent.code,'VK_ABSENCE_PROOF_STALE');assert.equal(r.structuredContent.retryAllowed,false);assert.equal(r.structuredContent.submission_permitted,false);assert.match(r.structuredContent.action,/original trace/);assert.ok(!JSON.stringify(r).includes('Bearer'));}
 finally{await client.close();await server.close();}
});
