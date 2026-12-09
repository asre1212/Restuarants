import {planImport,key,roundQuarter,withVisitStatus,canonicalCity,canonicalCuisine,isNYC,isKoreanPocha,isBurgerCuisine,isItalianPizza,hasExplicitVisit,VISITED_UNRATED,norm} from './core.js';
import {backupRecords,stableRecord} from './backup.js';
const DATABASE = 'table-notes-local-v1';
let db;
function notebookChanged(){if(globalThis.window)window.dispatchEvent(new window.Event('notebook-changed'));}
function validateCategoryNotes(notes){
 if(notes!==undefined&&(!notes||typeof notes!=='object'||Array.isArray(notes)||Object.keys(notes).length>2000||Object.entries(notes).some(([k,v])=>k.length>4000||typeof v!=='string'||v.length>20000)))throw Error('Invalid category notes in backup.');
}
function copyCategoryNoteAliases(settings,saved){
  const values=new Map(saved.map(row=>[row.key,row.value]));
  for(const {key:source,value} of saved){
   if(!source.startsWith('category-note:')||typeof value!=='string'||!value.trim())continue;
   let path;try{path=JSON.parse(source.slice(14));}catch{continue;}
   if(!Array.isArray(path)||path.length<2)continue;
   const city=canonicalCity(path[0]);
   const isPocha=(city==='*'||isNYC(city))&&(path.length===2&&isKoreanPocha(path[1])||path.length===3&&norm(path[1])==='korean'&&norm(path[2])==='pocha');
   const isBurgers=path.length===2&&isBurgerCuisine(path[1]);
   const isPizza=path.length===2&&isItalianPizza(path[1])||path.length===3&&norm(path[1])==='italian'&&norm(path[2])==='pizza';
   if(city===path[0]&&!isPocha&&!isBurgers&&!isPizza)continue;
   const target='category-note:'+JSON.stringify([city,...(isPocha?['Korean','Pocha']:isBurgers?['Burgers']:isPizza?['Pizza']:path.slice(1))]),marker='category-alias-copied:'+source;
   if(source===target||values.get(marker)===value)continue;
   const current=values.get(target),hasCopy=typeof current==='string'&&('\n\n'+current+'\n\n').includes('\n\n'+value+'\n\n');
   const merged=hasCopy?current:typeof current==='string'&&current&&!('\n\n'+value+'\n\n').includes('\n\n'+current+'\n\n')?current+'\n\n'+value:value;
   settings.put({key:target,value:merged});values.set(target,merged);
   // Keep original notes, and remember each copy so later edits stay intact.
   settings.put({key:marker,value});
  }
}
export async function openDB(){return new Promise((resolve,reject)=>{const request=indexedDB.open(DATABASE,1);request.onupgradeneeded=()=>{request.result.createObjectStore('restaurants',{keyPath:'id'});request.result.createObjectStore('settings',{keyPath:'key'});};request.onsuccess=()=>{db=request.result;db.onversionchange=()=>db.close();resolve(db);};request.onerror=()=>reject(request.error);request.onblocked=()=>reject(Error('Close other Table Notes tabs, then reload.'));});}
export function all(){return new Promise((resolve,reject)=>{const r=db.transaction('restaurants').objectStore('restaurants').getAll();r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});}
// Reviewed-import records and their notes share one transaction. Regular writes
// retain their existing one-store behavior and never replace unrelated settings.
function commitRows(rows,notes,mergeOnly=false,expected){return new Promise((resolve,reject)=>{
 validateCategoryNotes(notes);
 const tx=db.transaction(notes===undefined?'restaurants':['restaurants','settings'],'readwrite'),store=tx.objectStore('restaurants');
 const normalized=rows.map(row=>withVisitStatus({...row,city:canonicalCity(row.city),cuisine:canonicalCuisine(row.city,row.cuisine),rating:roundQuarter(row.rating)}));let result;
 if(mergeOnly){
  const current=store.getAll();current.onsuccess=()=>{try{
   // Use the existing reviewed-import identity, including entries in Trash,
   // within the same serialized transaction as the write.
   const identities=new Set(current.result.map(key));let added=0,duplicates=0;
   for(const row of normalized){const identity=key(row);if(identities.has(identity)){duplicates++;continue;}store.put(row);identities.add(identity);added++;}
   result={added,duplicates};
  }catch(error){try{tx.abort();}catch{}reject(error);}};
 }else if(expected!==undefined){
  const selected=store.get(normalized[0].id);selected.onsuccess=()=>{try{
   const current=selected.result;
   if(expected===null?current!==undefined:!current||stableRecord(current)!==stableRecord(expected))throw Object.assign(Error('This restaurant changed or was removed. Your draft has not been saved. Close this editor and reopen the restaurant before trying again.'),{code:'STALE_RECORD'});
   store.put(normalized[0]);
  }catch(error){try{tx.abort();}catch{}reject(error);}};
 }else for(const row of normalized)store.put(row);
 if(notes!==undefined){
  const settings=tx.objectStore('settings'),selected=settings.getAll();
  selected.onsuccess=()=>{try{
   const saved=selected.result,keys=new Set(saved.map(row=>row.key));
   for(const [path,value]of Object.entries(notes)){const key='category-note:'+path;if(!keys.has(key)){const row={key,value};settings.put(row);saved.push(row);keys.add(key);}}
   // Match the existing IndexedDB key order used by alias reconciliation.
   saved.sort((a,b)=>a.key<b.key?-1:a.key>b.key?1:0);
   copyCategoryNoteAliases(settings,saved);
  }catch(error){try{tx.abort();}catch{}reject(error);}};
 }
 tx.oncomplete=()=>{notebookChanged();resolve(result);};tx.onerror=()=>reject(tx.error||Error('Could not save changes.'));tx.onabort=()=>reject(tx.error||Error('Could not save changes.'));
});}

