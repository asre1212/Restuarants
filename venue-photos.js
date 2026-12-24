import {identity, lookup, PHOTO_TTL, MISS_TTL, PHOTO_LIMIT} from './venue-source.js';

const preference = 'restaurants.photos.v1';
const storeName = 'thumbnails';
let connection;
function database() {
  return connection ||= new Promise((resolve,reject)=>{
    const request = indexedDB.open('restaurant-venue-photos-v1',1);
    request.onupgradeneeded = () => request.result.createObjectStore(storeName,{keyPath:'key'});
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

// Independent, disposable storage. Never open a transaction on the notebook.
export async function cache(action, value) {
  const db = await database();
  return new Promise((resolve,reject)=>{
    const tx = db.transaction(storeName,action === 'read' ? 'readonly' : 'readwrite');
    const store = tx.objectStore(storeName);
    let result;
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(tx.error);
    if (action === 'read') {
      const request = store.get(value);
      request.onsuccess = () => { result = request.result; };
    } else if (action === 'clear') store.clear();
    else {
      const request = store.getAll();
      request.onsuccess = () => {
        const rows = request.result.sort((a,b)=>a.created-b.created);
        if (action === 'retry') {
          for (const row of rows) if (!row.photo) store.delete(row.key);
          return;
        }
        if (action !== 'save' || value.photo?.blob.size > PHOTO_LIMIT) return;
        let bytes = value.photo?.blob.size || 0, count = 1;
        for (const row of rows.reverse()) {
          if (row.key === value.key) continue;
          const size = row.photo?.blob.size || 0;
          if (count >= 80 || bytes+size > 12000000) store.delete(row.key);
          else { bytes += size; count++; }
        }
        store.put(value);
      };
    }
  });
}

function hide(t) {
  t.image?.remove();
  t.credit?.remove();
  t.image = t.credit = null;
}

function show(target,photo) {
  if (target.image) return;
  const image = new Image();
  image.alt = '';
  image.className = 'venue-image';
  const url = URL.createObjectURL(photo.blob);
  target.image = image;
  image.onload = () => {
    URL.revokeObjectURL(url);
    if (target.image !== image || !target.frame.isConnected) return;
    const link = (label,href) => {
      const a = document.createElement('a');
      a.textContent = label;
      a.href = href;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      return a;
    };
    const credit = document.createElement('small');
    credit.className = 'venue-credit';
    credit.append(link(target.detail ? photo.file : 'Photo',photo.source),
      ' · '+photo.creator+' · ',link(photo.label,photo.license));
    if (target.detail) credit.append(' · Wikimedia Commons thumbnail');
    target.credit = credit;
    target.frame.append(image);
    target.host.append(credit);
  };
  image.onerror = () => { URL.revokeObjectURL(url); target.image = null; };
  image.src = url;
}

export function createVenuePhotos($) {
  const toggle = $('venue-photos'), status = $('photo-status');
  const targets = new Map(), queue = new Map();
  let duplicate = new Set(), generation = 0, running, timer, next = 0;
  try { toggle.checked = localStorage.getItem(preference) !== 'off'; }
  catch { toggle.checked = false; }

  function visible(key) {
    return [...targets.values()].some(t=>t.visible && t.frame.isConnected && t.venue.key === key);
  }
  function display(key,photo) {
    for (const t of targets.values()) if (t.venue.key === key && t.visible) show(t,photo);
  }
  async function prepare(t) {
    if (!toggle.checked || !t.visible || t.image) return;
    const {key} = t.venue, token = generation;
    let row;
    try { row = await cache('read',key); } catch { return; }
    if (token !== generation || !visible(key)) return;
    if (row?.photo && (row.expires > Date.now() || !navigator.onLine)) display(key,row.photo);
    if (row?.expires > Date.now() || navigator.onLine === false || running?.key === key) return;
    queue.set(key,t.venue);
    schedule();
  }
  function schedule() {
    if (!queue.size || running || timer || document.hidden || !toggle.checked) return;
    timer = setTimeout(run,Math.max(350,next-Date.now()));
  }
  async function run() {
    timer = null;
    if (!toggle.checked || document.hidden || navigator.onLine === false) return;
    for (const key of queue.keys()) if (!visible(key)) queue.delete(key);
    const detail = [...targets.values()].find(t=>t.detail && t.visible && queue.has(t.venue.key));
    const key = detail?.venue.key || queue.keys().next().value;
    if (!key) return;
    const venue = queue.get(key), token = generation;
    queue.delete(key);
    const controller = new AbortController();
    running = {key,controller};
    const timeout = setTimeout(()=>controller.abort(),30000);
    let photo, ttl = MISS_TTL;
    try {
      photo = await lookup(venue,controller.signal);
      if (photo) ttl = PHOTO_TTL;
    } catch (error) {
      ttl = 15*60000;
      if (error.retry) next = Date.now()+Math.min(error.retry,86400)*1000;
    } finally { clearTimeout(timeout); }
    if (generation === token) {
      if (photo) display(key,photo);
      // A failed refresh must not destroy a previously usable offline photo.
      if (photo !== undefined) {
        const created = Date.now();
        try { await cache('save',{key,created,expires:created+ttl,photo}); }
        catch { status.textContent = 'Could not save photos. Check available device storage.'; }
      } else {
        try {
          const old = await cache('read',key);
          if (!old?.photo && generation === token && navigator.onLine)
            await cache('save',{key,created:Date.now(),expires:Date.now()+ttl});
        } catch { /* Storage is optional. */ }
      }
    }
    running = null;
    next = Math.max(next,Date.now()+1500);
    schedule();
  }
  const observer = window.IntersectionObserver && new IntersectionObserver(entries=>{
    for (const entry of entries) {
      const t = targets.get(entry.target);
      if (!t) continue;
      t.visible = entry.isIntersecting;
      if (t.visible) prepare(t);
      else hide(t);
    }
  });
  function refresh() { for (const t of targets.values()) prepare(t); }
  window.addEventListener('online',refresh);
  document.addEventListener('visibilitychange',schedule);
  function stop() {
    generation++;
    running?.controller.abort();
    queue.clear();
    for (const t of targets.values()) hide(t);
  }
  function change() {
    stop();
    try {
      localStorage.setItem(preference,toggle.checked?'on':'off');
      status.textContent = toggle.checked ? 'Automatic photos on.' : 'Showing sketches only.';
    } catch { status.textContent = 'This setting could not be saved.'; }
    refresh();
  }
  toggle.onchange = change;
  window.addEventListener('storage',event=>{
    if (event.key === preference) {
      toggle.checked = event.newValue !== 'off';
      stop();
      refresh();
    }
  });
  $('clear-photos').onclick = async () => {
    toggle.checked = false;
    change();
    try {
      await cache('clear');
      status.textContent = 'Photo cache cleared. Automatic photos off.';
    } catch { status.textContent = 'Unable to clear the photo cache.'; }
  };
  $('retry-photos').onclick = async () => {
    if (!toggle.checked || !navigator.onLine) {
      status.textContent = 'Turn on photos and connect to the internet to retry.';
      return;
    }
    try {
      await cache('retry');
      refresh();
      status.textContent = 'Checking visible entries again. Unmatched venues keep their sketches.';
    } catch { status.textContent = 'Photo storage unavailable.'; }
  };
  return {
    reset(rows) {
      observer?.disconnect();
      targets.clear();
      queue.clear();
      duplicate = new Set();
      const seen = new Set();
      for (const row of rows) {
        const key = identity(row)?.key;
        if (seen.has(key)) duplicate.add(key);
        seen.add(key);
      }
    },
    watch(frame,host,row,detail=false) {
      if (!observer) return;
      if (detail) for (const [el,t] of targets) if (t.detail) {
        observer.unobserve(el);
        targets.delete(el);
      }
      const venue = identity(row);
      if (!venue || duplicate.has(venue.key)) return;
      targets.set(frame,{frame,host,venue,detail});
      observer.observe(frame);
    }
  };
}
