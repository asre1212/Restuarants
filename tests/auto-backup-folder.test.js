// Local synthetic File System Access contract fixtures. No real folder or network.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash,webcrypto} from 'node:crypto';
import {JSDOM} from 'jsdom';
const source=readFileSync(new URL('../auto-backup.js',import.meta.url),'utf8');
const id='table-notes-restaurants',token='synthetic-folder-token';
const hash=data=>createHash('sha256').update(JSON.stringify(data)).digest('hex');
const envelope=(data,seq)=>({format:'local-auto-backup',version:1,app:id,folderToken:token,savedAt:'2026-12-08T22:00:00Z',seq,digest:hash(data),data});
const filename=slot=>`${id}-auto-backup-${token}-${slot}.json`;
function folder(){
 const files=new Map(),writes=[],events=[];
 const directory={name:'Synthetic external folder',permission:'granted',fail:null,
  queryPermission:async()=>directory.permission,requestPermission:async()=>directory.permission,
  isSameEntry:async other=>directory===other,
  async getFileHandle(name,{create=false}={}){
   if(!files.has(name)){if(!create)throw Object.assign(Error('Missing synthetic file'),{name:'NotFoundError'});files.set(name,'');}
   return {async getFile(){const text=files.get(name);return {size:Buffer.byteLength(text),text:async()=>text};},async createWritable(options){
    assert.equal(options.mode,'exclusive');events.push('open:'+name);let pending;
    return {async write(body){if(directory.fail==='write')throw Error('Synthetic interrupted write');pending=body;},async close(){if(directory.fail==='close')throw Error('Synthetic interrupted close');files.set(name,pending);writes.push(name);events.push('close:'+name);},async abort(){events.push('abort:'+name);}};
   }};
  }
 };
 return {directory,files,writes,events};
}
function harness({existing,dir=folder()}={}){
 const dom=new JSDOM('<body></body>',{url:'https://local.test/Restuarants/',runScripts:'outside-only'}),w=dom.window;
 w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};w.HTMLDialogElement.prototype.close=function(){this.open=false;};
 const saved=new Map(existing?[[id,existing]]:[]),stores=[],locks=[];let initialized=false,reads=0,applies=0,data={restaurants:['Synthetic A'],receipts:['synthetic-receipt']};
 // Minimal async IndexedDB settings contract; retains synthetic handle identity.
 const database={createObjectStore(name){stores.push(name);},close(){},transaction(name){assert.equal(name,'folders');const tx={};tx.objectStore=()=>({
  get(key){const req={};queueMicrotask(()=>{req.result=saved.get(key);tx.oncomplete();});return req;},
  put(value,key){const req={};queueMicrotask(()=>{saved.set(key,value);tx.oncomplete();});return req;},
  delete(key){const req={};queueMicrotask(()=>{saved.delete(key);tx.oncomplete();});return req;}
 });return tx;}};
 Object.defineProperty(w,'indexedDB',{value:{open(name,version){assert.equal(name,'journal-external-folder-v1');assert.equal(version,1);const req={};queueMicrotask(()=>{req.result=database;if(!initialized){initialized=true;req.onupgradeneeded?.();}req.onsuccess();});return req;}}});
 Object.defineProperty(w,'crypto',{value:{subtle:webcrypto.subtle,randomUUID:()=>token}});
 w.TextEncoder=TextEncoder;w.showDirectoryPicker=async()=>dir.directory;w.confirm=()=>true;
 Object.defineProperty(w.navigator,'locks',{value:{request:async(name,fn)=>{locks.push(name);return fn();}}});
 w.eval(source);
 const adapter=()=>w.AutoBackup.create({id,name:'Synthetic Table Notes',read:async()=>{reads++;return data;},validate:packet=>{assert.ok(Array.isArray(packet.restaurants));return JSON.parse(JSON.stringify(packet));},apply:async packet=>{applies++;data=packet;return true;}});
 const api=adapter();api.open();
 const button=label=>[...w.document.querySelectorAll('button')].find(b=>b.textContent===label);
 const ready=async()=>{for(let i=0;i<100&&!button('Close');i++)await new Promise(resolve=>setTimeout(resolve,10));assert.ok(button('Close'),'initial settings and folder render should finish');};
 return {api,adapter,dom,w,dir,saved,stores,locks,button,ready,get reads(){return reads;},get applies(){return applies;},set data(value){data=value;}};
}
test('automatic writes require a configured writable external folder; rotate two distinct versions and persist only its handle',async()=>{
 const h=harness();try{
  await h.ready();assert.equal(await h.api.capture(),false);assert.equal(h.reads,0);assert.equal(h.dir.files.size,0);
  await h.button('Choose backup folder').onclick();assert.equal(h.dir.writes.length,1);assert.equal(h.dir.files.size,1);
  assert.deepEqual(Object.keys(h.saved.get(id)).sort(),['enabled','handle','token']);assert.equal(h.saved.get(id).handle,h.dir.directory);
  assert.equal(await h.api.capture(),false,'unchanged notebook must not rotate');assert.equal(h.dir.writes.length,1);
  h.data={restaurants:['Synthetic B'],receipts:['synthetic-receipt']};assert.equal(await h.api.capture(),true);
  const previous=h.dir.files.get(filename(1));h.data={restaurants:['Synthetic C'],receipts:['synthetic-receipt']};assert.equal(await h.api.capture(),true);
  assert.equal(h.dir.files.size,2);assert.equal(JSON.parse(h.dir.files.get(filename(1))).seq,3);assert.equal(JSON.parse(h.dir.files.get(filename(2))).seq,2);assert.notEqual(h.dir.files.get(filename(1)),previous);
  assert.ok(h.locks.every(name=>name==='journal-external-backup:'+id));
  await h.button('Pause Auto Backup').onclick();const reads=h.reads,writes=h.dir.writes.length;assert.equal(await h.api.capture(),false);assert.equal(h.reads,reads);assert.equal(h.dir.writes.length,writes);
  await h.button('Reconnect or resume folder').onclick();assert.equal(h.saved.get(id).enabled,true);assert.equal(h.dir.writes.length,writes,'resuming identical data does not duplicate it');
  h.dir.directory.permission='denied';const deniedReads=h.reads;assert.equal(await h.api.capture(),false);assert.equal(h.reads,deniedReads);assert.equal(h.dir.writes.length,writes);
 }finally{h.dom.window.close();}
});
test('existing version-1 folder configuration and files remain usable after reload; restore requires confirmation and preserves envelope format',async()=>{
 const dir=folder(),old={restaurants:['Synthetic old'],receipts:['old-receipt']},latest={restaurants:['Synthetic latest'],receipts:['latest-receipt']};
 dir.files.set(filename(1),JSON.stringify(envelope(old,1)));dir.files.set(filename(2),JSON.stringify(envelope(latest,2)));
 const h=harness({dir,existing:{handle:dir.directory,token,enabled:true}});try{
  h.data=latest;await h.ready();assert.ok(h.button('Restore previous'));assert.equal(await h.api.capture(),false);assert.equal(dir.writes.length,0);
  let confirms=0;h.w.confirm=()=>{confirms++;return false;};await h.button('Restore previous').onclick();assert.equal(h.applies,0);
  h.w.confirm=()=>{confirms++;return true;};await h.button('Restore previous').onclick();assert.equal(h.applies,1);assert.equal(confirms,2);
  assert.equal(dir.files.size,2);const next=JSON.parse(dir.files.get(filename(1)));assert.equal(next.version,1);assert.equal(next.format,'local-auto-backup');assert.equal(next.folderToken,token);assert.equal(next.seq,3);assert.deepEqual(next.data,old);assert.equal(next.digest,hash(old));
 }finally{h.dom.window.close();}
});
test('interrupted write or close retains both prior versions and aborts; a later capture can retry',async()=>{
 const h=harness();try{
  await h.ready();await h.button('Choose backup folder').onclick();h.data={restaurants:['Synthetic B']};assert.equal(await h.api.capture(),true);
  const before=[...h.dir.files];
  for(const failure of ['write','close']){h.dir.directory.fail=failure;h.data={restaurants:['Synthetic interrupted '+failure]};assert.equal(await h.api.capture(),false);assert.deepEqual([...h.dir.files],before);assert.ok(h.dir.events.at(-1).startsWith('abort:'));}
  h.dir.directory.fail=null;h.data={restaurants:['Synthetic retry']};assert.equal(await h.api.capture(),true);assert.equal(JSON.parse(h.dir.files.get(filename(1))).seq,3);assert.equal(JSON.parse(h.dir.files.get(filename(2))).seq,2);
 }finally{h.dom.window.close();}
});
test('unverified or foreign folder slots are never overwritten and never applied',async()=>{
 const h=harness();try{
  await h.ready();await h.button('Choose backup folder').onclick();
  const saved=h.dir.files.get(filename(1));
  for(const item of [{...JSON.parse(saved),digest:'not-a-digest'},{...JSON.parse(saved),folderToken:'another-synthetic-folder'},'{']){
   const body=typeof item==='string'?item:JSON.stringify(item);h.dir.files.set(filename(1),body);const writes=h.dir.writes.length;
   h.data={restaurants:['Synthetic changed']};assert.equal(await h.api.capture(),false);assert.equal(h.dir.files.get(filename(1)),body);assert.equal(h.dir.writes.length,writes);assert.equal(h.applies,0);
  }
 }finally{h.dom.window.close();}
});
test('a successful recovery remains explicit if only external-folder metadata fails afterwards',async()=>{
 const h=harness();try{
  await h.ready();await h.button('Choose backup folder').onclick();const before=[...h.dir.files],writes=h.dir.writes.length;
  h.w.indexedDB.open=()=>{const request={error:Error('Synthetic metadata unavailable')};queueMicrotask(()=>request.onerror());return request;};
  await h.button('Restore most recent').onclick();assert.equal(h.applies,1);assert.deepEqual([...h.dir.files],before);assert.equal(h.dir.writes.length,writes);
  assert.match(h.w.document.querySelector('[role="status"]').textContent,/^Backup restored\. Auto Backup: Synthetic metadata unavailable/);
 }finally{h.dom.window.close();}
});