export function write(rows,notes){return commitRows(rows,notes);}
export function writeReviewedImport(rows,notes){return commitRows(rows,notes,true);}
export function writeIfCurrent(row,expected){return commitRows([row],undefined,false,expected);}

// Acknowledge only known delivery IDs; never write a stale whole-record copy.
export function markAssistantSeen(ids){return new Promise((resolve,reject)=>{
 const tx=db.transaction('restaurants','readwrite'),store=tx.objectStore('restaurants');
 for(const id of new Set(ids)){
  const selected=store.get(id);
  selected.onsuccess=()=>{const current=selected.result;if(current?.assistantNew)store.put({...current,assistantNew:false});};
 }
 tx.oncomplete=()=>{notebookChanged();resolve();};
 tx.onerror=()=>reject(tx.error||Error('Could not mark assistant entries as seen.'));
 tx.onabort=()=>reject(tx.error||Error('Could not mark assistant entries as seen.'));
});}

export function setting(key,value){return new Promise((resolve,reject)=>{const tx=db.transaction('settings',value===undefined?'readonly':'readwrite');const store=tx.objectStore('settings');const r=value===undefined?store.get(key):store.put({key,value});let result;r.onsuccess=()=>{result=r.result?.value;};tx.oncomplete=()=>{if(value!==undefined&&key.startsWith('category-note:'))notebookChanged();resolve(result);};tx.onerror=()=>reject(tx.error||Error('Could not save setting.'));tx.onabort=()=>reject(tx.error||Error('Could not save setting.'));});}

export function notebookBackup(){return new Promise((resolve,reject)=>{
 const tx=db.transaction(['restaurants','settings']),rows=tx.objectStore('restaurants').getAll(),settings=tx.objectStore('settings').getAll();
 tx.oncomplete=()=>resolve({format:'restaurant-log-backup',version:1,exportedAt:new Date().toISOString(),restaurants:rows.result,categoryNotes:Object.fromEntries(settings.result.filter(r=>r.key.startsWith('category-note:')).map(r=>[r.key.slice(14),r.value])),settings:Object.fromEntries(settings.result.filter(r=>r.key.startsWith('delivery:')||r.key.startsWith('category-alias-copied:')).map(r=>[r.key,r.value]))});
 tx.onerror=()=>reject(tx.error||Error('Could not read notebook backup.'));tx.onabort=()=>reject(tx.error||Error('Could not read notebook backup.'));
});}

