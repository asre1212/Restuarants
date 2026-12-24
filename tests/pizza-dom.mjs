import {JSDOM} from 'jsdom';
import {indexedDB} from 'fake-indexeddb';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const dom=new JSDOM(fs.readFileSync(new URL('../index.html',import.meta.url),'utf8'),{url:'http://localhost:8080/restaurant-log/'});
Object.assign(globalThis,{window:dom.window,document:dom.window.document,indexedDB});
Object.defineProperty(globalThis,'navigator',{value:dom.window.navigator,configurable:true});
Object.defineProperty(navigator,'onLine',{value:false});
dom.window.HTMLDialogElement.prototype.showModal=function(){this.open=true};
dom.window.HTMLDialogElement.prototype.close=function(){this.open=false};
globalThis.fetch=async()=>({status:401,ok:false});
const db=await import('../db.js'),local=await db.openDB();
const fixtures=[{id:'old',name:'Old Slice Place',city:'NYC',cuisine:'Italian / Pizza',rating:4,notes:'Old notes',tags:['Visited'],deletedAt:null},{id:'new',name:'New Slice Place',city:'NYC',cuisine:'Pizza',rating:null,notes:'New notes',tags:['To try'],deletedAt:null}];
await new Promise((resolve,reject)=>{const tx=local.transaction('restaurants','readwrite');fixtures.forEach(row=>tx.objectStore('restaurants').put(row));tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);});
await db.setting('category-note:'+JSON.stringify(['NYC','Italian','Pizza']),'Favorites from the old section');
await import('../app.js');
document.getElementById('layout').click(); // Exercise the cuisine view.

const $=id=>document.getElementById(id);
assert.deepEqual([...$('map-cuisine').options].map(o=>o.value),['','Pizza']);
assert.deepEqual([...$('cuisine-options').children].map(o=>o.value),['Pizza']);
$('city-filter').value='NYC';$('city-filter').dispatchEvent(new dom.window.Event('change'));
$('map-cuisine').value='Pizza';$('map-cuisine').dispatchEvent(new dom.window.Event('change'));
await new Promise(r=>setTimeout(r,80));
assert.deepEqual([...document.querySelectorAll('#restaurants .card h3')].map(el=>el.textContent),['Old Slice Place','New Slice Place']);
assert.equal(document.querySelectorAll('#restaurants .subcategory').length,0);
assert.equal(document.querySelector('#restaurants .category > summary').firstChild.textContent,'Pizza');
assert.equal(document.querySelector('#restaurants .category-notes textarea').value,'Favorites from the old section');
assert.equal($('visit-filter').options[0].textContent,'All visits (2)');
for(const original of fixtures)assert.deepEqual((await db.all()).find(r=>r.id===original.id),{...original,cuisine:'Pizza'});
// Exercise each real app entry point, checking local state before acknowledgement.
const packet=(notes,rating)=>({format:'restaurant-log-import',version:1,restaurants:[{name:'Old Slice Place',city:'NYC',cuisine:'Pizza',rating,notes}]});
let apiAcks=0;
globalThis.fetch=async(input)=>{
 if(String(input).includes('/api/inbox/ack')){const saved=(await db.all()).find(r=>r.id==='old');assert.equal(saved.rating,3.5);assert.equal(saved.notes,'Old notes\n\nAPI visit 3.5/5');apiAcks++;return {ok:true};}
 return {status:200,data:{packets:[]},ok:true,json:async()=>({packets:[{id:'synthetic-api-pizza',packet:packet('API visit 3.5/5',3.5)}]})};
};
await $('inbox-check').onclick();assert.equal(apiAcks,1);assert.equal((await db.all()).length,2);
let githubAcks=0;
globalThis.fetch=async(input)=>{
 if(String(input).includes('/api/github/ack')){const saved=(await db.all()).find(r=>r.id==='old');assert.equal(saved.rating,4.5);assert.equal(saved.notes,'Old notes\n\nAPI visit 3.5/5\n\nPull visit 4.5/5');githubAcks++;return {ok:true,json:async()=>({acknowledged:true})};}
 return {ok:true,json:async()=>({packets:[{id:'synthetic-pull-pizza',receipt:'synthetic',receiptToken:'synthetic',packet:packet('Pull visit 4.5/5',4.5)}],nextCursor:null})};
};
await $('github-pull').onclick();assert.equal(githubAcks,1);assert.equal((await db.all()).length,2);
console.log('PASS: legacy Pizza becomes a standalone filter and section, retaining all entries and notes.');
process.exit(0);
