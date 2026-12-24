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
    const page=await context.newPage(), errors=[];
    page.on('pageerror',err=>errors.push(err.message));
    page.setDefaultTimeout(12000);
    const url='http://127.0.0.1:'+server.address().port+prefix;
    await page.goto(url);
    await page.waitForSelector('#empty');
    await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
    await context.setOffline(true);
    const pack=await page.evaluate(async()=>{
      localStorage.setItem('restaurants.photos.v1','off');
      const db=await import('./db.js'),{clean}=await import('./core.js');
      const rows=['A','B','C','D','E'].map((id,i)=>({id,
        ...clean({name:'Test '+id,city:'NYC',cuisine:'Pizza',address:'Street '+i,
          latitude:40,longitude:-73,notes:'Keep this note',rating:4.5})}));
      rows[4].deletedAt='2025-12-10T00:00:00Z';
      await db.write(rows);
      const canvas=document.createElement('canvas');
      canvas.width=280;
      canvas.height=400;
      const ctx=canvas.getContext('2d');
      ctx.fillStyle='#673019';
      ctx.fillRect(0,0,280,400);
      // Remove the canvas encoder's optional ICC profile from this fixture.
      let raw=atob(canvas.toDataURL('image/jpeg').split(',')[1]);
      const marker=raw.indexOf('\xff\xe2');
      if(marker!==-1) {
        const size=raw.charCodeAt(marker+2)*256+raw.charCodeAt(marker+3);
        raw=raw.slice(0,marker)+raw.slice(marker+2+size);
      }
      const jpeg=btoa(raw);
      const targets=[];
      for(const row of rows) {
        const fields=[row.id,row.name,row.city,row.country||'',row.id==='D'?'Wrong address':row.address];
        const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(fields)));
        targets.push(Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join(''));
      }
      return {format:'restaurant-photos',version:1,photos:[{targets,jpeg}]};
    });
    await page.reload();
    await page.waitForSelector('.tile');
    const snapshot=()=>page.evaluate(async()=>{
      const {restaurants,categoryNotes,settings}=await (await import('./db.js')).notebookBackup();
      return {restaurants,categoryNotes,settings};
    });
    const before=await snapshot();
    const open=()=>page.click('#dock-tools');
    const submit=async(data,pattern)=>{
      const [chooser]=await Promise.all([page.waitForEvent('filechooser'),page.click('#import-photos')]);
      await chooser.setFiles({name:'demo.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))});
      await page.waitForFunction(pattern=>document.getElementById('import-photo-status').textContent.includes(pattern),pattern);
    };
    await open();
    await submit({...pack,photos:[...pack.photos,{jpeg:'invalid',targets:['a'.repeat(64)]}]},'No changes made');
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('.tile .venue-image').count(),0);
    await open();
    await submit({...pack,photos:[{...pack.photos[0],targets:[pack.photos[0].targets[0]]}]},'1 entry updated');
    await page.keyboard.press('Escape');
    await page.locator('.tile .venue-image').first().waitFor();
    await open();
    await submit(pack,'2 entries updated · 1 existing photo kept · 2 unmatched or changed');
    await submit(pack,'0 entries updated · 3 existing photos kept · 2 unmatched or changed');
    const extra=Array.from({length:599},(_,i)=>({
      jpeg:pack.photos[0].jpeg,targets:[i.toString(16).padStart(64,'0')]
    }));
    await submit({...pack,photos:[...pack.photos,...extra]},'0 entries updated · 3 existing photos kept · 601 unmatched or changed');
    await submit({...pack,photos:[...pack.photos,...extra,pack.photos[0]]},'No changes made');
    await page.keyboard.press('Escape');
    await page.reload();
    await page.waitForFunction(()=>document.querySelectorAll('.tile .venue-image').length===3);
    assert.ok(await page.evaluate(()=>[...document.querySelectorAll('.tile img')].every(i=>i.naturalHeight===400)));
    for(const width of [320,390,840,1100]){
      await page.setViewportSize({width,height:860});
      await page.click(width>=760?'#top-tools':'#dock-tools');
      assert.ok(await page.locator('#import-photos').isVisible());
      assert.ok(await page.evaluate(()=>document.querySelector('#tools-dialog').scrollWidth<=document.querySelector('#tools-dialog').clientWidth+1));
      await page.keyboard.press('Escape');
    }
    assert.deepEqual(await snapshot(),before);
    assert.deepEqual(errors,[]);
    console.log('PASS private photo packs, offline import, duplicate protection, changed and trashed records, malformed file, dimensions, notebook isolation and layout');
  } finally { await browser?.close();server.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
