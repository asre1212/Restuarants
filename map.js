import {isToTry} from './core.js';
import {all,setting,updateLocation} from './db.js';
const $=id=>document.getElementById(id);
export const hasLocation=r=>Number.isFinite(r.latitude)&&Number.isFinite(r.longitude)&&Math.abs(r.latitude)<=90&&Math.abs(r.longitude)<=180;
const nameKey=s=>String(s||'').normalize('NFKD').toLowerCase().replace(/[^a-z0-9]/g,'');
export function candidates(data){return (data?.features||[]).filter(f=>Array.isArray(f.geometry?.coordinates)&&f.geometry.coordinates.length>=2).map(f=>({name:f.properties?.name||'',address:[[f.properties?.housenumber,f.properties?.street].filter(Boolean).join(' '),f.properties?.city,f.properties?.state,f.properties?.postcode,f.properties?.country].filter(Boolean).join(', '),city:f.properties?.city||'',latitude:f.geometry.coordinates[1],longitude:f.geometry.coordinates[0]})).filter(hasLocation);}
const nycNames=new Set(['nyc','newyork','newyorkcity','manhattan','brooklyn','queens','bronx','thebronx','statenisland','astoria','longislandcity','jacksonheights']);
function sameCity(r,m){const a=nameKey(r.city),b=nameKey(m.city);if(a===b)return true;return nycNames.has(a)&&nycNames.has(b)&&m.latitude>=40.4&&m.latitude<=41&&m.longitude>=-74.3&&m.longitude<=-73.6;}
const streetKey=s=>String(s||'').split(',')[0].toLowerCase().replace(/\b(street|avenue|road|boulevard|place|north|south|east|west)\b/g,w=>({street:'st',avenue:'ave',road:'rd',boulevard:'blvd',place:'pl',north:'n',south:'s',east:'e',west:'w'}[w])).replace(/[^a-z0-9]/g,'');
function sameAddress(a,b){if(!a)return true;const zip=String(a).match(/\b\d{5}(?:-\d{4})?\b/);return streetKey(a)===streetKey(b)&&(!zip||String(b).includes(zip[0].slice(0,5)));}
export function exactMatch(r,matches){const exact=matches.filter(m=>nameKey(m.name)===nameKey(r.name)&&sameCity(r,m)&&sameAddress(r.address,m.address));return exact.length===1?exact[0]:null;}
export function createRestaurantMap({getRows,onChange,onEdit,onError}){
 let map,layer,lastBounds='',looking=false,requested=false,reviewId,reviewVersion=0;
 const skippedReviewIds=new Set();
 const text=(tag,value)=>{const n=document.createElement(tag);n.textContent=value;return n;};
 const btn=(label,fn)=>{const b=text('button',label);b.type='button';b.onclick=fn;return b;};
 function focus(row){
  if(!map||!hasLocation(row)){
   $('map-status').textContent='No pin for this place yet. Review unmapped places or add coordinates in Edit.';
   return;
  }
  map.setView([row.latitude,row.longitude],16);
  layer.eachLayer(marker=>{if(marker.restaurantId===row.id)marker.openPopup();});
  lastBounds='';
 }
 function render(rows){
  if(!map){if(!window.L){$('map-status').textContent='Map library unavailable. Reload while online.';return;}map=L.map('restaurant-map',{scrollWheelZoom:false}).setView([41.4993,-81.6944],11);const tiles=L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'}).addTo(map);layer=L.layerGroup().addTo(map);tiles.on('tileerror',()=>{$('map-status').textContent='Map background unavailable; saved pins are still available.';});}
  map.invalidateSize();layer.clearLayers();const located=rows.filter(hasLocation),bounds=[];
  for(const r of located){const color=r.rating==null?'unrated':r.rating>=4?'best':r.rating>=3?'mid':'low';const html=`<span class="pin-score ${color}">${r.rating==null?'?':r.rating}${r.michelinStars?'<small class="pin-michelin" aria-label="'+r.michelinStars+' Michelin stars">'+'<img src="./icons/michelin-star.png" alt="">'.repeat(r.michelinStars)+'</small>':''}</span>`;const marker=L.marker([r.latitude,r.longitude],{title:`${r.name}: ${r.rating==null?(isToTry(r)?'To try':'Visited · unrated'):r.rating+' out of 5'}`,icon:L.divIcon({className:'rating-pin',html,iconSize:[38,44],iconAnchor:[19,44]})}).addTo(layer),popup=document.createElement('div');popup.append(text('h3',r.name),text('p',`${r.city} · ${r.cuisine}`),text('p',`${r.rating??(isToTry(r)?'To try':'Visited · unrated')}${r.rating==null?'':' / 5'}`));if(r.michelinStars){const badge=document.createElement('span');badge.className='michelin-badge';badge.setAttribute('aria-label',`${r.michelinStars} Michelin ${r.michelinStars===1?'star':'stars'}`);for(let i=0;i<r.michelinStars;i++){const image=document.createElement('img');image.src='./icons/michelin-star.png';image.alt='';badge.append(image);}popup.append(badge);}if(r.address)popup.append(text('p',r.address));popup.append(btn('View / edit notes',()=>onEdit(r)));const a=text('a','Directions ↗');a.href=`https://www.google.com/maps/dir/?api=1&destination=${r.latitude},${r.longitude}`;a.target='_blank';a.rel='noopener noreferrer';popup.append(a);marker.restaurantId=r.id;marker.bindPopup(popup);bounds.push([r.latitude,r.longitude]);}
  const signature=located.map(r=>[r.id,r.latitude,r.longitude].join(':')).sort().join('|');if(bounds.length&&signature!==lastBounds){map.fitBounds(bounds,{padding:[35,35],maxZoom:15});lastBounds=signature;}
  $('map-status').textContent=`${located.length} mapped · ${rows.length-located.length} need a location${navigator.onLine?'':' · offline background may be unavailable'}`;
 }
 async function lookup(r,retry=false){const query=[r.name,r.address,r.city].filter(Boolean).join(', '),cacheKey='map-query:'+query;const cached=await setting(cacheKey);if(cached&&!retry)return cached;
  const response=await fetch('https://photon.komoot.io/api/?limit=5&q='+encodeURIComponent(query),{credentials:'omit',signal:AbortSignal.timeout(12000)});if(!response.ok)throw Error('Location lookup unavailable. Try again later or enter coordinates.');const found=candidates(await response.json());await setting(cacheKey,found);return found;
 }
 async function locateMissing(){if(looking){requested=true;return;}if(!navigator.onLine)return;looking=true;try{for(const r of getRows().filter(r=>!r.deletedAt&&!hasLocation(r))){const matches=await lookup(r),match=exactMatch(r,matches);if(match){await updateLocation(r.id,match.latitude,match.longitude,r);await onChange();}await new Promise(resolve=>setTimeout(resolve,1200));}}catch(e){onError(e);}finally{looking=false;if(requested){requested=false;locateMissing();}}}
 async function review(r,retry=false){
  reviewId=r.id;const version=++reviewVersion,current=()=>version===reviewVersion&&reviewId===r.id&&$('location-dialog').open;
  let saving=false;
  $('location-title').textContent='Locate '+r.name;$('location-results').replaceChildren();$('location-error').textContent='Looking up location…';
  if(!$('location-dialog').open)$('location-dialog').showModal();
  try{
   const matches=await lookup(r,retry);if(!current())return;
   $('location-error').textContent=matches.length?'Check the address before choosing a branch.':'No match found. Enter a more specific address or coordinates.';
   for(const m of matches){const box=document.createElement('div');box.className='location-choice';box.append(text('strong',m.name||r.name),text('p',m.address),btn('Use this location',async()=>{
    if(!current()||saving)return;saving=true;
    for(const b of $('location-results').querySelectorAll('button'))b.disabled=true;
    $('location-error').textContent='Saving location…';
    try{await updateLocation(r.id,m.latitude,m.longitude);await onChange();if(current())nextReview();}
    catch(e){if(current()){saving=false;$('location-error').textContent=e.message;for(const b of $('location-results').querySelectorAll('button'))b.disabled=false;}onError(e);}
   }));$('location-results').append(box);}
   $('location-results').append(btn('Retry lookup',()=>{if(current())review(r,true);}));
  }catch(e){if(current())$('location-error').textContent=e.message;}
 }
 function nextReview(){
  const r=getRows().find(r=>!r.deletedAt&&!hasLocation(r)&&!skippedReviewIds.has(r.id));
  if(r){review(r);return;}
  reviewId=null;++reviewVersion;if($('location-dialog').open)$('location-dialog').close();
  const remaining=getRows().filter(r=>!r.deletedAt&&!hasLocation(r)).length;
  $('map-status').textContent=remaining?`Review finished · ${remaining} skipped for now. Choose Review unmapped to revisit them.`:'All saved restaurants are mapped.';
 }
 $('map-locate').onclick=()=>{skippedReviewIds.clear();nextReview();};
 $('location-skip').onclick=()=>{if(!reviewId)return;skippedReviewIds.add(reviewId);nextReview();};
 $('location-dialog').addEventListener('close',()=>{if(!$('location-dialog').open){reviewId=null;++reviewVersion;}});
 $('location-edit').onclick=()=>{const r=getRows().find(r=>r.id===reviewId);$('location-dialog').close();if(r)onEdit(r);};
 return {focus,render,locateMissing};
}
