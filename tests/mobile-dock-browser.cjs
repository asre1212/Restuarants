// Run after build:pages using a clean browser context and invented local records.
const {chromium,webkit,devices}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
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
    browser=process.env.WEBKIT?await webkit.launch():await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']});
    const context=await browser.newContext({...devices["iPhone 13"],viewport:{width:390,height:844},serviceWorkers:"block"});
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
      await write(Array.from({length:152},(_,i)=>({id:'m'+i,...clean({
        name:'Sunrise '+i,city:i%2?'NYC':'Cleveland',cuisine:'Thai',
        rating:4,latitude:40,longitude:-74
      })})));
    });
    await page.reload();
    await page.waitForSelector('.tile');
    const dock=page.locator('.app-dock');
    const search=page.locator('#search');
    const focused=()=>page.evaluate(()=>document.activeElement.id);
    const settle=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r()))));
    const pinned=async()=>{
      await settle();
      const state=await dock.evaluate(el=>({
        position:getComputedStyle(el).position,
        gap:visualViewport.height+visualViewport.offsetTop-el.getBoundingClientRect().bottom,
        width:document.documentElement.scrollWidth-innerWidth
      }));
      assert.ok(Math.abs(state.gap)<2&&state.width<=1,JSON.stringify(state));
      assert.equal(state.position,'fixed');
    };
    for(const theme of ['ink','parchment']){
      await page.tap('#dock-tools');
      await page.check('input[value="'+theme+'"]');
      await page.keyboard.press('Escape');
      await page.selectOption('#city-filter','Cleveland');
      for(const expanded of [false,true]){
        if(expanded)await page.tap('#filter-dropdown summary');
        for(const [width,height,y] of [[390,844,0],[320,670,220],[280,653,770],[540,720,950],[844,390,1150],[390,720,0]]){
          await page.setViewportSize({width,height});
          await page.evaluate(top=>scrollTo(0,top),y);
          await pinned();
          assert.equal(await page.locator('#filter-dropdown').evaluate(el=>el.open),expanded);
        }
        if(expanded)await page.tap('#filter-dropdown summary');
      }
      await page.setViewportSize({width:390,height:844});
      await search.tap();
      await search.fill('sunrise');
      await page.evaluate(()=>scrollBy(0,56));
      await settle();
      assert.equal(await focused(),'search');
      await page.evaluate(()=>scrollTo(0,0));
      await search.press('Enter');
      assert.notEqual(await focused(),'search');
      await search.tap();
      await page.tap('h1');
      assert.notEqual(await focused(),'search');
      await search.tap();
      const touch=async(type,y)=>page.evaluate(([type,clientY])=>{
        const event=new Event(type,{bubbles:true});
        Object.defineProperty(event,'touches',{value:[{clientY,clientX:180}]});
        document.querySelector('main').dispatchEvent(event);
      },[type,y]);
      await touch('touchstart',400);
      await touch('touchmove',396);
      assert.equal(await focused(),'search');
      await touch('touchmove',360);
      assert.notEqual(await focused(),'search');
      assert.equal(await search.inputValue(),'sunrise');
      assert.equal(await page.inputValue('#city-filter'),'Cleveland');
      await search.tap();
      const first=page.locator('.tile button').first();
      const title=await first.locator('span').last().textContent();
      await first.tap();
      await page.waitForSelector('#place-dialog[open]');
      assert.equal(await page.textContent('#place-name'),title);
      await page.tap('#place-dialog .place-header button:first-child');
      assert.equal(await search.inputValue(),'sunrise');
      assert.equal(await page.inputValue('#city-filter'),'Cleveland');
      await search.tap();
      await page.tap('#dock-add');
      await page.fill('#name','Unfinished draft');
      await page.tap('#city');
      await page.waitForFunction(()=>document.activeElement.id==='city');
      await page.tap('#editor-title');
      assert.notEqual(await focused(),'city');
      assert.equal(await page.inputValue('#name'),'Unfinished draft');
      await page.tap('[data-close="editor"]');
      await pinned();
    }
    // Also exercise a browser-generated swipe, including genuine page scroll.
    if(!process.env.WEBKIT){
      await search.tap();
      const cdp=await context.newCDPSession(page);
      const swipe=(type,y)=>cdp.send('Input.dispatchTouchEvent',{
        type,touchPoints:y?[{x:174,y}]:[]
      });
      await swipe('touchStart',585);
      for(const y of [565,535,485,425,370])await swipe('touchMove',y);
      await swipe('touchEnd');
      await page.waitForFunction(()=>scrollY>0&&document.activeElement.id!=='search');
      await pinned();
      await cdp.detach();
    }
    // Model an iOS keyboard that shrinks and pans only the visual viewport.
    await search.tap();
    await page.evaluate(()=>{
      Object.defineProperties(visualViewport,{height:{configurable:true,value:500},offsetTop:{configurable:true,value:12}});
      visualViewport.dispatchEvent(new Event('resize'));
    });
    await pinned();
    await page.evaluate(()=>{
      Object.defineProperty(visualViewport,'offsetTop',{configurable:true,value:42});
      visualViewport.dispatchEvent(new Event('scroll'));
    });
    await pinned();
    assert.equal(await focused(),'search');
    await page.evaluate(()=>{
      delete visualViewport.height;
      delete visualViewport.offsetTop;
      visualViewport.dispatchEvent(new Event('resize'));
    });
    await search.press('Enter');
    await pinned();
    await dock.evaluate(el=>el.style.paddingBottom='40px');
    await search.fill('Sunrise 10');
    await settle();
    await page.evaluate(()=>scrollTo(0,document.documentElement.scrollHeight));
    await pinned();
    assert.ok(await page.evaluate(()=>document.querySelector('.tile:last-child').getBoundingClientRect().bottom<=document.querySelector('.app-dock').getBoundingClientRect().top));
    assert.deepEqual(errors,[]);
    console.log('PASS',browser.version(),'dock, filters, keyboard, focus, both themes, last result');
  } finally {await browser?.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
