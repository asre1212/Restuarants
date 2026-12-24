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
    const searches=[], errors=[];
    const name='Synthetic Dining Room', file='Example.png';
    await context.exposeFunction('recordSearch',value=>searches.push(value));
    await context.addInitScript(({name,file,image})=>{
      const label=value=>({labels:{en:{value}}});
      const claim=value=>[{mainsnak:{snaktype:'value',datavalue:{value}}}];
      const original=window.fetch.bind(window);
      window.fetch=async (input,options)=>{
        const url=new URL(input.url||input,location.href),q=url.searchParams;
        if (url.origin===location.origin)return original(input,options);
        if (url.hostname==='upload.wikimedia.org')return new Response(Uint8Array.from(atob(image),c=>c.charCodeAt(0)),{headers:{'Content-Type':'image/png'}});
        if (!['www.wikidata.org','commons.wikimedia.org'].includes(url.hostname))throw Error('Offline test');
        let json;
        if (q.has('search')) {
          await window.recordSearch(q.get('search'));
          json={search:q.get('search')===name?[{id:'Q1',label:name}]:[]};
        } else if(q.get('ids')==='Q1')json={entities:{Q1:{...label(name),claims:{
          P31:claim({id:'Q11707'}),P131:claim({id:'Q60'}),P17:claim({id:'Q30'}),P18:claim(file),
          P625:claim({latitude:40,longitude:-73})}}}};
        else if(q.has('sites'))json={entities:{'-1':{missing:''}}};
        else if(q.has('ids'))json={entities:{Q60:label('New York City'),Q30:label('United States')}};
        else json={query:{pages:{1:{title:'File:'+file,imagerepository:'local',imageinfo:[{mime:'image/png',
          thumbwidth:192,thumbheight:192,thumburl:'https://upload.wikimedia.org/wikipedia/commons/thumb/a/b/Example.png',
          descriptionurl:'https://commons.wikimedia.org/wiki/File:Example.png',
          extmetadata:{Artist:{value:'Demo artist'},LicenseShortName:{value:'CC BY 4.0'},
            LicenseUrl:{value:'https://creativecommons.org/licenses/by/4.0/'}}}]}}}};
        return Response.json(json);
      };
    },{name,file,image:fs.readFileSync(path.join(root,'icons/restaurant-192.png')).toString('base64')});
    const url='http://127.0.0.1:'+server.address().port+prefix;
    let page=await context.newPage();
    context.on('weberror',e=>errors.push(e.error().message));
    page.setDefaultTimeout(10000);
    await page.goto(url);
    await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
    await page.evaluate(async name=>{
      const db=await import('./db.js'),{clean}=await import('./core.js');
      await db.write([name,'Missing Place',...Array.from({length:35},(_,i)=>'ZZ Venue '+i)].map((n,i)=>({
        id:'test-'+i,...clean({name:n,city:'NYC',cuisine:'Pizza',rating:i?null:4.25,
          notes:'private notes',latitude:40,longitude:-73})})));
    },name);
    // Emulate a cached seven-day miss from the original photo release.
    await page.evaluate(async name=>{
      const {identity}=await import('./venue-source.js'),{cache}=await import('./venue-photos.js');
      await cache('save',{key:identity({name,city:'NYC'}).key,created:Date.now(),expires:Date.now()+604800000,photo:null});
    },name);
    await page.reload();
    await page.fill('#search',name);
    await page.waitForSelector('.tile .venue-image');
    await page.waitForFunction(()=>document.querySelector('#photo-progress').textContent.includes('2 of 37 checked'));
    assert.equal(await page.locator('.tile').count(),1);
    assert.ok(searches.some(value=>value!==name));
    assert.match(await page.textContent('#photo-progress'),/1 found · 1 without a verified photo/);
    await page.fill('#search','');
    await page.locator('.tile button').last().scrollIntoViewIfNeeded();
    await page.waitForFunction(()=>!document.querySelector('.tile .venue-image'));
    await page.locator('.tile button').first().scrollIntoViewIfNeeded();
    await page.waitForSelector('.tile .venue-image');
    assert.match(await page.textContent('.tile .venue-credit'),/Demo artist/);
    assert.equal(await page.locator('.tile .venue-credit a').last().getAttribute('href'),'https://creativecommons.org/licenses/by/4.0/');
    for (const width of [320,390,840,1100]) {
      await page.setViewportSize({width,height:820});
      await page.locator('.tile button').first().click();
      await page.waitForSelector('.venue-frame img');
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      if(width<760)await page.keyboard.press('Escape');
    }
    assert.ok(searches.includes(name));
    assert.ok(!searches.includes('ZZ Venue 34'));
    await page.close();
    await context.setOffline(true);
    page=await context.newPage();
    page.setDefaultTimeout(8000);
    await page.goto(url);
    await page.waitForSelector('.tile .venue-image');
    await page.click('#dock-tools');
    assert.match(await page.textContent('#photo-progress'),/Offline/);
    await page.uncheck('#venue-photos');
    assert.match(await page.textContent('#photo-progress'),/checks off/);
    assert.equal(await page.locator('.venue-image').count(),0);
    await page.reload();
    await page.waitForSelector('.tile .sketch');
    assert.ok(!await page.isChecked('#venue-photos'));
    await page.click('#dock-tools');
    await page.check('#venue-photos');
    await page.keyboard.press('Escape');
    await page.locator('.tile button').first().scrollIntoViewIfNeeded();
    await page.waitForSelector('.tile .venue-image',{state:'attached'});
    await page.click('#dock-tools');
    await page.click('#clear-photos');
    await page.waitForFunction(()=>document.querySelector('#photo-status').textContent.includes('cleared'));
    assert.equal(await page.evaluate(async()=> (await (await import('./db.js')).all()).length),37);
    await page.check('#venue-photos');
    await page.keyboard.press('Escape');
    await page.reload();
    await page.waitForSelector('.tile .sketch');
    assert.equal(await page.locator('.venue-image').count(),0);
    await context.setOffline(false);
    await page.waitForSelector('.tile .venue-image');
    const backup=()=>page.evaluate(async()=>{
      const data=await (await import('./db.js')).notebookBackup();
      return {restaurants:data.restaurants,settings:data.settings,categoryNotes:data.categoryNotes};
    });
    const original=await backup();
    await page.locator('.tile button').first().click();
    await page.click('.personal-photo summary');
    const picker=page.locator('.personal-photo input');
    await picker.setInputFiles(path.join(root,'icons/restaurant-512.png'));
    await page.getByText('Photo saved on this device.').waitFor();
    await page.waitForSelector('.venue-frame img');
    assert.equal(await page.locator('.place-content .venue-credit').count(),0);
    const compressed=await page.evaluate(async()=>{
      const img=document.querySelector('.venue-frame img');
      return [img.naturalWidth,img.naturalHeight];
    });
    assert.deepEqual(compressed,[512,320]);
    await picker.setInputFiles(path.join(root,'icons/restaurant-192.png'));
    await page.waitForFunction(()=>document.querySelector('.venue-frame img')?.naturalWidth===192);
    assert.deepEqual(await backup(),original);
    const packet=await page.evaluate(async()=>JSON.stringify(await (await import('./db.js')).notebookBackup()));
    const fresh=await browser.newContext({viewport:{width:320,height:680}});
    try {
      await fresh.route('https://**',route=>route.abort());
      const restored=await fresh.newPage();
      await restored.goto(url);
      await restored.waitForSelector('#empty');
      await restored.evaluate(async text=>{
        localStorage.setItem('restaurants.photos.v1','off');
        const {restoreNotebook}=await import('./db.js'),{parseNotebookBackup}=await import('./backup.js');
        await restoreNotebook(parseNotebookBackup(text));
      },packet);
      await restored.reload();
      await restored.waitForSelector('.tile .sketch');
      assert.equal(await restored.locator('.tile').count(),37);
      await restored.locator('.tile button').first().click();
      assert.equal(await restored.textContent('.personal-photo summary'),'Add photo');
      assert.equal(await restored.locator('.venue-image').count(),0);
    } finally { await fresh.close(); }
    await page.keyboard.press('Escape');
    await page.click('#dock-tools');
    await page.click('#clear-photos');
    await page.waitForFunction(()=>document.querySelector('#photo-status').textContent.includes('cleared'));
    await context.setOffline(true);
    await page.reload();
    await page.waitForSelector('.tile .venue-image');
    assert.equal(await page.locator('.tile .venue-credit').count(),0);
    await page.locator('.tile button').first().click();
    await page.click('.personal-photo summary');
    await page.getByText('Remove photo',{exact:true}).click();
    await page.getByText('Personal photo removed.').waitFor();
    assert.equal(await page.locator('.venue-image').count(),0);
    assert.deepEqual(await backup(),original);
    assert.deepEqual(errors,[]);
    console.log('PASS backfill, previous misses, scrolling, attribution, responsiveness, offline, toggle, clear, reconnect, personal photo lifecycle and fresh-device restore');
  } finally { await browser?.close();server.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
