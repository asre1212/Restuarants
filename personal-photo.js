import {all} from './db.js';

// Private, device-only pictures. The notebook and automatic thumbnails have
// independent databases and cannot include these blobs in sync or exports.
let connection;
async function local(action, id, blob) {
  connection ||= new Promise((resolve,reject)=>{
    const request = indexedDB.open('restaurant-personal-photos-v1',1);
    request.onupgradeneeded = () => request.result.createObjectStore('photos');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const db = await connection;
  return new Promise((resolve,reject)=>{
    const tx = db.transaction('photos',action==='write'?'readwrite':'readonly');
    const store = tx.objectStore('photos');
    const request = action === 'list' ? store.getAllKeys() : action === 'read' ? store.get(id) :
      blob ? store.put(blob,id) : store.delete(id);
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error);
  });
}

async function resize(file) {
  if (!file.size || file.size > 24000000 ||
      !/^image\/(jpeg|png|webp|heic|heif|avif)$/i.test(file.type)) throw Error('Unsupported image');
  const image = new Image();
  const url = URL.createObjectURL(file);
  try {
    image.src = url;
    await image.decode();
    const w = image.naturalWidth, h = image.naturalHeight;
    if (!w || !h || w*h > 50000000) throw Error('Invalid size');
    // Centre crop to the gallery ratio and strip EXIF, including GPS.
    const width = Math.min(w,h*1.6), height = width/1.6;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1,Math.min(960,Math.round(width)));
    canvas.height = Math.max(1,Math.round(canvas.width/1.6));
    const ctx = canvas.getContext('2d',{alpha:false});
    ctx.drawImage(image,(w-width)/2,(h-height)/2,width,height,0,0,canvas.width,canvas.height);
    const blob = await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.82));
    if (!blob || blob.size > 900000) throw Error('Could not compress');
    return blob;
  } finally { URL.revokeObjectURL(url); }
}

// Packs contain no restaurant fields. Match against this notebook only, using
// exact IDs and branch details. Ratings and notes never participate.
async function fingerprint(row) {
  const fields = [row.id,row.name,row.city,row.country || '',row.address || ''];
  const digest = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(fields)));
  return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
}

async function thumbnail(encoded) {
  if (typeof encoded !== 'string' || !encoded.length || encoded.length > 1200000) throw Error();
  const bytes = Uint8Array.from(atob(encoded),c=>c.charCodeAt(0));
  const view = new DataView(bytes.buffer);
  if (view.getUint16(0)!==0xffd8 || view.getUint16(bytes.length-2)!==0xffd9) throw Error();
  // Accept only bounded baseline thumbnails. Reject EXIF, comments, other
  // application markers and embedded thumbnails. Preserve the original aspect.
  let pos = 2, width, height;
  while (view.getUint16(pos)!==0xffda) {
    const marker = view.getUint16(pos), size = view.getUint16(pos+2);
    if (size < 2 || ![0xffe0,0xffdb,0xffc0,0xffc4,0xffdd].includes(marker)) throw Error();
    if (marker===0xffe0 && (size!==16 || view.getUint32(pos+4)!==0x4a464946)) throw Error();
    if (marker===0xffc0) {
      if (width || size<8) throw Error();
      width = view.getUint16(pos+7);
      height = view.getUint16(pos+5);
    }
    pos += size+2;
  }
  if (!width || !height || width>1600 || height>1600) throw Error();
  const blob = new Blob([bytes],{type:'image/jpeg'});
  const image = new Image(), url = URL.createObjectURL(blob);
  try {
    image.src = url;
    await image.decode();
    if (image.naturalWidth!==width || image.naturalHeight!==height) throw Error();
  } finally { image.removeAttribute('src'); URL.revokeObjectURL(url); }
  return blob;
}

async function preparePack(file, status) {
  if (!file.size || file.size > 32000000) throw Error();
  const pack = JSON.parse(await file.text());
  if (pack?.format!=='restaurant-photos' || pack.version!==1 ||
      !Array.isArray(pack.photos) || !pack.photos.length || pack.photos.length>600) throw Error();
  const targets = new Map();
  let checked = 0;
  for (const photo of pack.photos) {
    if (!Array.isArray(photo.targets) || !photo.targets.length || photo.targets.length>10) throw Error();
    // Decode one thumbnail at a time. Release the processed base64 data
    // and yield periodically so long imports can paint progress on phones.
    const blob = await thumbnail(photo.jpeg);
    photo.jpeg = null;
    if (++checked % 25 === 0) {
      status.textContent = 'Checking photos… '+checked+' of '+pack.photos.length;
      await new Promise(resolve=>setTimeout(resolve,0));
    }
    for (const key of photo.targets) {
      if (typeof key!=='string' || !/^[a-f0-9]{64}$/.test(key) || targets.has(key)) throw Error();
      targets.set(key,blob);
    }
  }
  return targets;
}

