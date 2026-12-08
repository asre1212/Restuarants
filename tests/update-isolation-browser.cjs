// Defensive local lifecycle regression: real app plus a synthetic sibling scope.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const assert=require('node:assert/strict'),fs=require('node:fs'),http=require('node:http'),path=require('node:path');
// Poll awaited evaluate results explicitly: this runtime's waitForFunction can
// treat a Promise-returning predicate as ready before its boolean is resolved.
async function waitForState(page,predicate,label,timeout=10000){
 const deadline=Date.now()+timeout;let state;
 do{state=await page.evaluate(predicate);if(state===true){assert.equal(state,true,label);return;}await page.waitForTimeout(25);}while(Date.now()<deadline);
 assert.equal(state,true,label);
}
(async()=>{
 const root=path.resolve(__dirname,'../pages-dist');let release='local-a',failShell=false;
 const siblingWorker=`const C='synthetic-sibling-shell';self.addEventListener('install',e=>e.waitUntil(caches.open(C).then(c=>c.addAll(['./']))));self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));self.addEventListener('fetch',e=>{if(e.request.mode==='navigate')e.respondWith(caches.match(e.request).then(x=>x||fetch(e.request)));});`;
 const server=http.createServer((req,res)=>{
  const url=new URL(req.url,'http://localhost'),types={'.js':'application/javascript','.html':'text/html','.css':'text/css','.json':'application/json','.webmanifest':'application/manifest+json','.svg':'image/svg+xml','.png':'image/png'};
  if(url.pathname==='/Sibling/sw.js'){res.writeHead(200,{'Content-Type':'application/javascript','Cache-Control':'no-store'}).end(siblingWorker);return;}
  if(url.pathname==='/Sibling/'){res.writeHead(200,{'Content-Type':'text/html'}).end('<!doctype html><title>Synthetic sibling</title><h1>Synthetic sibling offline shell</h1><script>navigator.serviceWorker.register("./sw.js")</script>');return;}
  if(!url.pathname.startsWith('/Restuarants/')){res.writeHead(404).end();return;}
  const file=path.resolve(root,url.pathname.slice('/Restuarants/'.length)||'index.html');
  if(!file.startsWith(root+path.sep)){res.writeHead(403).end();return;}
  if(failShell&&file.endsWith('/auto-backup.js')){res.writeHead(503).end('Synthetic temporary unavailable shell file');return;}
  fs.readFile(file,(error,bytes)=>{if(!error&&file.endsWith('/sw.js'))bytes=Buffer.from(bytes.toString().replace(/const CACHE = PREFIX \+ '[^']+';/,`const CACHE = PREFIX + '${release}';`));res.writeHead(error?404:200,{'Content-Type':types[path.extname(file)]||'application/octet-stream','Cache-Control':'no-store'}).end(error?'Not found':bytes);});
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));let browser;
 try{
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--disable-dev-shm-usage']});
  const context=await browser.newContext({viewport:{width:390,height:844}});await context.route('https://**',route=>route.abort());
  const page=await context.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));const origin='http://127.0.0.1:'+server.address().port;
  await page.goto(origin+'/Restuarants/');await page.locator('#empty').waitFor();await assert.rejects(waitForState(page,()=>Promise.resolve(false),'false Promise must not satisfy the wait',60),/false Promise must not satisfy the wait/);await page.evaluate(()=>navigator.serviceWorker.ready);await page.reload();
  await page.locator('#dock-add').click();await page.locator('#name').fill('Synthetic lifecycle place');await page.locator('#city').fill('NYC');await page.locator('#cuisine').fill('French');await page.locator('#notes').fill('Preserve through update');await page.locator('#save').click();await page.locator('.card h3').waitFor({state:'attached'});
  const snapshot=()=>page.evaluate(async()=>{const db=await import('./db.js');const {exportedAt,...packet}=await db.notebookBackup();return packet;});
  const saved=await snapshot();
  const sibling=await context.newPage();await sibling.goto(origin+'/Sibling/');await sibling.evaluate(()=>navigator.serviceWorker.ready);await sibling.reload();
  const siblingBefore=await sibling.evaluate(async()=>({scopes:(await navigator.serviceWorker.getRegistrations()).map(r=>r.scope).sort(),shell:await(await caches.open('synthetic-sibling-shell')).match(location.href).then(r=>r.text())}));
  await context.setOffline(true);await page.reload();await sibling.reload();assert.match(await sibling.locator('h1').textContent(),/Synthetic sibling/);assert.deepEqual(await snapshot(),saved);await context.setOffline(false);
  // Failed download of a new shell retains the previous healthy installed shell.
  release='local-unavailable';failShell=true;
  await page.evaluate(async()=>{const r=await navigator.serviceWorker.getRegistration();await r.update();const worker=r.installing;if(worker)await new Promise(resolve=>{if(['redundant','installed'].includes(worker.state))resolve();else worker.addEventListener('statechange',()=>{if(['redundant','installed'].includes(worker.state))resolve();});});});
  assert.ok((await page.evaluate(()=>caches.keys())).some(name=>name.endsWith('local-a')));
  await context.setOffline(true);await page.reload();assert.deepEqual(await snapshot(),saved);await context.setOffline(false);
  // A real second app tab with an open form must also defer activation.
  const other=await context.newPage();await other.goto(origin+'/Restuarants/');await other.locator('#dock-add').click();await other.locator('#name').fill('Unsaved synthetic draft');
  await page.locator('#dock-add').click();await page.locator('#name').fill('Another unsaved synthetic draft');
  failShell=false;release='local-b';
  await page.evaluate(async()=>{const r=await navigator.serviceWorker.getRegistration();await r.update();});
  await waitForState(page,async()=>!!(await navigator.serviceWorker.getRegistration())?.waiting,'updated worker must be waiting');
  const activate=()=>page.evaluate(async()=>{const r=await navigator.serviceWorker.getRegistration();r.waiting?.postMessage({type:'ACTIVATE_WHEN_READY'});});
  await activate();await page.waitForTimeout(150);assert.ok((await page.evaluate(()=>caches.keys())).some(name=>name.endsWith('local-a')));
  await page.getByRole('button',{name:'Close restaurant editor',exact:true}).click();await activate();await page.waitForTimeout(150);assert.ok((await page.evaluate(()=>caches.keys())).some(name=>name.endsWith('local-a')),'second tab open form must defer activation');
  const reloaded=page.waitForEvent('domcontentloaded');
  await other.getByRole('button',{name:'Close restaurant editor',exact:true}).click();await activate();await reloaded;await page.locator('.card h3').waitFor({state:'attached'});
  await waitForState(page,async()=>!(await caches.keys()).some(name=>name.endsWith('local-a')),'old app cache must be removed after activation');
  assert.equal((await page.evaluate(()=>caches.keys())).some(name=>name.endsWith('local-a')),false);
  assert.ok((await page.evaluate(()=>caches.keys())).some(name=>name.endsWith('local-b')));assert.deepEqual(await snapshot(),saved);
  const siblingAfter=await sibling.evaluate(async()=>({scopes:(await navigator.serviceWorker.getRegistrations()).map(r=>r.scope).sort(),shell:await(await caches.open('synthetic-sibling-shell')).match(location.href).then(r=>r.text())}));
  assert.deepEqual(siblingAfter,siblingBefore);
  await context.setOffline(true);await page.reload();await sibling.reload();assert.deepEqual(await snapshot(),saved);assert.match(await sibling.locator('h1').textContent(),/Synthetic sibling/);assert.deepEqual(errors,[]);
  console.log('PASS local Chromium lifecycle: failed shell update retains healthy offline app; two app-tab forms defer activation; successful update preserves synthetic notebook; sibling cache/registration and both offline shells survive.');await context.close();
 }finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error);process.exitCode=1;});
