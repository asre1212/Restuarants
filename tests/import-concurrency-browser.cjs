// Ordinary rapid/concurrent reviewed imports in a fresh local synthetic notebook.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const assert=require('node:assert/strict'),fs=require('node:fs'),http=require('node:http'),path=require('node:path');
(async()=>{
 const root=path.resolve(__dirname,'../pages-dist'),prefix='/Restuarants/';
 const server=http.createServer((req,res)=>{const name=new URL(req.url,'http://localhost').pathname;if(!name.startsWith(prefix)){res.writeHead(404).end();return;}const file=path.resolve(root,name.slice(prefix.length)||'index.html');if(!file.startsWith(root+path.sep)){res.writeHead(403).end();return;}const types={'.js':'application/javascript','.html':'text/html','.css':'text/css','.json':'application/json','.webmanifest':'application/manifest+json','.png':'image/png','.svg':'image/svg+xml'};fs.readFile(file,(error,body)=>res.writeHead(error?404:200,{'Content-Type':types[path.extname(file)]||'application/octet-stream','Cache-Control':'no-cache'}).end(error?'Not found':body));});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));let browser;
 try{
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--disable-dev-shm-usage']});const origin='http://127.0.0.1:'+server.address().port;
  for(const mode of process.argv[2]?[process.argv[2]]:['rapid','concurrent']){
   const context=await browser.newContext({viewport:{width:390,height:844}});await context.route('https://**',route=>route.abort());const errors=[],page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));
   await page.goto(origin+prefix);await page.locator('#empty').waitFor();
   await page.evaluate(async()=>{const db=await import('./db.js');await db.write([{id:'original',name:'Synthetic original',city:'NYC',cuisine:'French',rating:4,notes:'Keep original',tags:['Visited'],latitude:1,longitude:2}]);await db.setting('delivery:synthetic-prior',true);await db.setting('private-sharing-v1',{token:'synthetic-device-only'});});await page.reload();
   const packet={format:'restaurant-log-backup',version:1,restaurants:[{name:'Synthetic '+mode+' import',city:'NYC',cuisine:'French',rating:4,notes:'Synthetic reviewed note',latitude:1,longitude:2}],categoryNotes:{'["NYC","French"]':'Synthetic shared category'}};
   const prepare=async tab=>{await tab.locator('#top-tools').click();await tab.locator('#batch').click();assert.equal(await tab.locator('#import-title').textContent(),'Bring your list');await tab.locator('#import-text').fill(JSON.stringify(packet));await tab.locator('#preview').click();assert.equal(await tab.locator('#commit-import').isEnabled(),true);};
   await prepare(page);
   const click=tab=>tab.evaluate(async()=>{const button=document.getElementById('commit-import'),handler=button.onclick,pending=[];button.onclick=event=>{const task=handler(event);pending.push(task);return task;};button.click();await Promise.all(pending);});
   if(mode==='rapid')await page.evaluate(async()=>{const button=document.getElementById('commit-import'),handler=button.onclick,pending=[];button.onclick=event=>{const task=handler(event);pending.push(task);return task;};button.click();button.click();await Promise.all(pending);});
   else{const other=await context.newPage();other.on('pageerror',error=>errors.push(error.message));await other.goto(origin+prefix);await other.locator('#restaurants .card h3').waitFor({state:'attached'});await prepare(other);await Promise.all([click(page),click(other)]);}
   const state=await page.evaluate(async()=>{const db=await import('./db.js');const {exportedAt,...data}=await db.notebookBackup();return {...data,deviceOnly:await db.setting('private-sharing-v1')};});
   assert.equal(state.restaurants.filter(row=>row.name===packet.restaurants[0].name).length,1,mode+' import must commit one identity');assert.equal(state.restaurants.length,2);assert.equal(state.restaurants.find(row=>row.id==='original').notes,'Keep original');assert.equal(state.settings['delivery:synthetic-prior'],true);assert.deepEqual(state.deviceOnly,{token:'synthetic-device-only'});assert.equal(state.categoryNotes['["NYC","French"]'],'Synthetic shared category');assert.deepEqual(errors,[]);
   for(const width of [320,390,1280]){await page.setViewportSize({width,height:844});assert.equal(await page.locator('#cities').count(),0);}
   await page.locator('#top-tools').click();await page.locator('#assistant').click();assert.equal(await page.locator('#import-title').textContent(),'Add from your assistant');await page.getByRole('button',{name:'Close import',exact:true}).click();
   await page.locator('#top-tools').click();await page.locator('#restore').click();assert.equal(await page.locator('#transfer-title').textContent(),'Transfer your whole notebook');await page.getByRole('button',{name:'Close notebook transfer',exact:true}).click();
   console.log('PASS actual '+mode+' reviewed import: one identity, original notes/receipts/device state and category notes preserved.');await context.close();
  }
 }finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error);process.exitCode=1;});
