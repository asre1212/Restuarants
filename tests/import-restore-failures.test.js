import {test} from 'node:test';
import assert from 'node:assert/strict';
import {IDBFactory} from 'fake-indexeddb';
import {openDB,write,all,setting,notebookBackup,restoreNotebook,restoreNotebookVersion} from '../db.js';
import {parseNotebookBackup} from '../backup.js';
const row=(id,notes='Synthetic original')=>({id,name:'Synthetic place '+id,city:'NYC',cuisine:'French',rating:4.25,notes,tags:['Visited']});
const snapshot=async()=>{const {exportedAt,...packet}=await notebookBackup();return {...packet,deviceOnly:await setting('private-sharing-v1')};};
function abortNext(db,target){const transaction=db.transaction.bind(db);db.transaction=(...args)=>{const tx=transaction(...args),objectStore=tx.objectStore.bind(tx);tx.objectStore=name=>{const store=objectStore(name);if(name===target&&tx.mode==='readwrite'){const put=store.put.bind(store);store.put=value=>{store.put=put;db.transaction=transaction;const request=put(value);queueMicrotask(()=>tx.abort());return request;};}return store;};return tx;};}
async function fixture(){globalThis.indexedDB=new IDBFactory();const db=await openDB();await write([row('existing')]);await setting('category-note:["NYC","French"]','Original category');await setting('delivery:synthetic-existing',true);await setting('private-sharing-v1',{token:'synthetic-device-only'});return db;}
test('reviewed rows and category notes roll back together on either store failure and keep existing notes',async()=>{
 const db=await fixture();try{
  const before=await snapshot(),notes={'["NYC","Italian"]':'Synthetic imported category'};
  for(const store of ['restaurants','settings']){abortNext(db,store);await assert.rejects(write([row('incoming')],notes),error=>error instanceof Error);assert.deepEqual(await snapshot(),before);}
  await assert.rejects(write([row('incoming')],{'bad':false}),/Invalid category notes/);assert.deepEqual(await snapshot(),before);
  await write([row('incoming')],{...notes,'["NYC","French"]':'Do not replace original'});assert.equal((await all()).length,2);assert.equal((await snapshot()).categoryNotes['["NYC","French"]'],'Original category');assert.equal((await snapshot()).categoryNotes['["NYC","Italian"]'],notes['["NYC","Italian"]']);
  await write([],{ '["nyc","Burgers"]':'Synthetic B','["NYC","Burger"]':'Synthetic A' });assert.equal((await snapshot()).categoryNotes['["NYC","Burgers"]'],'Synthetic A\n\nSynthetic B');
 }finally{db.close();}
});
test('settings transaction abort returns Error, retains the old value and permits retry',async()=>{
 const db=await fixture();try{const before=await snapshot();abortNext(db,'settings');await assert.rejects(setting('category-note:["NYC","French"]','Failed synthetic note'),error=>error instanceof Error);assert.deepEqual(await snapshot(),before);await setting('category-note:["NYC","French"]','Synthetic retry');assert.equal(await setting('category-note:["NYC","French"]'),'Synthetic retry');}finally{db.close();}
});
test('native merge and automatic exact recovery preserve atomic failure and their distinct success contracts',async()=>{
 const db=await fixture();try{
  const packet=parseNotebookBackup(JSON.stringify({format:'restaurant-log-backup',version:1,restaurants:[row('existing','Synthetic restored version')],categoryNotes:{'["NYC","Italian"]':'Synthetic restored category'},settings:{'delivery:synthetic-restored':true}}));
  const before=await snapshot();
  for(const restore of [restoreNotebook,restoreNotebookVersion])for(const store of ['restaurants','settings']){abortNext(db,store);await assert.rejects(restore(packet),error=>error instanceof Error);assert.deepEqual(await snapshot(),before);}
  const native=await restoreNotebook(packet);assert.equal(native.copies,1);assert.equal((await all()).length,2);assert.equal((await all()).find(r=>r.id==='existing').notes,'Synthetic original');await restoreNotebook(packet);assert.equal((await all()).length,2);
  await restoreNotebookVersion(packet);assert.equal((await all()).length,1);assert.equal((await all())[0].notes,'Synthetic restored version');assert.equal((await snapshot()).categoryNotes['["NYC","French"]'],undefined);assert.equal(await setting('delivery:synthetic-existing'),true);assert.equal(await setting('delivery:synthetic-restored'),true);assert.deepEqual(await setting('private-sharing-v1'),{token:'synthetic-device-only'});
  const legacy=parseNotebookBackup(JSON.stringify({format:'restaurant-log-backup',version:1,restaurants:[{name:'Synthetic legacy place',city:'Paris',cuisine:'French',rating:null}]}));await restoreNotebook(legacy);assert.equal((await all()).length,2);await restoreNotebook(legacy);assert.equal((await all()).length,2);
 }finally{db.close();}
});
test('aborted settings and backup reads reject Error without changing saved data',async()=>{
 const db=await fixture();try{
  const before=await snapshot(),abortRead=()=>{const transaction=db.transaction.bind(db);db.transaction=(...args)=>{const tx=transaction(...args);db.transaction=transaction;queueMicrotask(()=>tx.abort());return tx;};};
  abortRead();await assert.rejects(setting('category-note:["NYC","French"]'),error=>error instanceof Error);
  abortRead();await assert.rejects(notebookBackup(),error=>error instanceof Error);
  assert.deepEqual(await snapshot(),before);
 }finally{db.close();}
});
test('a committed native merge returns its counts and a warning if only follow-up labels fail',async()=>{
 const db=await fixture();try{
  const transaction=db.transaction.bind(db);let matches=0;db.transaction=(...args)=>{const tx=transaction(...args);if(args[1]==='readwrite'&&Array.isArray(args[0])&&args[0].includes('restaurants')&&args[0].includes('settings')&&++matches===2){db.transaction=transaction;queueMicrotask(()=>tx.abort());}return tx;};
  const packet=parseNotebookBackup(JSON.stringify({format:'restaurant-log-backup',version:1,restaurants:[row('post-commit')]})),result=await restoreNotebook(packet);
  assert.equal(result.added,1);assert.match(result.labelWarning,/Could not update saved city and category labels/);assert.ok((await all()).some(row=>row.id==='post-commit'));
  const retried=await restoreNotebook(packet);assert.equal(retried.added,0);assert.equal(retried.labelWarning,undefined);assert.equal((await all()).length,2);
 }finally{db.close();}
});
