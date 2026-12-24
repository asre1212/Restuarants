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
    await page.reload();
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
    await page.uncheck('#venue-photos');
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
    assert.deepEqual(errors,[]);
    console.log('PASS lazy photo lookup, attribution, responsive views, offline, disable, clear and reconnect');
  } finally { await browser?.close();server.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
