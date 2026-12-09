import {test} from 'node:test';
import assert from 'node:assert/strict';
import {indexedDB} from 'fake-indexeddb';
import {canonicalCuisine,clean,key,planImport,categoryTree,parseImport} from '../core.js';
import {parseNotebookBackup} from '../backup.js';
import {openDB,all,setting,mergeDelivery,reconcilePochaCategories,restoreNotebook} from '../db.js';
const row=(id,cuisine,extra={})=>({id,name:'Synthetic Slice',city:'London',cuisine,rating:4,notes:'Earlier tasting 4.1/5',tags:['Visited'],address:'',latitude:51,longitude:0,deletedAt:null,...extra});
test('Pizza aliases normalize across cities, trees, imports and backups; Italian stays Italian',()=>{
 for(const cuisine of ['Italian / Pizza','Italian/Pizza',' Italian · PIZZA ','Italian > Pizza','Italian::Pizza','Italian, Pizza','Italian-Pizza']){
  const legacy=row('a',cuisine);
  assert.equal(canonicalCuisine(legacy.city,cuisine),'Pizza');
  assert.equal(clean(legacy).cuisine,'Pizza');
  assert.equal(key(legacy),key(row('a','Pizza')));
  assert.equal(planImport([legacy],[row('a','Pizza')]).duplicates,1);
  assert.equal(parseImport(JSON.stringify([legacy]))[0].value.cuisine,'Pizza');
  assert.equal(parseNotebookBackup(JSON.stringify({format:'restaurant-log-backup',version:1,restaurants:[legacy]})).restaurants[0].cuisine,'Pizza');
  assert.equal(categoryTree([legacy])[0].label,'Pizza');
 }
 for(const cuisine of ['Italian','Italian / Seafood','Pizza / Regional','Italian-American'])assert.equal(canonicalCuisine('London',cuisine),cuisine);
 assert.equal(planImport([row('a','Italian / Pizza')],[row('b','Pizza',{address:'2 Example St'})]).add.length,1);
});
test('migration preserves fields, trash and category notes; exact-key delivery keeps notes and changes current score once',async()=>{
 globalThis.indexedDB=indexedDB;const db=await openDB();
 const before=[row('legacy','Italian / Pizza'),row('plain','Italian'),row('branch','Pizza',{address:'2 Example St',notes:'Branch note'}),row('trash','Italian/Pizza',{deletedAt:'2026-01-01T00:00:00Z'})];
 await new Promise((resolve,reject)=>{const tx=db.transaction('restaurants','readwrite');before.forEach(r=>tx.objectStore('restaurants').put(r));tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);});
 const note=path=>'category-note:'+JSON.stringify(path);
 await setting(note(['London','Italian','Pizza']),'Legacy pizza category note');await setting(note(['London','Pizza']),'Current category note');
 await reconcilePochaCategories();
 for(const old of before)assert.deepEqual((await all()).find(r=>r.id===old.id),{...old,cuisine:canonicalCuisine(old.city,old.cuisine)});
 assert.equal(await setting(note(['London','Pizza'])),'Current category note\n\nLegacy pizza category note');
 await reconcilePochaCategories();assert.equal(await setting(note(['London','Pizza'])),'Current category note\n\nLegacy pizza category note');
 const delivery=row('ignored','Pizza',{rating:3.5,notes:'Latest tasting 3.5/5'});
 assert.equal(await mergeDelivery('pizza-update',[delivery]),0);
 const saved=(await all()).find(r=>r.id==='legacy');assert.equal(saved.rating,3.5);assert.equal(saved.notes,'Earlier tasting 4.1/5\n\nLatest tasting 3.5/5');assert.equal(saved.latitude,51);assert.equal(saved.address,'');
 assert.equal((await all()).find(r=>r.id==='branch').notes,'Branch note');assert.equal((await all()).find(r=>r.id==='branch').rating,4);
 await mergeDelivery('pizza-update',[delivery]);await mergeDelivery('pizza-update-repeat',[delivery],true);assert.equal((await all()).find(r=>r.id==='legacy').notes,saved.notes);assert.equal((await all()).length,4);
 const backup=parseNotebookBackup(JSON.stringify({format:'restaurant-log-backup',version:1,restaurants:[row('restored','Italian / Pizza',{name:'Synthetic Restored'})]}));await restoreNotebook(backup);assert.equal((await all()).find(r=>r.id==='restored').cuisine,'Pizza');
 await mergeDelivery('pizza-expired',[{...delivery,rating:1,notes:'Expired visit'}],false,false);assert.equal((await all()).find(r=>r.id==='legacy').rating,3.5);assert.equal((await all()).find(r=>r.id==='legacy').notes,saved.notes);
 await mergeDelivery('pizza-unrated',[{...delivery,rating:null,notes:'To try suggestion'}]);assert.equal((await all()).find(r=>r.id==='legacy').rating,3.5);assert.deepEqual((await all()).find(r=>r.id==='trash'),{...before[3],cuisine:'Pizza'});
 db.close();
});
