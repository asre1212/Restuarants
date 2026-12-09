import {test} from 'node:test';import assert from 'node:assert/strict';import {IDBFactory} from 'fake-indexeddb';
import {openDB,write,writeIfCurrent,all,restoreNotebookVersion} from '../db.js';
const row={id:'synthetic-shared',name:'Synthetic shared restaurant',city:'NYC',cuisine:'French',rating:4,notes:'Original',tags:['Visited'],updatedAt:'2026-12-01T00:00:00Z'};
test('shown snapshot cannot overwrite a newer edit, Trash or exact recovery removal',async()=>{
 globalThis.indexedDB=new IDBFactory();const db=await openDB();try{
  await write([row]);const shown=(await all())[0];await write([{...shown,notes:'Newer note'}]);let current=await all();await assert.rejects(writeIfCurrent({...shown,notes:'Stale draft'},shown),error=>error.code==='STALE_RECORD');assert.deepEqual(await all(),current);
  await write([{...current[0],deletedAt:'2026-12-09T01:20:00Z'}]);current=await all();await assert.rejects(writeIfCurrent({...shown,notes:'Stale draft'},shown),error=>error.code==='STALE_RECORD');assert.deepEqual(await all(),current);
  await restoreNotebookVersion({restaurants:[],categoryNotes:{},settings:{}});await assert.rejects(writeIfCurrent({...shown,notes:'Stale draft'},shown),error=>error.code==='STALE_RECORD');assert.deepEqual(await all(),[]);
 }finally{db.close();}
});
test('unchanged/new editor writes work while simultaneous stale snapshots never silently merge',async()=>{
 globalThis.indexedDB=new IDBFactory();const db=await openDB();try{
  await writeIfCurrent(row,null);const shown=(await all())[0];
  const outcomes=await Promise.allSettled([writeIfCurrent({...shown,notes:'First explicit draft'},shown),writeIfCurrent({...shown,notes:'Second explicit draft'},shown)]);
  assert.equal(outcomes.filter(result=>result.status==='fulfilled').length,1);assert.equal(outcomes.filter(result=>result.status==='rejected'&&result.reason.code==='STALE_RECORD').length,1);assert.equal((await all()).length,1);assert.equal((await all())[0].notes,'First explicit draft');
 }finally{db.close();}
});
