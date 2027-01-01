const assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs');
const {DzenBrowserDeliveryAdapter}=require('/opt/planner/rpd-dist/dzen-browser-adapter.js');
(async()=>{let workerRequests=0,writes=0;const server=http.createServer((req,res)=>{
 if(req.method!=='GET')writes++;
 if(req.url==='/sw.js'){workerRequests++;res.setHeader('content-type','application/javascript');res.end('self.addEventListener("activate",()=>fetch("/unwanted-write",{method:"POST"}));');}
 else{res.setHeader('content-type','text/html');res.end('<script>navigator.serviceWorker.register("/sw.js").catch(()=>{});</script>');}
});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const directory=fs.mkdtempSync('/tmp/dzen-sw-fixture-'),adapter=new DzenBrowserDeliveryAdapter(directory);
try{const context=await adapter.launchContext(),page=await context.newPage();await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForTimeout(1500);
 assert.equal(workerRequests,0,'Native read-only context must block service-worker requests that evade normal routing');assert.equal(writes,0);assert.equal(context.serviceWorkers().length,0);
 console.log(JSON.stringify({fixture:'synthetic loopback service-worker boundary',workerRequests,writes,serviceWorkers:context.serviceWorkers().length}));
}finally{await adapter.stop();await new Promise(resolve=>server.close(resolve));fs.rmSync(directory,{recursive:true,force:true});}
})().catch(error=>{console.error(error);process.exitCode=1;});
