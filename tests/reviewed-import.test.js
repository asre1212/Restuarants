import {test} from 'node:test';import assert from 'node:assert/strict';import {IDBFactory} from 'fake-indexeddb';
import {openDB,write,writeReviewedImport,all,setting,notebookBackup} from '../db.js';
const row=(id,extra={})=>({id,name:'Synthetic shared identity',city:'NYC',cuisine:'French',rating:4.25,notes:'Keep this note',address:'1 Test Street',tags:['Visited'],...extra});
test('concurrent reviewed imports apply the existing identity rule in their serialized transaction',async()=>{
 globalThis.indexedDB=new IDBFactory();const db=await openDB();try{
  await write([row('original',{name:'Synthetic original'})]);await setting('delivery:synthetic-prior',true);await setting('private-sharing-v1',{token:'synthetic-device-only'});
  const results=await Promise.all([writeReviewedImport([row('first')],{'["NYC","French"]':'Synthetic note'}),writeReviewedImport([row('second')],{'["NYC","French"]':'Synthetic note'})]);
  assert.equal(results.reduce((n,r)=>n+r.added,0),1);assert.equal(results.reduce((n,r)=>n+r.duplicates,0),1);assert.equal((await all()).length,2);assert.equal((await all()).filter(r=>r.name==='Synthetic shared identity').length,1);assert.equal(await setting('delivery:synthetic-prior'),true);assert.deepEqual(await setting('private-sharing-v1'),{token:'synthetic-device-only'});
  const before=await notebookBackup();assert.deepEqual(await writeReviewedImport([row('retry')]),{added:0,duplicates:1});assert.deepEqual((await notebookBackup()).restaurants,before.restaurants);
  await write([row('trash',{name:'Synthetic trashed identity',deletedAt:'2026-12-01T00:00:00Z'})]);assert.deepEqual(await writeReviewedImport([row('retry-trash',{name:'Synthetic trashed identity'})]),{added:0,duplicates:1});assert.ok((await all()).find(r=>r.id==='trash').deletedAt);
  assert.deepEqual(await writeReviewedImport([row('other-address',{address:'2 Test Street'})]),{added:1,duplicates:0});
 }finally{db.close();}
});
