// Fresh local Chromium profile; only synthetic notebook data. No deployment.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const fs=require('node:fs'),http=require('node:http'),path=require('node:path');
(async()=>{
 const root=path.resolve(__dirname,'../pages-dist'),prefix='/Restuarants/';
 const server=http.createServer((req,res)=>{
  const pathname=new URL(req.url,'http://localhost').pathname;
  if(!pathname.startsWith(prefix)){res.writeHead(404).end();return;}
  const file=path.resolve(root,pathname.slice(prefix.length)||'index.html');
  if(!file.startsWith(root+path.sep)){res.writeHead(403).end();return;}
  const types={'.js':'application/javascript','.html':'text/html','.css':'text/css','.json':'application/json','.webmanifest':'application/manifest+json','.svg':'image/svg+xml','.png':'image/png'};
  fs.readFile(file,(error,data)=>{res.writeHead(error?404:200,{'Content-Type':types[path.extname(file)]||'application/octet-stream','Cache-Control':'no-cache'});res.end(error?'Not found':data);});
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 let browser;
 try{
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--disable-dev-shm-usage']});
  const context=await browser.newContext({viewport:{width:390,height:844}}),page=await context.newPage(),errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await context.route('https://**',route=>route.abort());
  await page.addInitScript(()=>{
   window.pickerCalls=0;window.showDirectoryPicker=async()=>{window.pickerCalls++;throw Error('No external folder selected in this test');};
   window.confirmCalls=0;window.acceptRestore=true;window.confirm=()=>{window.confirmCalls++;return window.acceptRestore;};
  });
  const origin='http://127.0.0.1:'+server.address().port;
  await page.goto(origin+prefix);await page.locator('#empty').waitFor({state:'visible'});
  // Establish baseline through the user's actual Add editor.
  await page.locator('#dock-add').click();
  await page.locator('#name').fill('Existing synthetic place');await page.locator('#city').fill('NYC');await page.locator('#cuisine').fill('French');await page.locator('#rating').fill('4');await page.locator('#notes').fill('Keep this synthetic note');await page.locator('#save').click();
  await page.locator('.card h3').waitFor({state:'attached'});
  const snapshot=()=>page.evaluate(async()=>{const db=await import('./db.js');const {exportedAt,...packet}=await db.notebookBackup();return packet;});
  await page.evaluate(async()=>{const db=await import('./db.js');await db.setting('delivery:synthetic-existing',true);await db.setting('private-sharing-v1',{token:'synthetic-device-only'});});
  const original=await snapshot();
  await page.evaluate(()=>navigator.serviceWorker.ready);await page.reload();
  assert.equal(await page.evaluate(()=>!!navigator.serviceWorker.controller),true);
  await context.setOffline(true);await page.reload();await page.locator('.card h3').waitFor({state:'attached'});
  assert.deepEqual(await snapshot(),original,'installed local shell must reopen offline with existing notebook');
  await page.locator('#top-tools').click();await page.locator('#auto-backup').click();
  const dialog=page.getByRole('dialog',{name:'Auto Backup'});await dialog.waitFor();
  const data={format:'restaurant-log-backup',version:1,restaurants:[{id:'recovered',name:'Recovered synthetic place',city:'NYC',cuisine:'Korean-pocha',rating:4.25,notes:'Synthetic recovery note',tags:['Visited']}],categoryNotes:{'["NYC","Korean-pocha"]':'Synthetic category note'},settings:{'delivery:synthetic-recovered':true}};
  const envelope={format:'local-auto-backup',version:1,app:'table-notes-restaurants',savedAt:'2026-12-08T22:00:00Z',seq:1,digest:createHash('sha256').update(JSON.stringify(data)).digest('hex'),data};
  const pick=async value=>dialog.locator('input[type=file]').setInputFiles({name:'synthetic-backup.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(value))});
  for(const invalid of [{...envelope,data:{...data,restaurants:[{...data.restaurants[0],notes:'Changed after hashing'}]}},...['not-a-digest',null,undefined].map(digest=>({...envelope,digest}))]){
   await pick(invalid);await dialog.getByRole('status').filter({hasText:/verification/}).waitFor();
   assert.deepEqual(await snapshot(),original);assert.equal(await page.evaluate(()=>window.confirmCalls),0);
  }
  await page.evaluate(()=>window.acceptRestore=false);await pick(envelope);await page.waitForFunction(()=>window.confirmCalls===1);assert.deepEqual(await snapshot(),original);
  await page.evaluate(()=>window.acceptRestore=true);await pick(envelope);await dialog.getByRole('status').filter({hasText:'Backup restored.'}).waitFor();
  const recovered=await snapshot();assert.equal(recovered.restaurants.length,1);assert.equal(recovered.restaurants[0].cuisine,'Korean / Pocha');assert.equal(recovered.restaurants[0].notes,'Synthetic recovery note');assert.equal(recovered.settings['delivery:synthetic-existing'],true);assert.equal(recovered.settings['delivery:synthetic-recovered'],true);
  assert.deepEqual(await page.evaluate(async()=>{const db=await import('./db.js');return db.setting('private-sharing-v1');}),{token:'synthetic-device-only'});
  assert.equal(await page.evaluate(()=>window.pickerCalls),0);
  await dialog.getByRole('button',{name:'Close',exact:true}).click();
  for(const width of [320,390]){await page.setViewportSize({width,height:844});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);}
  await page.locator('#top-tools').click();
  const downloadEvent=page.waitForEvent('download');await page.locator('#export').click();
  const download=await downloadEvent,native=JSON.parse(fs.readFileSync(await download.path(),'utf8'));
  assert.equal(native.format,'restaurant-log-backup');assert.equal(native.restaurants[0].notes,'Synthetic recovery note');
  await page.locator('#top-tools').click();await page.locator('#restore').click();
  const legacy={format:'restaurant-log-backup',version:1,restaurants:[{name:'Legacy synthetic place',city:'NYC',cuisine:'French',rating:null,notes:'Legacy native manual backup'}]};
  await page.locator('#transfer-file').setInputFiles({name:'synthetic-legacy.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(legacy))});
  await page.locator('#transfer-save').click();await page.locator('#transfer-status').filter({hasText:/Transfer complete/}).waitFor();
  assert.equal((await snapshot()).restaurants.length,2);
  await page.reload();await page.locator('.card h3').first().waitFor({state:'attached'});assert.equal((await snapshot()).restaurants.length,2);
  assert.deepEqual(errors,[]);
  console.log('PASS Chromium mobile 320/390px: actual Add editor, service-worker offline reload, Auto Backup file-picker reject/no writes, cancel, exact raw payload valid restore without folder, receipts/device-state preservation, native download and legacy manual merge, offline persistence; zero page errors.');
  await context.close();
 }finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error);process.exitCode=1;});
