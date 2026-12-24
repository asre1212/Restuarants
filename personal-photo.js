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

export function personalPhotos(changed) {
  const ids = new Set();
  const ready = local('list').then(keys=>keys.forEach(key=>ids.add(key))).catch(()=>{});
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
