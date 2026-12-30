const test=require('node:test'),assert=require('node:assert/strict');require('ts-node/register/transpile-only');
const {extractNormalizedVkAccountId,isVkRemoteDeliveryReady}=require('../../src/services/vk_remote_delivery.client.ts');
const env={VK_DELIVERY_ENDPOINT:'https://synthetic.invalid/deliver',VK_DELIVERY_BEARER_TOKEN:'synthetic-adapter-token',VK_DELIVERY_INSTALLATION_ID:'synthetic-installation',VK_DELIVERY_PROJECT_ID:'9',VK_DELIVERY_ACCOUNT_ID:'-987'};
test('registered VK account identity never decrypts unrelated OAuth/session credentials',()=>{
 const prior=process.env.CHANNEL_SECRETS_KEY;delete process.env.CHANNEL_SECRETS_KEY;
 try{for(const cfg of [{vk_id:'-987',vk_oauth_access_token_encrypted:'enc:v1:fixture:fixture:fixture'},{raw_account:{vk_id:'-987',vk_refresh_token_encrypted:'enc:v1:fixture:fixture:fixture'}},{vk_id:'-987',raw_account:{vk_id:'-988',vk_oauth_access_token_encrypted:'enc:v1:fixture:fixture:fixture'}}]){const before=JSON.stringify(cfg);assert.equal(extractNormalizedVkAccountId(cfg),'-987');assert.equal(isVkRemoteDeliveryReady(9,cfg,env),true);assert.equal(isVkRemoteDeliveryReady(10,cfg,env),false);assert.equal(JSON.stringify(cfg),before);}}
 finally{if(prior===undefined)delete process.env.CHANNEL_SECRETS_KEY;else process.env.CHANNEL_SECRETS_KEY=prior;}
});
test('current identity overrides legacy snapshot; absent, malformed and foreign identity cannot enable adapter',()=>{
 for(const cfg of [{vk_id:null,raw_account:{vk_id:'-987'}},{vk_id:undefined,raw_account:{vk_id:'-987'}},{vk_id:'-988',raw_account:{vk_id:'-987'}},{vk_id:'987'},{vk_id:{toString(){return '-987';}}},{raw_account:[]},{}])assert.equal(isVkRemoteDeliveryReady(9,cfg,env),false);
 assert.equal(extractNormalizedVkAccountId({vk_id:-987}),'-987');
});
