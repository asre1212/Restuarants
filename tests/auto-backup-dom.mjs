// Exercise the actual Tools -> Auto Backup -> file input -> IndexedDB path.
import {JSDOM} from 'jsdom';
import {indexedDB} from 'fake-indexeddb';
import {webcrypto,createHash} from 'node:crypto';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const dom=new JSDOM(fs.readFileSync(new URL('../index.html',import.meta.url),'utf8'),{url:'https://asre1212.github.io/Restuarants/'});
Object.assign(globalThis,{window:dom.window,document:dom.window.document,indexedDB});
Object.defineProperty(globalThis,'navigator',{value:dom.window.navigator,configurable:true});
Object.defineProperty(window.navigator,'onLine',{value:false});
Object.defineProperty(window,'crypto',{value:webcrypto,configurable:true});
// No directory picker or connected folder: manual recovery must remain usable.
window.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
window.HTMLDialogElement.prototype.close=function(){this.open=false;};
let confirmations=0,accept=true;
window.confirm=()=>{confirmations++;return accept;};
globalThis.fetch=async()=>{throw Error('Recovery must not send notebook data');};
await import('../app.js');
const db=await import('../db.js'),$=id=>document.getElementById(id);
await db.write([{id:'existing',name:'Existing synthetic place',city:'NYC',cuisine:'French',rating:4,notes:'Keep me',tags:[]}]);
await db.setting('category-note:["NYC","French"]','Existing category note');
await db.setting('delivery:synthetic-existing',true);
await db.setting('private-sharing-v1',{token:'synthetic-device-only'});
$('top-tools').click();$('auto-backup').click();
const panel=document.querySelector('dialog[aria-label="Auto Backup"]');
assert.equal(panel.open,true);
const pick=async item=>{
 // render() replaces the input after each attempt.
 const input=panel.querySelector('input[type="file"]');
 const text=JSON.stringify(item);
 Object.defineProperty(input,'files',{value:[{size:text.length,text:async()=>text}],configurable:true});
 await input.onchange();
};
// Alias and omitted defaults intentionally normalize in the adapter. Hash the
// exact writer payload before normalization, never the adapter's returned data.
const payload={format:'restaurant-log-backup',version:1,restaurants:[{id:'recovered',name:'Recovered synthetic place',city:'NYC',cuisine:'Korean-pocha',rating:4.25,notes:'Synthetic recovery',tags:['Visited']}],categoryNotes:{'["NYC","Korean-pocha"]':'Recovered notes'},settings:{'delivery:synthetic-recovered':true}};
const envelope={format:'local-auto-backup',version:1,app:'table-notes-restaurants',savedAt:'2026-12-08T22:00:00Z',seq:1,digest:createHash('sha256').update(JSON.stringify(payload)).digest('hex'),data:payload};
const before=await db.notebookBackup(),snapshot=()=>db.notebookBackup().then(({exportedAt,...data})=>data);
const unchanged=await snapshot();
for(const invalid of [
 {...envelope,data:{...payload,restaurants:[{...payload.restaurants[0],notes:'Changed after hashing'}]}},
 ...[undefined,null,'','not-a-digest','f'.repeat(63),'f'.repeat(65),123,{}].map(digest=>({...envelope,digest}))
]){
 const asks=confirmations;
 await pick(invalid);
 assert.deepEqual(await snapshot(),unchanged,'invalid digest must cause no notebook writes');
 assert.equal(confirmations,asks,'reject corrupt files before confirmation');
 assert.match(panel.querySelector('[role="status"]').textContent,/verif/i);
}
Object.defineProperty(window,'crypto',{value:{},configurable:true});
await pick(envelope);assert.deepEqual(await snapshot(),unchanged);assert.match(panel.querySelector('[role="status"]').textContent,/cannot verify/);
Object.defineProperty(window,'crypto',{value:webcrypto,configurable:true});
accept=false;await pick(envelope);assert.deepEqual(await snapshot(),unchanged,'cancel leaves notebook intact');
accept=true;await pick(envelope);
assert.equal((await db.all()).length,1);assert.equal((await db.all())[0].id,'recovered');
assert.equal((await db.all())[0].cuisine,'Korean / Pocha');
assert.equal(await db.setting('delivery:synthetic-existing'),true);assert.equal(await db.setting('delivery:synthetic-recovered'),true);
assert.deepEqual(await db.setting('private-sharing-v1'),{token:'synthetic-device-only'});
assert.match(panel.querySelector('[role="status"]').textContent,/Backup restored/);
// Native version-1 exports predate Auto Backup and have no digest. They still
// use the separate merge-only transfer UI and preserve the recovered notebook.
panel.close();$('restore').click();
const legacy=JSON.stringify({format:'restaurant-log-backup',version:1,restaurants:[{name:'Legacy synthetic place',city:'NYC',cuisine:'French',rating:null,notes:'Legacy manual file'}]});
Object.defineProperty($('transfer-file'),'files',{value:[{size:legacy.length,text:async()=>legacy}]});
await $('transfer-file').onchange();assert.equal($('transfer-save').disabled,false);await $('transfer-save').onclick();
assert.equal((await db.all()).length,2);assert.ok((await db.all()).some(r=>r.id==='recovered'));
assert.equal(before.restaurants[0].id,'existing');
console.log('PASS: manual Auto Backup verifies raw payload before normalization; invalid digests cause no writes; valid/canceled files and native legacy transfer work without folder connection.');
process.exit(0);
