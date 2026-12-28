import {personalPhotos} from './personal-photo.js';
import {identity, nearBranch, lookup, PHOTO_TTL, MISS_TTL, PHOTO_LIMIT} from './venue-source.js';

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
    const tx = db.transaction(storeName,['read','summary'].includes(action) ? 'readonly' : 'readwrite');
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
        if (action === 'summary') {
          result = rows.map(({key,expires,photo,revision})=>[key,{expires,
            state:photo?'found':photo===null?'missing':'failed',revision}]);
          return;
        }
        if (action === 'retry') {
          for (const row of rows) if (!row.photo) store.delete(row.key);
          return;
        }
        if (action !== 'save' || value.photo?.blob.size > PHOTO_LIMIT) return;
        // Missing images must never push usable offline photos out.
        let bytes = value.photo?.blob.size || 0, count = value.photo ? 1 : 0;
        let misses = value.photo ? 0 : 1;
        for (const row of rows.reverse()) {
          if (row.key === value.key) continue;
          if (!row.photo) {
            if (++misses > 1500) store.delete(row.key);
            continue;
          }
          const size = row.photo.blob.size;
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
    if (photo.local) {
      target.frame.append(image);
      return;
    }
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
  const progress = $('photo-progress');
  const targets = new Map(), results = new Map();
  const personal = personalPhotos(id=>{
    for (const t of targets.values()) if (t.id === id) {
      hide(t);
      hydrate(t);
    }
    schedule();
  });
  const revision = 2;
  let venues = new Map(), skipped = 0, generation = 0, running, timer, next = 0;
  let ready = false, storageError = false;
  try { toggle.checked = localStorage.getItem(preference) !== 'off'; }
  catch { toggle.checked = false; }

  function current(key) {
    const row = results.get(key);
    return row && row.expires > Date.now() ? row.state : null;
  }

  function report() {
    if (!toggle.checked) {
      progress.textContent = 'Automatic checks off · Personal photos still appear.';
      return;
    }
    if (!ready) {
      progress.textContent = 'Checking saved photos…';
      return;
    }
    const totals = {found:0,missing:0,failed:0};
    let personalCount = 0;
    for (const [key,venue] of venues) {
      if (personal.has(venue.id)) { personalCount++; continue; }
      const state = current(key);
      if (state) totals[state]++;
    }
    const checked = totals.found + totals.missing + totals.failed;
    const total = venues.size - personalCount, remaining = total - checked;
    const phase = navigator.onLine === false ? 'Offline · Checks paused' :
      !total ? 'No eligible restaurants' :
      remaining ? (running ? 'Checking photos' : 'Waiting to check') : 'Checks complete';
    const lines = [phase, checked+' of '+total+' checked', totals.found+' found',
      totals.missing+' without a verified photo', remaining+' remaining'];
    if (personalCount) lines.push(personalCount+' personal');
    if (totals.failed) lines.push(totals.failed+' unavailable · Will retry');
    if (skipped) lines.push(skipped+' skipped (duplicate or incomplete details)');
    if (storageError) lines.push('Photo storage unavailable');
    progress.textContent = lines.join(' · ');
  }

  function display(key,photo) {
    for (const t of targets.values()) if (t.venue?.key === key && t.visible && !personal.has(t.id) && nearBranch(t.venue,photo.branch)) show(t,photo);
  }

  async function hydrate(t) {
    if (!t.visible || t.image) return;
    await personal.ready;
    if (personal.has(t.id)) {
      try {
        const blob = await personal.read(t.id);
        if (blob && t.visible && personal.has(t.id)) show(t,{local:true,blob});
      } catch { /* Keep the sketch if local storage is unavailable. */ }
      return;
    }
    if (!toggle.checked || !t.venue) return;
    const {key} = t.venue, token = generation;
    try {
      const row = await cache('read',key);
      if (token !== generation || !t.visible || !t.frame.isConnected) return;
      if (!personal.has(t.id) && row?.photo && nearBranch(t.venue,row.photo.branch) && (row.expires > Date.now() || !navigator.onLine)) show(t,row.photo);
      else if (!row && current(key)==='found') results.delete(key);
    } catch { storageError = true; }
    schedule();
  }

  // Use one queue across redraws. Only public venue identities are retained.
  // Work on the selected card first, then visible cards, then older entries.
  function pick() {
    let visible;
    for (const t of targets.values()) {
      if (!t.venue || personal.has(t.id) || !t.visible || !t.frame.isConnected || current(t.venue.key)) continue;
      if (t.detail) return t.venue;
      visible ||= t.venue;
    }
    if (visible) return visible;
    for (const venue of venues.values()) if (!personal.has(venue.id) && !current(venue.key)) return venue;
  }

  function schedule() {
    clearTimeout(timer);
    report();
    if (!ready || running || document.hidden || !toggle.checked || !navigator.onLine || !venues.size) return;
    const now = Date.now();
    let delay = Math.max(650,next-now);
    if (!pick()) {
      // Wake when a negative result or temporary failure becomes eligible.
      delay = 3600000;
      for (const [key,venue] of venues) if (!personal.has(venue.id)) delay = Math.min(delay,results.get(key).expires-now);
    }
    timer = setTimeout(run,Math.max(650,delay));
  }

  async function run() {
    if (!toggle.checked || document.hidden || !navigator.onLine || running) return;
    const venue = pick();
    if (!venue) return schedule();
    const {key} = venue, token = generation;
    const controller = new AbortController();
    running = {key,controller};
    report();
    const timeout = setTimeout(()=>controller.abort(),60000);
    let photo, ttl = MISS_TTL;
    try {
      photo = await lookup(venue,controller.signal);
      if (photo) ttl = PHOTO_TTL;
    } catch (error) {
      ttl = 15*60000;
      if (error.retry) next = Date.now()+Math.min(error.retry,86400)*1000;
    } finally { clearTimeout(timeout); }
    if (generation === token && venues.has(key) && (navigator.onLine || photo)) {
      if (photo) display(key,photo);
      const created = Date.now(), expires = created+ttl;
      results.set(key,{expires,state:photo?'found':photo===null?'missing':'failed'});
      try {
        // Preserve an expired offline image through a temporary network failure.
        if (photo !== undefined || !(await cache('read',key))?.photo) {
          if (generation === token) await cache('save',{key,created,expires,photo,revision});
        }
      } catch { storageError = true; }
    }
    running = null;
    next = Math.max(next,Date.now()+5000);
    schedule();
  }

  const observer = window.IntersectionObserver && new IntersectionObserver(entries=>{
    for (const entry of entries) {
      const t = targets.get(entry.target);
      if (!t) continue;
      t.visible = entry.isIntersecting;
      if (t.visible) hydrate(t);
      else hide(t);
    }
  });
  function refresh() {
    for (const t of targets.values()) if (t.visible) hydrate(t);
    schedule();
  }
  async function load() {
    const token = generation;
    try {
      const records = await cache('summary');
      if (generation !== token) return;
      results.clear();
      for (const [key,row] of records) {
        // Recheck misses from the old matching algorithm, retain its photos.
        if (row.state === 'found' || row.revision === revision) results.set(key,row);
      }
    } catch { storageError = true; }
    if (generation !== token) return;
    await personal.ready;
    if (generation !== token) return;
    ready = true;
    refresh();
  }
  window.addEventListener('online',refresh);
  window.addEventListener('offline',refresh);
  document.addEventListener('visibilitychange',schedule);
  function stop() {
    generation++;
    running?.controller.abort();
    clearTimeout(timer);
    ready = false;
    for (const t of targets.values()) if (!personal.has(t.id)) hide(t);
    report();
  }
  function change() {
    stop();
    try {
      localStorage.setItem(preference,toggle.checked?'on':'off');
      status.textContent = '';
    } catch { status.textContent = 'This setting could not be saved.'; }
    if (toggle.checked) load();
  }
  toggle.onchange = change;
  window.addEventListener('storage',event=>{
    if (event.key === preference) {
      toggle.checked = event.newValue !== 'off';
      stop();
      if (toggle.checked) load();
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
      for (const [key,row] of results) if (row.state !== 'found') results.delete(key);
      refresh();
      status.textContent = 'Missing photos queued. Unmatched venues keep their sketches.';
    } catch { status.textContent = 'Photo storage unavailable.'; }
  };
  if (toggle.checked) load();
  let indexedRows;
  return {
    reset(rows) {
      observer?.disconnect();
      targets.clear();
      // A text query changes visible targets, not the local venue inventory.
      if (rows === indexedRows) return;
      indexedRows = rows;
      venues = new Map();
      const duplicate = new Set();
      for (const row of rows) {
        const venue = identity(row);
        if (!venue) continue;
        if (venues.has(venue.key)) duplicate.add(venue.key);
        venues.set(venue.key,{...venue,id:row.id});
      }
      for (const key of duplicate) venues.delete(key);
      skipped = rows.length - venues.size;
      schedule();
    },
    watch(frame,host,row,detail=false) {
      if (detail) personal.editor(host,row.id);
      if (!observer) return;
      if (detail) for (const [el,t] of targets) if (t.detail) {
        observer.unobserve(el);
        targets.delete(el);
      }
      const venue = identity(row);
      targets.set(frame,{frame,host,id:row.id,venue:venues.get(venue?.key),detail});
      observer.observe(frame);
    }
  };
}
