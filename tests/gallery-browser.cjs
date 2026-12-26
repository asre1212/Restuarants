// Run after build:pages using a clean browser context and invented local records.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert=require('node:assert/strict'), http=require('node:http'), fs=require('node:fs'), path=require('node:path');
const root=path.resolve(__dirname,'../pages-dist'), prefix='/Restuarants/';
const types={'.js':'text/javascript','.html':'text/html','.css':'text/css','.svg':'image/svg+xml',
  '.woff2':'font/woff2','.png':'image/png','.json':'application/json','.webmanifest':'application/manifest+json'};
const server=http.createServer((req,res)=>{
  const url=new URL(req.url,'http://localhost').pathname;
  const file=path.resolve(root,url.slice(prefix.length)||'index.html');
  if(!url.startsWith(prefix)||!file.startsWith(root+path.sep))return res.writeHead(404).end();
  fs.readFile(file,(e,data)=>res.writeHead(e?404:200,{'Content-Type':types[path.extname(file)]||'text/plain'}).end(data));
});
(async()=>{
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  let browser;
  try {
    browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']});
    const context=await browser.newContext({viewport:{width:390,height:844},deviceScaleFactor:2});
    await context.route('https://**',r=>r.abort());
    let page=await context.newPage();
    const errors=[];
    const observe=()=>{page.setDefaultTimeout(8000);page.on('pageerror',e=>errors.push(e.message));};
    observe();
    const url='http://127.0.0.1:'+server.address().port+prefix;
    await page.goto(url);
    await page.waitForSelector('#empty');
    assert.equal(await page.getAttribute('html','data-theme'),'ink');
    await page.evaluate(async()=>{
      const db=await import('./db.js'),{clean}=await import('./core.js');
      const rows=[
        ['Sora Lantern','Japanese','Cleveland',5],['Maison Verre','French','NYC',4.75],
        ['Ember Slice','Pizza','NYC',4.5],['Olive Yard','Mediterranean','Boston',4.25],
        ['Moon Table','Korean / Pocha','NYC',null],['Blue Pier','Seafood','NYC',null],
        ['Golden Gate','Chinese','NYC',0],['Birch','Japanese','Tokyo',4]
      ];
      await db.write(rows.map(([name,cuisine,city,rating],i)=>({
        ...clean({name,cuisine,city,rating,latitude:40,longitude:-74,michelinStars:i===1?1:0,
          notes:i?'Saved note':'Miso cod — 5/5\nShiitake — 5/5\nGinger rice — 4.75/5\nYuzu sorbet — 5/5'}),
        id:'gallery-'+i
      })));
      await navigator.serviceWorker.ready;
    });
    await page.reload();
    const snapshot=()=>page.evaluate(async()=> (await import('./db.js')).all());
    const before=await snapshot();
    const layout=async(width,height,label)=>{
      await page.setViewportSize({width,height});
      await page.waitForSelector('.tile');
      await page.waitForFunction(()=>document.body.classList.contains('split')===(innerWidth>=760));
      await page.evaluate(()=>document.fonts.ready);
      await page.waitForFunction(()=>document.querySelector('.tile use').getBBox().width>0);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'overflow '+width);
      assert.equal(await page.isVisible('#reading-pane'),width>=760);
      if(label&&process.env.CAPTURES)await page.screenshot({path:path.join(process.env.CAPTURES,label+'.png')});
    };
    async function showTop(){
      await page.click('#filter-dropdown summary');
      await page.selectOption('#sort',{label:'Top Rated'});
      await page.waitForSelector('.rankings a');
      assert.equal(await page.isVisible('#sort'),false);
    }
    for(const theme of ['ink','parchment']) {
      await page.click('#dock-tools');
      await page.check('input[value="'+theme+'"]');
      await page.keyboard.press('Escape');
      await page.reload();
      assert.equal(await page.getAttribute('html','data-theme'),theme);
      for(const [w,h] of [[320,640],[390,844],[540,720],[768,1024],[840,900],[1114,720],[1366,900]])
        await layout(w,h,theme+w);
      await showTop();
      for(const width of [1114,320,390]){
        await page.setViewportSize({width,height:760});
        assert.deepEqual(await page.locator('.rankings h2').allTextContents(),['NYC · Top 5','Cleveland · Top 2']);
        assert.equal(await page.locator('.rankings a').count(),4);
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
        const link=page.locator('.rankings a').filter({hasText:'Ember Slice'});
        await link.press('Enter');
        assert.equal(await page.textContent('#place-name'),'Ember Slice');
        if(width<760)await page.click('#place-dialog .place-header button:first-child');
        else await page.keyboard.press('Escape');
        assert.ok(await link.evaluate(el=>el===document.activeElement));
      }
      await page.click('#clear-filters');
      await layout(1114,720);
      await page.locator('.tile button').nth(1).click();
      assert.equal(await page.textContent('#place-name'),'Maison Verre');
      await page.keyboard.press('Escape');
      assert.equal(await page.evaluate(()=>document.activeElement.matches('.tile button')),true);
    }
    await page.evaluate(async()=>{
      const db=await import('./db.js');
      const row=(await db.all()).find(r=>r.rating===0);
      await db.write([{...row,name:'Long '+'name'.repeat(60)}]);
    });
    await page.reload();
    await layout(320,640);
    await page.evaluate(async saved=>(await import('./db.js')).write(saved),before);
    await page.reload();
    await layout(390,844);
    await page.locator('.tile button').first().press('Enter');
    await page.waitForSelector('#place-dialog[open]');
    assert.equal(await page.locator('#place-dialog .tasting-row').count(),4);
    await page.click('#place-dialog button:has-text("Add dish")');
    assert.equal(await page.evaluate(()=>document.activeElement.id),'notes');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await page.waitForSelector('#place-dialog',{state:'hidden'});
    await page.fill('#search','no such restaurant');
    await page.waitForSelector('.no-results');
    await page.click('#clear-filters');
    await page.click('#tab-michelin');
    assert.equal(await page.locator('.tile').count(),1);
    await page.click('#tab-all');
    await page.click('#layout');
    await page.waitForSelector('.category');
    await page.click('#layout');
    await page.locator('.tile button').first().click();
    await page.click('#place-dialog button:has-text("Map")');
    await page.waitForSelector('.leaflet-popup');
    assert.match(await page.textContent('.leaflet-popup'),/Sora Lantern/);
    await page.click('#view-list');
    await page.close();
    await context.setOffline(true);
    page=await context.newPage();observe();
    await page.goto(url);
    await layout(840,900);
    assert.equal(await page.getAttribute('html','data-theme'),'parchment');
    assert.ok(await page.evaluate(()=>document.fonts.check('500 16px "Bodoni Moda"')));
    assert.deepEqual(await snapshot(),before);
    await page.setViewportSize({width:320,height:640});
    await page.locator('.tile button').first().click();
    await page.click('#place-dialog button:has-text("Add note")');
    const initial=await page.inputValue('#notes');
    await page.fill('#notes',initial+'\nSaved offline');
    await page.click('#save');
    await page.waitForSelector('#editor',{state:'hidden'});
    assert.match(await page.textContent('#place-dialog'),/Saved offline/);
    await page.keyboard.press('Escape');
    await page.reload();
    assert.equal((await snapshot()).find(r=>r.id==='gallery-0').notes,initial+'\nSaved offline');
    await page.evaluate(()=>document.documentElement.style.fontSize='30px');
    await layout(320,640);
    assert.equal(await page.evaluate(()=>getComputedStyle(document.documentElement).fontSize),'30px');
    await page.evaluate(()=>document.documentElement.style.fontSize='');
    await showTop();
    const pizza=page.locator('.rankings h3:text-is("Pizza") + ol a span');
    await page.click('#dock-add');
    await page.fill('#name','Test Slice');
    await page.fill('#city','NYC');
    await page.fill('#cuisine','Pizza');
    await page.fill('#rating','5');
    await page.click('#save');
    await page.waitForSelector('#editor',{state:'hidden'});
    assert.deepEqual(await pizza.allTextContents(),['Test Slice','Ember Slice']);
    await pizza.first().click();
    await page.click('#place-dialog button:text-is("Edit")');
    await page.fill('#rating','3');
    await page.click('#save');
    await page.waitForSelector('#editor',{state:'hidden'});
    assert.deepEqual(await pizza.allTextContents(),['Ember Slice','Test Slice']);
    await page.click('#place-dialog button:text-is("Move to Trash")');
    await page.click('#delete-confirm');
    await page.waitForSelector('#place-dialog',{state:'hidden'});
    assert.deepEqual(await pizza.allTextContents(),['Ember Slice']);
    await page.click('#dock-tools');
    await page.click('#batch');
    await page.fill('#import-text','name,city,cuisine,rating\nImported Slice,NYC,Pizza,4.75');
    await page.click('#preview');
    await page.click('#commit-import');
    await page.waitForSelector('#importer',{state:'hidden'});
    assert.deepEqual(await pizza.allTextContents(),['Imported Slice','Ember Slice']);
    assert.deepEqual(errors,[]);
    console.log('PASS gallery palettes, responsive layouts, keyboard, details, filters, offline cold tab and record integrity');
  } finally {await browser?.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