async function addMissing(targets) {
  const pending = new Map();
  const rows = (await all()).filter(row=>!row.deletedAt);
  // Keep work bounded even for a large collection.
  for (let i=0;i<rows.length;i+=64) {
    await Promise.all(rows.slice(i,i+64).map(async row=>{
      const blob = targets.get(await fingerprint(row));
      if (blob) pending.set(row.id,blob);
    }));
  }
  const db = await connection;
  return new Promise((resolve,reject)=>{
    const tx = db.transaction('photos','readwrite'), store = tx.objectStore('photos');
    const added = [], kept = [];
    tx.oncomplete = () => resolve({added,kept,skipped:targets.size-pending.size});
    tx.onabort = () => reject(tx.error);
    // Check and add in the same transaction, including concurrent tab edits.
    for (const [id,blob] of pending) {
      const request = store.getKey(id);
      request.onsuccess = () => {
        if (request.result !== undefined) kept.push(id);
        else { store.add(blob,id); added.push(id); }
      };
    }
  });
}

function connectImporter(ready,ids,changed) {
  const input = document.getElementById('photo-pack');
  const button = document.getElementById('import-photos');
  const status = document.getElementById('import-photo-status');
  button.onclick = () => input.click();
  input.onchange = async () => {
    const file = input.files[0];
    input.value = '';
    if (!file || button.disabled) return;
    button.disabled = true;
    status.textContent = 'Checking photo pack…';
    try {
      let targets;
      try { targets = await preparePack(file,status); }
      catch {
        status.textContent = 'Choose a valid restaurant photo pack (.json), up to 32 MB. No changes made.';
        return;
      }
      await ready;
      const {added,kept,skipped} = await addMissing(targets);
      status.textContent = added.length+(added.length===1?' entry':' entries')+' updated · '+
        kept.length+(kept.length===1?' existing photo':' existing photos')+' kept · '+skipped+' unmatched or changed';
      for (const id of [...added,...kept]) {
        ids.add(id);
        changed(id);
      }
    } catch {
      status.textContent = 'Could not save photos. Check device storage and try again.';
    } finally { button.disabled = false; }
  };
}

export function personalPhotos(changed) {
  const ids = new Set();
  const ready = local('list').then(keys=>keys.forEach(key=>ids.add(key))).catch(()=>{});
  connectImporter(ready,ids,changed);
  function editor(host,id) {
    const box = document.createElement('details');
    box.className = 'personal-photo';
    const summary = document.createElement('summary');
    const hint = document.createElement('p');
    hint.textContent = 'Choose a photo you own or have permission to use. A cropped copy stays in this browser only. Clearing site data can erase it. Keep your original. Photos are excluded from backups and sharing.';
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/jpeg,image/png,image/webp,image/heic,image/heif,image/avif';
    input.hidden = true;
    const choose = document.createElement('button'), remove = document.createElement('button');
    choose.type = remove.type = 'button';
    remove.textContent = 'Remove photo';
    const status = document.createElement('p');
    status.setAttribute('role','status');
    const update = () => {
      summary.textContent = ids.has(id) ? 'My photo · On this device' : 'Add photo';
      choose.textContent = ids.has(id) ? 'Replace photo' : 'Choose photo';
      remove.hidden = !ids.has(id);
    };
    async function save(file) {
      choose.disabled = remove.disabled = true;
      status.textContent = file ? 'Preparing photo…' : 'Removing…';
      try {
        const blob = file && await resize(file);
        await local('write',id,blob);
        if (blob) ids.add(id);
        else ids.delete(id);
        changed(id);
        update();
        status.textContent = blob ? 'Photo saved on this device.' : 'Personal photo removed.';
      } catch {
        status.textContent = file ? 'Could not save. Try a smaller JPEG or PNG and check device storage.' : 'Could not remove the photo.';
      } finally { choose.disabled = remove.disabled = false; }
    }
    choose.onclick = () => input.click();
    input.onchange = () => {
      const file = input.files[0];
      input.value = '';
      if (file) save(file);
    };
    remove.onclick = () => save(null);
    box.append(summary,hint,input,choose,remove,status);
    host.append(box);
    update();
    ready.then(update);
  }
  return {ready,editor,has:id=>ids.has(id),read:id=>local('read',id)};
}