// Exact on-device recovery is separate from the existing non-destructive merge import.
// Never overwrite sharing keys, connection settings, or successfully processed deliveries.
export function restoreNotebookVersion(packet){return new Promise((resolve,reject)=>{
 const tx=db.transaction(['restaurants','settings'],'readwrite'),records=tx.objectStore('restaurants'),settings=tx.objectStore('settings');
 const selected=settings.getAll();
 records.clear();
 for(const row of packet.restaurants)records.put(row);
 selected.onsuccess=()=>{
  for(const row of selected.result)if(row.key.startsWith('category-note:')||row.key.startsWith('category-alias-copied:'))settings.delete(row.key);
  for(const [k,v] of Object.entries(packet.categoryNotes))settings.put({key:'category-note:'+k,value:v});
  for(const [k,v] of Object.entries(packet.settings))settings.put({key:k,value:v});
 };
 tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error||Error('Auto restore did not complete.'));tx.onabort=()=>reject(tx.error||Error('Auto restore did not complete.'));
});}

export const SHARING_KEY='private-sharing-v1';
// Connection keys never leave this device in a backup or in a notebook snapshot.
export function sharingState(patch,expectedToken){return new Promise((resolve,reject)=>{
 const tx=db.transaction('settings',patch?'readwrite':'readonly'),store=tx.objectStore('settings'),read=store.get(SHARING_KEY);let result;
 read.onsuccess=()=>{result=read.result?.value||{};if(patch&&(expectedToken===undefined||result.token===expectedToken)){result={...result,...patch};store.put({key:SHARING_KEY,value:result});}};
 tx.oncomplete=()=>resolve(result);tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);
});}
export function sharingSnapshot(){return new Promise((resolve,reject)=>{
 const tx=db.transaction(['restaurants','settings'],'readwrite'),settings=tx.objectStore('settings'),rows=tx.objectStore('restaurants').getAll(),saved=settings.getAll();let result;
 saved.onsuccess=()=>{const state=saved.result.find(r=>r.key===SHARING_KEY)?.value;if(!state?.enabled||!state.token)return;const sequence=(state.sequence||0)+1;settings.put({key:SHARING_KEY,value:{...state,sequence}});result={state:{...state,sequence},snapshot:{format:'restaurant-private-copy',version:1,sequence,capturedAt:new Date().toISOString(),categoryNotes:Object.fromEntries(saved.result.filter(r=>r.key.startsWith('category-note:')).map(r=>[r.key.slice(14),r.value]))}};};
 tx.oncomplete=()=>{if(result)result.snapshot.restaurants=rows.result;resolve(result);};tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);
});}

