// Run after build:pages using a clean browser context and invented local records.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert=require('node:assert/strict'), http=require('node:http'), fs=require('node:fs'), path=require('node:path');
const root=path.resolve(process.env.PAGES_DIR||'pages-dist'), prefix='/Restuarants/';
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
    const observe=()=>{page.setDefaultTimeout(30000);page.on('pageerror',e=>errors.push(e.message));};
    observe();
    const url='http://127.0.0.1:'+server.address().port+prefix;
    await page.goto(url);
    await page.waitForSelector('#empty');
    await page.evaluate(async()=>{
      const {write}=await import('./db.js'),{clean}=await import('./core.js');
      const rows=Array.from({length:1300},(_,i)=>{
        const city=['NYC','Cleveland','Chicago'][i%3],cuisine=['Pizza','Thai','French','Korean / Pocha','Sushi'][i%5];
        const name=(i%19===0?'Lantern':'Table')+' '+i;
        return {...clean({city,name,cuisine,address:i+' Lake Road',rating:i%11===0?null:5-(i%9)/4,
          notes:'Roasted carrots and lemon sauce — 4/5. '+(i===19?'Quince cake':'House special'),
          tags:[i===12?'Patio':'Dinner'],latitude:40,longitude:-74}),id:'s'+i};
      });
      await write(rows);
    });
    await page.reload();
    await page.waitForSelector('.tile');
    const timings=await page.evaluate(async()=>{
      const input=document.querySelector('#search');
      const frame=()=>new Promise(resolve=>requestAnimationFrame(()=>resolve()));
      const send=value=>{input.value=value;input.dispatchEvent(new Event('input',{bubbles:true}));};
      const samples=[];
      for(let i=0;i<5;i++){
        await frame();
        const start=performance.now();
        for(const value of ['l','la','lan','lant','lante','lanter','lantern'])send(value);
        const handlers=performance.now()-start;
        await frame();await frame();
        const end=performance.now();
        const matches=document.querySelector('#count').textContent;
        send('');
        const clear=performance.now()-end;
        await frame();await frame();
        samples.push([handlers,end-start,clear,performance.now()-end,matches,document.querySelector('#count').textContent]);
      }
      return samples;
    });
    console.log('Burst handler / two frames / clear handler / two frames (ms), match counts',timings);
    for(const sample of timings)assert.deepEqual(sample.slice(-2),['69 restaurants','1300 restaurants']);
    if(process.env.BENCH_ONLY)return;
    const search=async(query,count)=>{
      await page.fill('#search',query);
      assert.equal(await page.textContent('#count'),count+' restaurant'+(count===1?'':'s'),query);
    };
    const tiles=page.locator('.tile');
    assert.ok(await tiles.count()<100);
    await page.locator('.more-places').scrollIntoViewIfNeeded();
    await page.waitForFunction(()=>document.querySelectorAll('.tile').length>36);
    const deep=tiles.nth(35).locator('button');
    await deep.click();
    const scroll=await page.evaluate(()=>scrollY);
    await page.click('#place-dialog button:text-is("Edit")');
    await page.click('#save');
    await page.waitForSelector('#editor',{state:'hidden'});
    await page.click('#place-dialog .place-header button:first-child');
    assert.ok(scroll>0&&Math.abs(await page.evaluate(()=>scrollY)-scroll)<80);
    await search('  QUINCE Cake ',1);
    assert.match(await tiles.first().textContent(),/Lantern 19/);
    await search('Patio',1);
    await search('1299 lake road',1);
    await search('Sushi',260);
    await search('United States',1300);
    await search('no match anywhere',0);
    assert.equal(await tiles.count(),0);
    await search('',1300);
    await page.locator('#search').pressSequentially('lantern');
    assert.equal(await page.textContent('#count'),'69 restaurants');
    await page.click('#filter-dropdown summary');
    await page.selectOption('#sort','worst');
    await page.selectOption('#visit-filter','visited');
    await page.click('#filter-dropdown summary');
    for(const [width,city] of [[390,'Cleveland'],[320,'NYC'],[1114,'Chicago']]){
      await page.setViewportSize({width,height:820});
      await page.selectOption('#city-filter',city);
      const host=width<760?'#place-dialog':'#reading-pane';
      const check=async()=>{
        assert.equal(await page.inputValue('#city-filter'),city);
        assert.equal(await page.inputValue('#search'),'lantern');
        assert.equal(await page.inputValue('#sort'),'worst');
        assert.equal(await page.inputValue('#visit-filter'),'visited');
        const meta=await page.locator('.tile p').allTextContents();
        assert.ok(meta.length>0&&meta.every(text=>text.endsWith(city)));
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
      };
      const back=async()=>{
        if(width<760)await page.click('#place-dialog .place-header button:first-child');
        else await page.keyboard.press('Escape');
        await check();
      };
      const open=async()=>{
        await tiles.nth(2).locator('button').click();
        const title=await page.textContent('#place-name');
        assert.match(title,/Lantern/);
        return title;
      };
      await check();
      await open();
      await back();
      const original=await open();
      await page.click(host+' button:text-is("Edit")');
      await page.fill('#name','Canceled');
      await page.keyboard.press('Escape');
      await page.waitForSelector('#editor',{state:'hidden'});
      assert.equal(await page.textContent('#place-name'),original);
      await back();
      await open();
      await page.click(host+' button:text-is("Edit")');
      await page.fill('#name',original+' updated');
      await page.fill('#notes','New test flavor '+city);
      await page.click('#save');
      await page.waitForSelector('#editor',{state:'hidden'});
      assert.equal(await page.textContent('#place-name'),original+' updated');
      await back();
      await search('New test flavor '+city,1);
      assert.match(await tiles.first().textContent(),/updated/);
      await page.fill('#search','lantern');
    }
    await page.selectOption('#city-filter','Cleveland');
    await page.click('#filter-dropdown summary');
    await page.selectOption('#map-cuisine','Pizza');
    await page.selectOption('#sort','top');
    assert.equal(await page.locator('.rankings a').count(),2);
    await search('unmatched query',0);
    assert.equal(await page.locator('.rankings a').count(),0);
    await page.click('#clear-filters');
    assert.equal(await page.textContent('#count'),'1300 restaurants');
    await page.selectOption('#city-filter','NYC');
    await search('Patio',1);
    await page.click('#reading-pane button:text-is("Move to Trash")');
    await page.click('#delete-confirm');
    await page.waitForSelector('.no-results');
    assert.equal(await tiles.count(),0);
    assert.equal(await page.inputValue('#city-filter'),'NYC');
    assert.deepEqual(errors,[]);
    console.log('PASS search fields, paging, filters, opening, canceling and saving in three cities');
  } finally {await browser?.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
