import {test} from 'node:test';
import assert from 'node:assert/strict';
import {IDBFactory} from 'fake-indexeddb';
import {openDB,all,write} from '../db.js';
test('an aborted restaurant write rejects with an Error and retains saved rows for retry',async()=>{
 globalThis.indexedDB=new IDBFactory();const db=await openDB();
 const original={id:'synthetic-existing',name:'Synthetic saved place',city:'NYC',cuisine:'French',rating:4,notes:'Keep these notes',tags:[]};
 await write([original]);const before=await all(),transaction=db.transaction.bind(db);
 // Abort one local write after its request is queued. Request errors can bubble
 // before the transaction error is populated; the caller must still get Error.
 db.transaction=(...args)=>{
  const tx=transaction(...args);
  if(args[0]==='restaurants'&&args[1]==='readwrite'){
   db.transaction=transaction;const objectStore=tx.objectStore.bind(tx);
   tx.objectStore=name=>{const store=objectStore(name),put=store.put.bind(store);store.put=value=>{const request=put(value);tx.abort();return request;};return store;};
  }
  return tx;
 };
 const next={...original,id:'synthetic-retry',name:'Synthetic retry',notes:'Draft kept for retry'};
 await assert.rejects(write([next]),error=>error instanceof Error&&/Could not save/.test(error.message));
 assert.deepEqual(await all(),before);await write([next]);assert.equal((await all()).length,2);assert.equal((await all()).filter(row=>row.id===next.id).length,1);db.close();
});
