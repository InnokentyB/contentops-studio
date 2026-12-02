const test=require('node:test'),assert=require('node:assert/strict');require('ts-node/register/transpile-only');
const{mediaChunk,mediaDigest,mediaUploadBegin}=require('../../src/services/media_upload_contract.ts');
const{isToolAllowedForProfile}=require('../../src/mcp/capabilities.ts');
test('MU01 chunks are byte/hash bounded and canonical; no malformed MIME or path input admitted',()=>{
 const bytes=Buffer.from('fixture'),sha=mediaDigest(bytes);assert.deepEqual(mediaChunk(bytes.toString('base64'),sha),bytes);
 for(const val of ['Zm9v\n','data:video/mp4;base64,Zm9v','!!!!','Zg=','Zg==='])assert.throws(()=>mediaChunk(val,sha));
 assert.throws(()=>mediaChunk(Buffer.alloc(1048577).toString('base64'),sha));
 const input={projectId:1,taskId:2,expectedAcceptedRevision:1,expectedDecisionId:3,sha256:sha,byteSize:52428800,fileName:'clip.mp4',idempotencyKey:'fixture'};
 assert.equal(mediaUploadBegin.parse(input).byteSize,52428800);
 for(const change of [{fileName:'../clip.mp4'},{byteSize:52428801},{userId:1},{actorId:'user:1'}])assert.throws(()=>mediaUploadBegin.parse({...input,...change}));
});
test('MU02 Publisher ingestion does not grant visual approval; other roles cannot ingest',()=>{
 for(const op of ['begin','part','status','complete','abort']){assert.equal(isToolAllowedForProfile('publisher',`ba_media_upload_${op}`),true);assert.equal(isToolAllowedForProfile('writer',`ba_media_upload_${op}`),false);}
 assert.equal(isToolAllowedForProfile('publisher','ba_review_image_asset'),false);
});
test('MU03 actual MCP rejects forged actor arguments; error never returns source bytes or secret errors',async()=>{
 const{McpServer}=require('@modelcontextprotocol/sdk/server/mcp.js'),{Client}=require('@modelcontextprotocol/sdk/client/index.js'),{InMemoryTransport}=require('@modelcontextprotocol/sdk/inMemory.js');
 const{registerMediaUploadTools}=require('../../src/mcp/tools/media_upload_tools.ts');
 const server=new McpServer({name:'upload-fixture',version:'1'}),client=new Client({name:'fixture',version:'1'}),[a,b]=InMemoryTransport.createLinkedPair();
 let calls=0;registerMediaUploadTools(server,{userId:1,actorId:'user:1',profile:'publisher',projectId:1},async()=>({status:async()=>{calls++;throw Error('CANARY_TOKEN_DATABASE_ERROR');}}));
 try{await server.connect(a);await client.connect(b);assert.equal((await client.listTools()).tools.length,5);
 const args={projectId:1,uploadId:'123e4567-e89b-42d3-a456-426614174000'};
 const forged=await client.callTool({name:'ba_media_upload_status',arguments:{...args,actorId:'user:999'}});assert.equal(forged.isError,true);assert.equal(calls,0);
 const failed=await client.callTool({name:'ba_media_upload_status',arguments:args});assert.equal(failed.isError,true);assert.equal(failed.structuredContent.code,'MEDIA_UPLOAD_UNAVAILABLE');assert.ok(!JSON.stringify(failed).includes('CANARY'));
 }finally{await client.close();await server.close();}
});
test('MU04 bounded managed upload passes cancellation to R2 and cannot use local/Supabase fallback',async()=>{
 const{StorageService}=require('../../src/services/storage.service.ts');let signal;
 const env={R2_ENABLED:'true',R2_ACCOUNT_ID:'fixture',R2_ACCESS_KEY_ID:'fixture',R2_SECRET_ACCESS_KEY:'fixture',R2_BUCKET:'fixture',R2_PUBLIC_BASE_URL:'https://pub-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.r2.dev'};
 const storage=new StorageService({env,r2Client:{send:async(_command,options)=>{signal=options.abortSignal;}}});
 const control=new AbortController();await storage.uploadFileFromBuffer(Buffer.from('fixture'),'video/mp4','fixture.mp4',control.signal);assert.equal(signal,control.signal);
 await assert.rejects(new StorageService({env:{NODE_ENV:'test'}}).uploadFileFromBuffer(Buffer.from('fixture'),'video/mp4','fixture.mp4',control.signal),/BOUNDED_INGEST_REQUIRES_R2/);
});
test('MU05 current owner can explicitly approve a bound uploaded video through Publisher, without broad Art privileges',()=>{
 assert.equal(isToolAllowedForProfile('publisher','ba_approve_owner_video'),true);
 assert.equal(isToolAllowedForProfile('owner','ba_approve_owner_video'),true);
 for(const role of ['writer','editor','planner','art_director','growth_analyst'])assert.equal(isToolAllowedForProfile(role,'ba_approve_owner_video'),false);
 assert.equal(isToolAllowedForProfile('publisher','ba_review_image_asset'),false);
});
