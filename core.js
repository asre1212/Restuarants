export const VERSION = 1;
export const roundQuarter = rating => rating == null ? null : Math.round(rating * 4) / 4;
export const norm = value => String(value ?? '').normalize('NFKC').trim().toLocaleLowerCase();
export const canonicalCity = city => norm(city)==='nyc'?'NYC':city;
export const isNYC = city => ['nyc','new york','new york city'].includes(norm(city));
export const isKoreanPocha = cuisine => /^korean\s*(?:[-–—/·›>]|::)\s*pocha$/i.test(String(cuisine ?? '').trim());
export const isItalianPizza = cuisine => /^italian\s*(?:[-–—/·›>,]|::)\s*pizza$/i.test(String(cuisine ?? '').trim());
export const isBurgerCuisine = cuisine => ['burger','burgers'].includes(norm(cuisine));
export const canonicalCuisine = (city,cuisine) => isItalianPizza(cuisine)?'Pizza':isBurgerCuisine(cuisine)?'Burgers':isNYC(city)&&isKoreanPocha(cuisine)?'Korean / Pocha':cuisine;
export const key = r => [r.name,r.city,canonicalCuisine(r.city,r.cuisine),r.address].map(norm).join('\u0000');
// This durable marker survives older worker sanitizers, which strip plain Visited.
export const VISITED_UNRATED = 'Visited (unrated)';
export const hasExplicitVisit = row => (row.tags||[]).some(tag=>norm(tag)===norm(VISITED_UNRATED));
export const isToTry = row => row.rating == null&&!hasExplicitVisit(row);


// Only recognized city names receive a default country. Explicit country wins;
// unfamiliar/ambiguous cities remain visible in both regional collections.
export const canonicalCountry = value => {
 const text=String(value??'').trim(),aliases={us:'United States',usa:'United States','u.s.':'United States','u.s.a.':'United States','united states of america':'United States',uk:'United Kingdom','u.k.':'United Kingdom',england:'United Kingdom',scotland:'United Kingdom',wales:'United Kingdom',korea:'South Korea','republic of korea':'South Korea'};
 return aliases[norm(text)]||text.toLocaleLowerCase().replace(/\b\p{L}/gu,c=>c.toLocaleUpperCase());
};
const countryCities={
 'United States':['Cleveland','Strongsville','Parma','Lakewood','Rocky River','Westlake','North Royalton','Berea','Beachwood','Shaker Heights','Cleveland Heights','Tremont','NYC','New York','New York City','Manhattan','Brooklyn','Queens','Chicago','Napa','Napa Valley','Yountville','St. Helena','Saint Helena','Oakville','Rutherford','Calistoga','Sonoma','San Francisco','Los Angeles','San Diego','Boston','Seattle','Portland, OR','Portland, ME','Miami','Las Vegas','Austin','Dallas','Houston','Washington DC','Washington, DC','Philadelphia','Atlanta','Detroit','Columbus','Cincinnati','Pittsburgh','St. Louis','Saint Louis','New Orleans','Honolulu','Denver'],
 'United Kingdom':['London','Edinburgh','Glasgow'], 'France':['Paris','Eze','Èze','Nice','Lyon','Bordeaux','Cannes','Saint-Jean-Cap-Ferrat'],
 'Monaco':['Monaco','Monte Carlo','Monte-Carlo'], 'Japan':['Tokyo','Kyoto','Osaka'], 'South Korea':['Seoul','Busan'],
 'Italy':['Rome','Roma','Florence','Firenze','Milan','Milano','Venice','Venezia'], 'Spain':['Madrid','Barcelona','San Sebastián','San Sebastian'],
 'Canada':['Toronto','Vancouver','Montreal','Montréal','Quebec City'], 'Germany':['Berlin','Munich','Frankfurt'],
 'Portugal':['Lisbon','Porto'], 'Netherlands':['Amsterdam'], 'Greece':['Athens'], 'Singapore':['Singapore'], 'Thailand':['Bangkok']
};
const cityCountries=new Map(Object.entries(countryCities).flatMap(([country,cities])=>cities.map(city=>[norm(city),country])));
export function restaurantCountry(row){return row.country?canonicalCountry(row.country):cityCountries.get(norm(row.city))||'';}
export function regionRows(rows,region){return rows.filter(row=>{const country=restaurantCountry(row);return region==='michelin'?row.michelinStars>0:!country||(region==='us'?country==='United States':country!=='United States');});}

