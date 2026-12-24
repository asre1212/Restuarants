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
const fixtures=[{id:'marked',name:'Synthetic Visited',city:'NYC',cuisine:'French',rating:null,notes:'Dish 4.2/5',tags:['Visited (unrated)','To try']},{id:'pending',name:'Synthetic Pending',city:'NYC',cuisine:'French',rating:null,notes:'Suggestion',tags:['To try']}];
await new Promise((resolve,reject)=>{const tx=local.transaction('restaurants','readwrite');fixtures.forEach(row=>tx.objectStore('restaurants').put(row));tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);});
await import('../app.js');
document.getElementById('layout').click(); // Exercise the cuisine view.

const $=id=>document.getElementById(id),change=value=>{$('visit-filter').value=value;$('visit-filter').dispatchEvent(new dom.window.Event('change'));};
assert.deepEqual([...$('visit-filter').options].map(o=>o.textContent),['All visits (2)','Visited (1)','To try (1)']);
change('visited');assert.equal(document.querySelectorAll('#restaurants .card').length,1);assert.equal(document.querySelector('#restaurants .card h3').textContent,'Synthetic Visited');assert.equal(document.querySelector('.rating-badge').textContent,'Visited · unrated');assert.equal(document.querySelector('.to-try-section'),null);
change('to-try');assert.equal(document.querySelector('#restaurants .card h3').textContent,'Synthetic Pending');assert.equal(document.querySelector('.rating-badge').textContent,'To try');
change('all');
const card=[...document.querySelectorAll('.card')].find(c=>c.querySelector('h3').textContent==='Synthetic Visited');card.querySelector('button[aria-label^="Edit "]').click();$('notes').value='Edited visit';$('edit-form').dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true}));await new Promise(r=>setTimeout(r,80));
const saved=(await db.all()).find(r=>r.id==='marked');assert.equal(saved.rating,null);assert.ok(saved.tags.includes('Visited (unrated)'));assert.ok(saved.tags.includes('Visited'));assert.ok(!saved.tags.includes('To try'));assert.equal(saved.notes,'Edited visit');
// Force pull receives the marker alongside the old sanitizer's generated To try.
let acknowledged=false;
globalThis.fetch=async(input)=>{
 if(String(input).includes('/api/github/ack')){const row=(await db.all()).find(r=>r.id==='pending');assert.equal(row.rating,null);assert.ok(row.tags.includes('Visited'));assert.ok(!row.tags.includes('To try'));acknowledged=true;return {ok:true,json:async()=>({acknowledged:true})};}
 return {ok:true,json:async()=>({packets:[{id:'synthetic-explicit-visit',receipt:'synthetic',receiptToken:'synthetic',packet:{format:'restaurant-log-import',version:1,restaurants:[{name:'Synthetic Pending',city:'NYC',cuisine:'French',rating:null,notes:'Confirmed visit',tags:['Visited (unrated)','To try']}]}}],nextCursor:null})};
};
await $('github-pull').onclick();assert.equal(acknowledged,true);assert.equal((await db.all()).length,2);$('tab-all').click();change('all');assert.deepEqual([...$('visit-filter').options].map(o=>o.textContent),['All visits (2)','Visited (2)','To try (0)']);
console.log('PASS: explicit unrated visits display as Visited, filter/count correctly and survive note edits.');process.exit(0);