// Restore in one transaction. Same-name records remain separate. An ID conflict
// preserves both versions under a repeatable alternate ID, without overwrites.
const normalizeRestoredAliases=row=>({...row,city:canonicalCity(row.city),cuisine:isBurgerCuisine(row.cuisine)?'Burgers':isItalianPizza(row.cuisine)?'Pizza':row.cuisine});
export async function restoreNotebook(packet){
 const incoming=await backupRecords(packet);
 const result=await new Promise((resolve,reject)=>{
  const tx=db.transaction(['restaurants','settings'],'readwrite'),records=tx.objectStore('restaurants'),settings=tx.objectStore('settings');
  const rows=records.getAll(),saved=settings.getAll();let added=0,kept=0,copies=0;
  rows.onsuccess=()=>{
   const current=new Map(rows.result.map(row=>[row.id,row]));
   for(const {row,conflictId} of incoming){
    const normalized=normalizeRestoredAliases(row);let next=normalized;const existing=current.get(row.id);
    if(existing){if(stableRecord(normalizeRestoredAliases(existing))===stableRecord(normalized)){kept++;continue;}next={...normalized,id:conflictId};if(current.has(conflictId)){kept++;continue;}copies++;}
    records.put(next);current.set(next.id,next);added++;
   }
  };
  saved.onsuccess=()=>{
   const current=new Map(saved.result.map(row=>[row.key,row.value]));
   for(const [key,value]of Object.entries(packet.settings))if(!current.has(key))settings.put({key,value});
   for(const [path,value]of Object.entries(packet.categoryNotes)){
    const key='category-note:'+path,existing=current.get(key);
    if(existing===undefined)settings.put({key,value});
    else if(typeof existing==='string'&&value&&!('\n\n'+existing+'\n\n').includes('\n\n'+value+'\n\n'))settings.put({key,value:existing?existing+'\n\n'+value:value});
   }
  };
  tx.oncomplete=()=>{notebookChanged();resolve({added,kept,copies,total:incoming.length});};tx.onerror=()=>reject(tx.error||Error('Backup restore failed; nothing was replaced.'));tx.onabort=()=>reject(tx.error||Error('Backup restore failed; nothing was replaced.'));
 });
 try{await reconcilePochaCategories();}catch(error){return {...result,labelWarning:error?.message||'Category labels could not be updated.'};}
 return result;
}


// Records and receipt commit together; readwrite serialization prevents cross-tab duplicates.
export function mergeDelivery(id,incoming,updateRatings=false,mergePizza=true){return new Promise((resolve,reject)=>{
 const tx=db.transaction(['restaurants','settings'],'readwrite'),records=tx.objectStore('restaurants'),settings=tx.objectStore('settings');let count=0;
 const receipt=settings.get('delivery:'+id);receipt.onsuccess=()=>{if(receipt.result)return;const current=records.getAll();current.onsuccess=()=>{try{
  const plan=planImport(current.result,incoming),now=new Date().toISOString();
  for(const row of plan.add)records.put({...row,id:crypto.randomUUID(),createdAt:now,updatedAt:now,assistantNew:true});
  const updates=new Map(incoming.map(row=>[key(row),row]));
  for(const row of current.result){
   if(row.deletedAt)continue;
   const update=updates.get(key(row));if(!update)continue;
   const pizza=mergePizza&&canonicalCuisine(row.city,row.cuisine)==='Pizza',explicitVisit=mergePizza&&hasExplicitVisit(update);
   // Exact name/city/cuisine/address only: never guess which branch to update.
   // Unrated lists never demote visited Pizza.
   const rated=update.rating!==null&&update.rating!==undefined&&update.rating!=='';
   if(!pizza&&!updateRatings&&!explicitVisit)continue;
   const oldNotes=row.notes||'',newNotes=update.notes||'';
   const append=(pizza||explicitVisit)&&newNotes&&!('\n\n'+oldNotes+'\n\n').includes('\n\n'+newNotes+'\n\n');
   records.put(withVisitStatus({...row,cuisine:canonicalCuisine(row.city,row.cuisine),
    rating:pizza||explicitVisit?(rated?update.rating:row.rating):update.rating,
    ...(explicitVisit?{tags:[...(row.tags||[]).filter(t=>norm(t)!==norm(VISITED_UNRATED)),VISITED_UNRATED]}:{}),
    ...(append?{notes:oldNotes?oldNotes+'\n\n'+newNotes:newNotes}:{}),updatedAt:now}));
  }
  count=plan.add.length;settings.put({key:'delivery:'+id,value:true});
 }catch{tx.abort();}};};
 tx.oncomplete=()=>{notebookChanged();resolve(count);};tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||Error('Could not save inbox entries.'));
});}

export function updateMichelin(id,michelinStars){return new Promise((resolve,reject)=>{
 const tx=db.transaction('restaurants','readwrite'),store=tx.objectStore('restaurants'),request=store.get(id);
 request.onsuccess=()=>{if(request.result)store.put({...request.result,michelinStars,updatedAt:new Date().toISOString()});};
 tx.oncomplete=()=>{notebookChanged();resolve();};tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||Error('Could not save Michelin selection.'));
});}