// A readable, device-local snapshot, not a restore format. Do not clean or round
// here: exports retain the exact saved rating and original tasting-note text.
export function readableNotebook(rows, categoryNotes = {}, exportedAt = new Date().toISOString()) {
  const active = rows.filter(row => !row.deletedAt).slice().sort((a,b) =>
    String(a.city ?? '').localeCompare(String(b.city ?? '')) ||
    String(a.cuisine ?? '').localeCompare(String(b.cuisine ?? '')) ||
    String(a.name ?? '').localeCompare(String(b.name ?? '')));
  const lines = ['Restaurants — notebook export', `Exported: ${exportedAt}`,
    `Active restaurants: ${active.length}`, `Trash excluded: ${rows.length - active.length}`,
    'To try means no overall rating or explicit visit is saved. Visits can be unrated.',
    'This readable copy is not a restorable backup. Use Export backup (JSON) to restore.', ''];
  const field = (label, value) => {
    const text = String(value ?? '');
    if (!text) return;
    lines.push(`${label}:`);
    for (const line of text.split(/\r\n|\r|\n/)) lines.push('  ' + line);
  };
  if (!active.length) lines.push('No active restaurants.', '');
  for (const [index,row] of active.entries()) {
    lines.push(`RESTAURANT ${index + 1}`);
    field('Name', row.name || '(Unnamed restaurant)');
    field('City', row.city || '(Not specified)');
    field('Country', row.country);
    field('Cuisine', row.cuisine || '(Not specified)');
    lines.push(`Status: ${isToTry(row) ? 'To try' : 'Visited'}`,
      `Overall rating: ${row.rating == null ? 'Not rated' : String(row.rating) + ' / 5'}`);
    if (row.michelinStars > 0) lines.push(`Michelin stars (saved): ${row.michelinStars}`);
    field('Notes', row.notes);
    field('Address', row.address);
    field('Website', row.url);
    if (row.latitude != null && row.longitude != null) lines.push(`Coordinates: ${row.latitude}, ${row.longitude}`);
    if (Array.isArray(row.tags) && row.tags.length) field('Tags', row.tags.join('\n'));
    lines.push('');
  }
  const notes = Object.entries(categoryNotes).filter(([,value]) => typeof value === 'string' && value.trim());
  lines.push('CATEGORY NOTES', 'All saved category notes, including categories not currently listed.', '');
  if (!notes.length) lines.push('No category notes.');
  for (const [key,value] of notes.sort(([a],[b])=>a.localeCompare(b))) {
    let path;
    try { path = JSON.parse(key); } catch { /* Retain older/custom note keys. */ }
    if (Array.isArray(path) && path.length > 1 && path.every(part=>typeof part==='string')) {
      field('City', path[0] === '*' ? 'All cities' : path[0]);
      field('Category', path.slice(1).join(' > '));
    } else field('Category', key);
    field('Notes', value);
    lines.push('');
  }
  return lines.join('\n') + '\n';
}
export function withVisitStatus(row) {
  const tags = (row.tags || []).filter(tag => !['to try','want to try','visited'].includes(norm(tag)));
  return {...row,tags:[...tags,isToTry(row)?'To try':'Visited']};
}
export function clean(input, defaults = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw Error('Each restaurant must be an object.');
  const out = {};
  for (const field of ['name','city','cuisine','notes','address','url']) {
    const value = input[field] ?? defaults[field] ?? '';
    if (typeof value !== 'string') throw Error(`${field} must be text.`);
    if (value.length > (field === 'notes' ? 20000 : 1000)) throw Error(`${field} is too long.`);
    out[field] = value.trim();
  }
  if (input.country !== undefined) {if(typeof input.country!=='string'||input.country.length>1000)throw Error('Country must be text under 1,000 characters.');out.country=canonicalCountry(input.country);}
  if (!out.name || !out.city || !out.cuisine) throw Error('Name, city, and cuisine are required.');
  out.city = canonicalCity(out.city);
  out.cuisine = canonicalCuisine(out.city,out.cuisine);
  for(const [field,limit] of [['latitude',90],['longitude',180]]){
    const value=input[field];out[field]=value===undefined||value===null||value===''?null:Number(value);
    if(out[field]!==null&&(!['number','string'].includes(typeof value)||!Number.isFinite(out[field])||Math.abs(out[field])>limit))throw Error(`Invalid ${field}.`);
  }
  if((out.latitude===null)!==(out.longitude===null))throw Error('Provide both latitude and longitude.');
  const stars=input.michelinStars??0;
  if(!['number','string'].includes(typeof stars)||! /^[0-3]$/.test(String(stars)))throw Error('Michelin stars must be 0, 1, 2, or 3.');
  out.michelinStars=Number(stars);
  const rating = input.rating;
  if (rating === '' || rating === null || rating === undefined) out.rating = null;
  else {
    if (!['number','string'].includes(typeof rating) || !/^\d+(\.\d+)?$/.test(String(rating).trim())) throw Error('Rating must be a number from 0 to 5, or blank.');
    out.rating = Number(rating);
    if (!Number.isFinite(out.rating) || out.rating < 0 || out.rating > 5) throw Error('Rating must be from 0 to 5.');
    out.rating = roundQuarter(out.rating);
  }
  if (out.url) { let u; try {u = new URL(out.url);} catch {throw Error('Website must be a full http or https URL.');} if (!['http:','https:'].includes(u.protocol)) throw Error('Only http and https website links are allowed.'); out.url = u.href; }
  const tags = input.tags ?? [];
  if (!Array.isArray(tags) || tags.length > 50 || tags.some(t => typeof t !== 'string' || t.length > 100)) throw Error('Tags must be an array of short text values.');
  out.tags = [...new Set(tags.map(t=>t.trim()).filter(Boolean))];
  if (input.deletedAt != null && (typeof input.deletedAt !== 'string' || !Number.isFinite(Date.parse(input.deletedAt)))) throw Error('Invalid trash date.');
  out.deletedAt = input.deletedAt ?? null;
  return withVisitStatus(out);
}
const compareNames = new Intl.Collator(undefined,{sensitivity:'base'}).compare;
export function sortRestaurants(rows, direction = 'best') {
  return [...rows].sort((a,b) => (a.rating == null) - (b.rating == null) || (a.rating != null && b.rating != null ? (direction === 'worst' ? a.rating-b.rating : b.rating-a.rating) : 0) || compareNames(a.name,b.name));
}
export function parseCSV(text) {
  const rows=[]; let row=[],field='',quoted=false;
  for(let i=0;i<text.length;i++) { const c=text[i]; if(c==='"') {if(quoted&&text[i+1]==='"'){field+='"';i++;}else if(!quoted&&field.length){throw Error('Invalid CSV quoting.');}else quoted=!quoted;} else if(c===','&&!quoted){row.push(field);field='';}else if((c==='\n'||c==='\r')&&!quoted){if(c==='\r'&&text[i+1]==='\n')i++;row.push(field);if(row.some(v=>v.trim()))rows.push(row);row=[];field='';} else field+=c; }
  if(quoted)throw Error('CSV has an unfinished quote.'); row.push(field);if(row.some(v=>v.trim()))rows.push(row);return rows;
}
export function parseImport(text, defaults={}) {
  if(typeof text!=='string'||text.length>5_000_000)throw Error('Import must be text smaller than 5 MB.');
  const t=text.trim();if(!t)throw Error('Paste restaurants or choose a file first.'); let raw;
  if(t.startsWith('{')||t.startsWith('[')) {
    const data=JSON.parse(t);
    if(Array.isArray(data))raw=data;
    else {if(!['restaurant-log-backup','restaurant-log-import'].includes(data.format)||data.version!==VERSION||!Array.isArray(data.restaurants))throw Error('Unsupported JSON format or version.');raw=data.restaurants;}
  } else {
    const rows=parseCSV(t);const headers=rows[0].map(norm);const allowed=['name','city','country','cuisine','rating','notes','address','url','tags','michelinstars','latitude','longitude'];
    if(headers.includes('name')) {if(headers.some(h=>!allowed.includes(h))||new Set(headers).size!==headers.length)throw Error('CSV headers must be unique: name, city, cuisine, rating, notes, address, url, tags, michelinStars.');raw=rows.slice(1).map(row=>{if(row.length>headers.length)throw Error('CSV row has more values than its header.');const obj=Object.fromEntries(headers.map((h,i)=>[h,row[i]??'']));if(obj.michelinstars!==undefined){obj.michelinStars=obj.michelinstars||0;delete obj.michelinstars;}if(obj.tags!==undefined)obj.tags=obj.tags.split(';').map(t=>t.trim()).filter(Boolean);return obj;});}
    else raw=t.split(/\r?\n/).map(name=>({name:name.trim()})).filter(r=>r.name);
  }
  if(raw.length>2000)throw Error('Import at most 2,000 restaurants at a time.');
  return raw.map((r,i)=>{try{return {value:clean(r,defaults),error:null};}catch(e){return {value: r&&typeof r==='object'&&!Array.isArray(r)?{...r}: {name:''},error:`Row ${i+1}: ${e.message}`};}});
}
export function planImport(existing, incoming) {
  const ids=new Set(existing.map(key));const add=[];let duplicates=0;
  for(const row of incoming){const r=clean(row);const k=key(r);if(ids.has(k)){duplicates++;continue;}ids.add(k);add.push(r);}return {add,duplicates};
}


