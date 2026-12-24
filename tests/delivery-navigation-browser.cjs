// Ordinary local synthetic inbox deliveries through the built app's real controls.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const assert=require('node:assert/strict'),fs=require('node:fs'),http=require('node:http'),path=require('node:path');
(async()=>{
 const root=path.resolve(__dirname,'../pages-dist'),prefix='/Restuarants/';let packets=[],acks=[];
 const server=http.createServer((req,res)=>{
  const pathname=new URL(req.url,'http://localhost').pathname;
  if(pathname===prefix+'api/github/pull'){res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({packets,nextCursor:null}));return;}
  if(pathname===prefix+'api/github/ack'){let body='';req.on('data',chunk=>body+=chunk);req.on('end',()=>{acks.push(JSON.parse(body));res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({acknowledged:true}));});return;}
  if(!pathname.startsWith(prefix)){res.writeHead(404).end();return;}
  const file=path.resolve(root,pathname.slice(prefix.length)||'index.html');if(!file.startsWith(root+path.sep)){res.writeHead(403).end();return;}
  const types={'.js':'application/javascript','.html':'text/html','.css':'text/css','.json':'application/json','.webmanifest':'application/manifest+json','.svg':'image/svg+xml','.png':'image/png'};
  fs.readFile(file,(error,bytes)=>res.writeHead(error?404:200,{'Content-Type':types[path.extname(file)]||'application/octet-stream','Cache-Control':'no-cache'}).end(error?'Not found':bytes));
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));let browser;
 try{
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--disable-dev-shm-usage']});
  const origin='http://127.0.0.1:'+server.address().port;
  const scenarios=[{label:'US',start:'tab-international',selected:'tab-all',rows:[['Synthetic NYC delivery','NYC','French']]},{label:'international',start:'tab-all',selected:'tab-international',rows:[['Synthetic Paris delivery','Paris','French']]},{label:'mixed',start:'tab-international',selected:'tab-international',rows:[['Synthetic US mixed','NYC','French'],['Synthetic international mixed','Paris','French']]}];
  for(const scenario of scenarios){
   const context=await browser.newContext({viewport:{width:390,height:844}});await context.route('https://**',route=>route.abort());
   const page=await context.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));
   await page.goto(origin+prefix);await page.locator('#empty').waitFor();
   // Seed existing records/settings locally, without any remote journal access.
   await page.evaluate(async()=>{const db=await import('./db.js');await db.write([{id:'existing-us',name:'Synthetic saved US',city:'NYC',cuisine:'Bakery',rating:4,notes:'Keep original notes',tags:[]},{id:'existing-intl',name:'Synthetic saved international',city:'Paris',cuisine:'Bakery',rating:4,notes:'Keep international notes',tags:[]}]);await db.setting('delivery:github:older-synthetic',true);});
   await page.reload();await page.locator('#'+scenario.start).click();
   await page.locator('#filter-dropdown summary').click();
   await page.locator('#map-cuisine').selectOption('Bakery');await page.locator('#visit-filter').selectOption('visited');
   if(scenario.start==='tab-international')await page.locator('#country-filter').selectOption('France');
   await page.locator('#city-filter').selectOption(scenario.start==='tab-international'?'Paris':'NYC');
   await page.locator('#filter-dropdown summary').click();await page.locator('#search').fill('saved');
   if(scenario.label==='mixed')await page.locator('#view-map').click();
   const deliveryId='synthetic-'+scenario.label;
   packets=[{id:deliveryId,receipt:'synthetic-receipt-'+scenario.label,receiptToken:'synthetic-receipt-token',packet:{format:'restaurant-log-import',version:1,restaurants:scenario.rows.map(([name,city,cuisine])=>({name,city,cuisine,rating:null,notes:'Synthetic delivery note',latitude:1,longitude:2}))}}];acks=[];
   const pull=async()=>{await page.locator('#top-tools').click();await page.locator('#github-pull').click();await page.waitForFunction(()=>!document.getElementById('github-pull').disabled);};
   await pull();
   assert.equal(await page.locator('.collection-tabs [aria-selected=true]').count(),1,'exactly one valid collection tab must remain selected');
   assert.equal(await page.locator('#'+scenario.selected).getAttribute('aria-selected'),'true');
   assert.equal(await page.locator('#city-filter').inputValue(),'');assert.equal(await page.locator('#country-filter').inputValue(),'');assert.equal(await page.locator('#map-cuisine').inputValue(),'');assert.equal(await page.locator('#visit-filter').inputValue(),'all');assert.equal(await page.locator('#search').inputValue(),'');
   assert.equal(await page.locator('#view-list').getAttribute('aria-pressed'),'true');
   const state=()=>page.evaluate(async()=>{const db=await import('./db.js');const {exportedAt,...packet}=await db.notebookBackup();return packet;});
   const saved=await state();assert.equal(saved.restaurants.length,scenario.rows.length+2);assert.equal(saved.settings['delivery:github:'+deliveryId],true);assert.equal(saved.settings['delivery:github:older-synthetic'],true);
   assert.equal(saved.restaurants.find(row=>row.id==='existing-us').notes,'Keep original notes');assert.equal(acks.length,1);
   await page.locator('#layout').click();
   // Existing category disclosure is intentional; open it before checking visibility.
   for(const [name,city] of scenario.rows){
    await page.locator(city==='NYC'?'#tab-all':'#tab-international').click();
    await page.locator('#restaurants > details > summary').filter({hasText:'French'}).click();
    await page.locator('#restaurants .card h3').filter({hasText:name}).waitFor({state:'visible'});
   }
   // A retry and empty pull must keep the selected collection and current filters.
   await page.locator('#filter-dropdown summary').click();
   await page.locator('#map-cuisine').selectOption('French');const selected=await page.locator('.collection-tabs [aria-selected=true]').getAttribute('id');
   await pull();assert.deepEqual(await state(),saved,'receipt retry must not duplicate or replace notebook entries');assert.equal(acks.length,2);assert.equal(await page.locator('.collection-tabs [aria-selected=true]').getAttribute('id'),selected);assert.equal(await page.locator('#map-cuisine').inputValue(),'French');
   packets=[];await pull();assert.deepEqual(await state(),saved);assert.equal(await page.locator('.collection-tabs [aria-selected=true]').getAttribute('id'),selected);assert.equal(await page.locator('#map-cuisine').inputValue(),'French');
   await page.evaluate(()=>navigator.serviceWorker.ready);await page.reload();await context.setOffline(true);await page.reload();assert.deepEqual(await state(),saved,'delivery rows and receipts must survive offline reload');
   if(scenario.label==='US'){
    // An ordinary local storage abort must retain the draft and permit retry.
    await page.locator('#dock-add').click();await page.locator('#name').fill('Synthetic save retry');await page.locator('#city').fill('NYC');await page.locator('#cuisine').fill('French');await page.locator('#notes').fill('Retain this synthetic draft');
    await page.evaluate(()=>{const original=IDBObjectStore.prototype.put;IDBObjectStore.prototype.put=function(...args){if(this.name==='restaurants'){IDBObjectStore.prototype.put=original;const request=original.apply(this,args);this.transaction.abort();return request;}return original.apply(this,args);};});
    await page.locator('#save').click();await page.locator('#edit-error').filter({hasText:/Could not save/}).waitFor();
    assert.deepEqual(await state(),saved);assert.equal(await page.locator('#editor').isVisible(),true);assert.equal(await page.locator('#save').isEnabled(),true);assert.equal(await page.locator('#notes').inputValue(),'Retain this synthetic draft');
    await page.locator('#save').click();await page.locator('#editor').waitFor({state:'hidden'});const retried=await state();assert.equal(retried.restaurants.length,saved.restaurants.length+1);assert.equal(retried.restaurants.filter(row=>row.name==='Synthetic save retry').length,1);
    await page.reload();assert.deepEqual(await state(),retried);console.log('PASS local offline save failure: transaction abort retains records and editor draft; retry saves once and persists.');
   }
   assert.deepEqual(errors,[]);console.log('PASS local delivery navigation: '+scenario.label+' packet, selected tab and reachable items, cleared stale filters, receipt retry, empty pull and offline persistence.');await context.close();
  }
 }finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error);process.exitCode=1;});
