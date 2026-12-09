import {test} from 'node:test';
import assert from 'node:assert/strict';
import {indexedDB} from 'fake-indexeddb';
import {clean,isToTry,withVisitStatus,parseImport,readableNotebook,VISITED_UNRATED} from '../core.js';
import {openDB,write,all,mergeDelivery,reconcileVisitStatus} from '../db.js';
const row={id:'explicit-visit',name:'Synthetic Visit',city:'London',cuisine:'French',rating:null,notes:'Dish 4.2/5',tags:[VISITED_UNRATED,'To try','quiet']};
test('only explicit durable marker overrides blank-rating default, without inventing a score',()=>{
 const saved=clean(row);assert.equal(saved.rating,null);assert.equal(isToTry(saved),false);assert.deepEqual(saved.tags,[VISITED_UNRATED,'quiet','Visited']);
 assert.equal(isToTry(clean({...row,tags:['Visited']})),true);
 assert.equal(isToTry(clean({...row,tags:[]})),true);
 assert.equal(isToTry(clean({...row,rating:0,tags:[]})),false);
 assert.deepEqual(withVisitStatus(saved),saved);
 assert.equal(isToTry(parseImport(JSON.stringify([saved]))[0].value),false);
 const text=readableNotebook([saved]);assert.ok(text.includes('Status: Visited'));assert.ok(text.includes('Overall rating: Not rated'));assert.ok(!text.includes('null / 5'));
});
test('migration, writes and exact inbox note updates preserve explicit visits and unrelated tags',async()=>{
 globalThis.indexedDB=indexedDB;const db=await openDB();await write([row]);await reconcileVisitStatus();let saved=(await all())[0];assert.equal(isToTry(saved),false);assert.equal(saved.rating,null);
 await write([{...saved,notes:'Edited dish note'}]);await reconcileVisitStatus();saved=(await all())[0];assert.equal(isToTry(saved),false);assert.equal(saved.notes,'Edited dish note');
 await mergeDelivery('marked-visit',[clean({...row,notes:'New visit note'})]);saved=(await all())[0];assert.equal(saved.rating,null);assert.equal(isToTry(saved),false);assert.ok(saved.notes.includes('Edited dish note'));assert.ok(saved.notes.includes('New visit note'));assert.ok(saved.tags.includes('quiet'));assert.equal((await all()).length,1);
 await write([{...saved,id:'pending',name:'Synthetic Pending',tags:['To try'],notes:'Existing suggestion'}]);
 await mergeDelivery('mark-pending',[clean({...row,name:'Synthetic Pending',notes:'Confirmed visit'})]);const marked=(await all()).find(r=>r.id==='pending');assert.equal(marked.rating,null);assert.equal(isToTry(marked),false);assert.equal(marked.notes,'Existing suggestion\n\nConfirmed visit');
 db.close();
});