export function sortMichelin(rows){return sortRestaurants(rows.filter(r=>!r.deletedAt&&r.michelinStars>0)).sort((a,b)=>Number(isToTry(a))-Number(isToTry(b))||b.michelinStars-a.michelinStars);}

// Display explicit tasting scores; keep the source notes intact and never average them.
export function tastingNotes(notes){
 const lines=String(notes??'').split(/\r?\n/),items=[],general=[];
 for(const line of lines){
  const match=line.match(/^(.*?)\s*(\d+(?:\.\d+)?)\s*(?:\/\s*a?5|:\s*5)\b(.*)$/i);
  if(!match||Number(match[2])>5||!match[1].trim()){if(line.trim())general.push(line.trim());continue;}
  const name=match[1].trim().replace(/[—–:\s]+$/,'').trim(),comment=match[3].trim().replace(/^[.,;\s]+/,'');
  items.push({name,rating:Number(match[2]),comment});
 }
 return {items,general};
}

// Derive nested headings from canonical cuisine names.
export function categoryTree(rows){
 const root={children:[]};
 for(const row of rows){const parts=canonicalCuisine(row.city,row.cuisine).split(/\s*(?:·|›|>|::|,)\s*|\s+\/\s+/).filter(Boolean);let parent=root;const path=[];
  for(const label of parts){path.push(label);let child=parent.children.find(c=>norm(c.label)===norm(label));if(!child){child={label,path:[...path],rows:[],children:[],count:0};parent.children.push(child);}child.count++;parent=child;}parent.rows.push(row);
 }
 const order=items=>{items.sort((a,b)=>a.label.localeCompare(b.label));for(const item of items)order(item.children);};order(root.children);return root.children;
}

// Use the same canonical category paths as the journal, including subcategories.
export function topRated(rows) {
  const rated = rows.filter(row => !row.deletedAt && Number.isFinite(row.rating));
  const cities = [];
  for (const [city, limit, matches] of [
    ['NYC', 5, isNYC],
    ['Cleveland', 2, value => norm(value) === 'cleveland']
  ]) {
    const categories = [];
    function collect(group) {
      if (group.rows.length) {
        const ranked = group.rows.sort((a,b) => b.rating - a.rating ||
          a.name.localeCompare(b.name, 'en', {sensitivity:'base'}) ||
          String(a.id).localeCompare(String(b.id), 'en'));
        categories.push({label: group.path.join(' / '), rows: ranked.slice(0, limit)});
      }
      group.children.forEach(collect);
    }
    categoryTree(rated.filter(row => matches(row.city))).forEach(collect);
    if (categories.length) cities.push({city, limit, categories});
  }
  return cities;
}
