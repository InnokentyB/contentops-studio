const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');
const base=process.env.PLANNER_DIST||'/app/dist';
const api=fs.existsSync(base+'/services/dzen_verified_lifecycle.js')?require(base+'/services/dzen_verified_lifecycle.js'):{};
function fixture(){const state={claimed:false,submits:0,facts:0,frozen:0,reads:0,fail:false,factFail:false};const claim={attemptId:81};
 const deps={async claim(){if(state.claimed)return{previous:{outcome:'uncertain_after_submit',reason:'DZEN_RECONCILIATION_REQUIRED',retryAllowed:false}};state.claimed=true;return{claim};},
 async deliver(){state.submits++;if(state.fail)throw Error('network timeout fixture-secret');return{publishedLink:'https://dzen.ru/a/fixture-object'};},
 async verify(){state.reads++;return{publishedLink:'https://dzen.ru/a/fixture-object'};},async complete(){if(state.factFail)throw Error('db failure');state.facts++;return{outcome:'published',permalink:'https://dzen.ru/a/fixture-object',factId:91};},async freeze(){state.frozen++;}};
 return{state,deps,claim};}
function run(f,reconcile=false){assert.equal(typeof api.runVerifiedDzenLifecycle,'function','verified Dzen lifecycle must exist');return api.runVerifiedDzenLifecycle(f.deps,reconcile?f.claim:undefined);}
test('DZEN-L01 one native verified send returns a real canonical fact',async()=>{const f=fixture();assert.equal((await run(f)).factId,91);assert.equal(f.state.submits,1);assert.equal(f.state.facts,1);});
test('DZEN-L02 lost result freezes original claim and never sends again',async()=>{const f=fixture();f.state.fail=true;assert.equal((await run(f)).retryAllowed,false);assert.equal((await run(f)).retryAllowed,false);assert.equal(f.state.submits,1);assert.equal(f.state.facts,0);assert.equal(f.state.frozen,1);});
test('DZEN-L03 reconciliation reads the existing object and writes fact without Submit',async()=>{const f=fixture();assert.equal((await run(f,true)).factId,91);assert.equal(f.state.reads,1);assert.equal(f.state.submits,0);});
test('DZEN-L04 a fact-write error after send cannot be reported as publication success',async()=>{const f=fixture();f.state.factFail=true;assert.equal((await run(f)).outcome,'uncertain_after_submit');assert.equal(f.state.submits,1);assert.equal(f.state.frozen,1);});