export function updateLocation(id,latitude,longitude,expected){return new Promise((resolve,reject)=>{
 const tx=db.transaction('restaurants','readwrite'),store=tx.objectStore('restaurants'),request=store.get(id);
 request.onsuccess=()=>{if(request.result&&!request.result.deletedAt&&(!expected||['name','city','address'].every(f=>request.result[f]===expected[f])))store.put({...request.result,latitude,longitude,updatedAt:new Date().toISOString()});};
 tx.oncomplete=()=>{notebookChanged();resolve();};tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||Error('Could not save location.'));
});}

// One local transaction rounds legacy ratings without changing notes, locations, or trash.
export function roundStoredRatings(){return new Promise((resolve,reject)=>{
 const tx=db.transaction('restaurants','readwrite'),store=tx.objectStore('restaurants'),request=store.getAll();
 request.onsuccess=()=>{for(const row of request.result){if(typeof row.rating!=='number'||!Number.isFinite(row.rating))continue;const rounded=roundQuarter(row.rating);if(rounded!==row.rating)store.put({...row,rating:rounded});}};
 tx.oncomplete=()=>{notebookChanged();resolve();};tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||Error('Could not round saved ratings.'));
});}

// Reconcile every saved entry locally, including legacy imports and Trash.
export function reconcileVisitStatus(){return new Promise((resolve,reject)=>{
 const tx=db.transaction('restaurants','readwrite'),store=tx.objectStore('restaurants'),request=store.getAll();
 request.onsuccess=()=>{for(const row of request.result){const next=withVisitStatus(row);if(JSON.stringify(next.tags)!==JSON.stringify(row.tags))store.put(next);}};
 tx.oncomplete=()=>{notebookChanged();resolve();};tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||Error('Could not update To try entries.'));
});}

// Reconcile city and cuisine aliases, including Trash. Never merge or delete restaurant records,
// even when two entries would now have the same import key.
export function reconcilePochaCategories(){return new Promise((resolve,reject)=>{
 const tx=db.transaction(['restaurants','settings'],'readwrite'),records=tx.objectStore('restaurants'),settings=tx.objectStore('settings');
 const rows=records.getAll();rows.onsuccess=()=>{for(const row of rows.result){const city=canonicalCity(row.city),cuisine=canonicalCuisine(city,row.cuisine);if(city!==row.city||cuisine!==row.cuisine)records.put({...row,city,cuisine});}};
 const notes=settings.getAll();notes.onsuccess=()=>copyCategoryNoteAliases(settings,notes.result);
 tx.oncomplete=()=>{notebookChanged();resolve();};tx.onerror=()=>reject(tx.error||Error('Could not update saved city and category labels.'));tx.onabort=()=>reject(tx.error||Error('Could not update saved city and category labels.'));
});}

export function categoryNotes(){return new Promise((resolve,reject)=>{const r=db.transaction('settings').objectStore('settings').getAll();r.onsuccess=()=>resolve(Object.fromEntries(r.result.filter(r=>r.key.startsWith('category-note:')).map(r=>[r.key.slice(14),r.value])));r.onerror=()=>reject(r.error);});}
export function restoreCategoryNotes(notes){
 if(notes===undefined)return Promise.resolve();
 validateCategoryNotes(notes);
 return new Promise((resolve,reject)=>{const tx=db.transaction('settings','readwrite'),store=tx.objectStore('settings');for(const [key,value]of Object.entries(notes)){const k='category-note:'+key,r=store.get(k);r.onsuccess=()=>{if(!r.result)store.put({key:k,value});};}tx.oncomplete=()=>{notebookChanged();resolve();};tx.onerror=()=>reject(tx.error||Error('Could not restore category notes.'));tx.onabort=()=>reject(tx.error||Error('Could not restore category notes.'));}).then(reconcilePochaCategories);
}
