import {createGallery} from './gallery.js';
import './auto-backup.js';
import {createRestaurantMap} from './map.js';
import {PAGES_URL,onGitHubPages} from './hosting.js';
import {startPrivateSharing} from './sharing-ui.js';
import {startUpdates} from './updates.js';
import {createInboxClient} from './inbox-client.js';
import {parseNotebookBackup} from './backup.js';
import {VISITED_UNRATED,hasExplicitVisit,clean,restaurantCountry,regionRows,isToTry,topRated,categoryTree,sortRestaurants,sortMichelin,tastingNotes,key,norm,parseImport,planImport,roundQuarter,readableNotebook,VERSION} from './core.js';
import {openDB,all,markAssistantSeen,writeIfCurrent,writeReviewedImport,setting,mergeDelivery,roundStoredRatings,reconcileVisitStatus,reconcilePochaCategories,categoryNotes,notebookBackup,restoreNotebook,restoreNotebookVersion} from './db.js';
const $=id=>document.getElementById(id);
const node=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;};
const button=(text,action,cls)=>{const b=node('button',text,cls);b.type='button';b.addEventListener('click',action);return b;};
const categoryNoteDrafts=new Map();
const autoBackup=window.AutoBackup.create({
 id:'table-notes-restaurants',name:'Table Notes',
 read:async()=>{const {exportedAt,...packet}=await notebookBackup();return packet;},
 validate:packet=>{const checked=parseNotebookBackup(JSON.stringify(packet));if(checked.restaurants.some(r=>!r.id))throw Error('Recovery copy is missing a record ID.');return {format:'restaurant-log-backup',version:1,...checked};},
 apply:async packet=>{await restoreNotebookVersion(packet);await refresh();return true;}
});
$('auto-backup').onclick=()=>autoBackup.open();
window.addEventListener('notebook-changed',()=>autoBackup.capture());
// Expansion is for this page session only, never persisted with the notebook.
const expandedCategories=new Set();
let renderedCategorySearch=false;
const pendingCategoryNotes=new Set(),inbox=createInboxClient();
let checkingInbox=false,privateSharing;
let collection='us',selectedCountry='',view='list',visitFilter='all';
const maps=createRestaurantMap({getRows:()=>rows,onChange:()=>refresh(),onEdit:r=>edit(r),onError:fail});
$('view-list').onclick=()=>{view='list';render();};
$('view-map').onclick=()=>{view='map';render();maps.locateMissing();};
const filterDropdown=$('filter-dropdown');
setupMobileJournal();

function setupMobileJournal(){
 const dock=document.querySelector('.app-dock'),viewport=window.visualViewport;
 const fields='input:not([type]),input:is([type=text],[type=search],[type=url],[type=number],[type=email],[type=tel],[type=password]),textarea,[contenteditable=true]';
 const activeField=()=>document.activeElement?.matches(fields)?document.activeElement:null;
 if(window.ResizeObserver){
  new window.ResizeObserver(()=>{
   $('journal').style.setProperty('--dock-height',dock.offsetHeight+'px');
  }).observe(dock,{box:'border-box'});
 }
 // Safari can pan and shrink the visual viewport without resizing the page.
 // Leave normal scrolling and pinch zoom to native fixed positioning.
 if(viewport){
  const align=()=>{
   const editing=activeField()?.closest('#journal');
   const inset=editing&&viewport.scale===1?Math.max(0,window.innerHeight-viewport.height-viewport.offsetTop):0;
   dock.style.setProperty('--keyboard-inset',inset+'px');
  };
  viewport.addEventListener('resize',align);
  viewport.addEventListener('scroll',align);
  window.addEventListener('resize',align);
  document.addEventListener('focusin',align);
  document.addEventListener('focusout',()=>dock.style.removeProperty('--keyboard-inset'));
 }
 $('search').addEventListener('keydown',event=>{
  if(event.key==='Enter'&&!event.isComposing&&event.keyCode!==229)$('search').blur();
 });
 // Wait for a completed tap so keyboard dismissal cannot move a button
 // between touchstart and click. Labels must still focus their controls.
 function dismissOutside(event){
  const field=activeField();
  if(field&&!event.target.closest(fields+',select')&&!event.target.closest('label')?.control?.matches(fields))field.blur();
 }
 document.addEventListener('click',dismissOutside,true);

 // Only a deliberate vertical gesture dismisses the keyboard. Focus scrolling,
 // filtering, text selection and scrolling inside a text area do not.
 let swipe;
 const passive={capture:true,passive:true};
 document.addEventListener('touchstart',event=>{
  const field=activeField();
  swipe=field&&event.touches.length===1&&!event.target.closest(fields+',select')
   ?{field,x:event.touches[0].clientX,y:event.touches[0].clientY}:null;
 },passive);
 document.addEventListener('touchmove',event=>{
  if(!swipe)return;
  if(event.touches.length!==1||swipe.field!==activeField()){swipe=null;return;}
  const point=event.touches[0],dy=Math.abs(point.clientY-swipe.y);
  if(dy>=12&&dy>Math.abs(point.clientX-swipe.x)){
   swipe.field.blur();
   swipe=null;
  }
 },passive);
 document.addEventListener('touchend',event=>{
  // WebKit may omit click on plain text. Interactive targets wait for click
  // so that the keyboard cannot move the target before activation.
  if(swipe&&swipe.field===activeField()&&!event.target.closest('button,a,summary,label,[role=button]'))dismissOutside(event);
  swipe=null;
 },passive);
 document.addEventListener('touchcancel',()=>{swipe=null;},passive);
}
const drawGallery = createGallery({
 $, node, button, edit, confirmDelete, tastings, render,
 showMap(row) {
  view='map';
  render();
  maps.focus(row);
  $('map-section').scrollIntoView?.({block:'nearest'});
 }
});
filterDropdown.addEventListener('keydown',event=>{
 if(event.key==='Escape'){
  filterDropdown.open=false;
  filterDropdown.querySelector('summary').focus();
  event.stopPropagation();
 }
});
$('clear-filters').onclick=()=>{
 selectedCountry=selectedCity=$('search').value=$('map-cuisine').value='';
 visitFilter='all';
 $('sort').value='best';
 filterDropdown.open=false;
 render();
 $('search').focus();
};
$('map-cuisine').onchange=render;
$('visit-filter').onchange=()=>{visitFilter=$('visit-filter').value;if(visitFilter==='to-try'&&$('sort').value==='top')$('sort').value='best';render();};
$('city-filter').onchange=()=>{selectedCity=$('city-filter').value;render();};
$('country-filter').onchange=()=>{selectedCountry=$('country-filter').value;selectedCity='';render();};
const openTools=()=>{$('tools-dialog').showModal();};
$('top-tools').onclick=openTools;$('dock-tools').onclick=openTools;
$('dock-add').onclick=()=>edit();
// Close the tools sheet before the original action runs (including inbox guards).
$('tools-dialog').addEventListener('click',event=>{
 if(event.target.closest('.tools button'))$('tools-dialog').close();
},true);

let rows=[],selectedCity='',reviewRows=[],busy=false,toastTimer,editingSnapshot=null;
function toast(text){$('status').textContent=text;$('status').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('status').hidden=true,6000);}
function fail(error){console.error(error);toast('Could not finish: '+error.message);}
async function refresh(){rows=await all();render();}
// Data refreshes replace row objects. Keep normalized text only for live rows.
const searchText=new WeakMap();
function matches(row,query){
 if(!searchText.has(row)){
  searchText.set(row,norm([row.name,row.city,restaurantCountry(row),row.cuisine,row.notes,row.address,...row.tags].join(' ')));
 }
 return searchText.get(row).includes(query);
}
let scope, previousMatches;
function prepareScope(){
 const active=rows.filter(r=>!r.deletedAt),cities=[...new Set(active.map(r=>r.city))].sort((a,b)=>a.localeCompare(b));
 $('collection-summary').textContent=active.length?`${active.length} ${active.length===1?'place':'places'} · ${cities.length} ${cities.length===1?'city':'cities'}`:'Your next favorite starts here';
 document.body.dataset.view=view;
 const region=regionRows(active,collection),countryKey=r=>restaurantCountry(r)||'__unknown';
 const countries=[...new Set(region.map(countryKey))].sort((a,b)=>a.localeCompare(b));
 if(selectedCountry&&!countries.includes(selectedCountry))selectedCountry='';
 const fillSelect=(id,values,allText,selected,label=v=>v)=>{$(id).replaceChildren(...['',...values].map(v=>{const o=node('option',v?label(v):allText);o.value=v;return o;}));$(id).value=selected;};
 fillSelect('country-filter',countries,'All countries',selectedCountry,c=>c==='__unknown'?'Country not set':c);
 $('country-filter-label').hidden=collection==='us';
 const countryScope=region.filter(r=>!selectedCountry||countryKey(r)===selectedCountry);
 const scopedCities=[...new Set(countryScope.map(r=>r.city))].sort((a,b)=>a.localeCompare(b));
 if(selectedCity&&!scopedCities.includes(selectedCity))selectedCity='';
 fillSelect('city-filter',scopedCities,'All cities',selectedCity);
 const locationScope=countryScope.filter(r=>!selectedCity||r.city===selectedCity);
 $('country-help').hidden=!locationScope.some(r=>!restaurantCountry(r));
 for(const [id,values]of [['city-options',cities],['cuisine-options',[...new Set(active.map(r=>r.cuisine))].sort()]]){$(id).replaceChildren(...values.map(v=>{const o=node('option');o.value=v;return o;}));}

 const cuisine=$('map-cuisine').value,cuisines=[...new Set(locationScope.map(r=>r.cuisine))].sort((a,b)=>a.localeCompare(b));
 fillSelect('map-cuisine',cuisines,'All cuisines',cuisines.includes(cuisine)?cuisine:'');
 return {active,region,locationScope};
}
function render({searchOnly=false}={}){
 if(!renderedCategorySearch){
  for(const detail of $('restaurants').querySelectorAll('details[data-category-key]')){
   if(detail.open)expandedCategories.add(detail.dataset.categoryKey);
   else expandedCategories.delete(detail.dataset.categoryKey);
  }
 }
 const focused=document.activeElement,focusKey=focused?.dataset?.categoryNote,selection=focusKey?[focused.selectionStart,focused.selectionEnd]:null,openNotes=new Set([...document.querySelectorAll('.category-notes[open]')].map(el=>el.dataset.noteKey));
 if(!scope || !searchOnly)scope=prepareScope();
 const {active,region,locationScope}=scope;
 const q=norm($('search').value),cuisine=$('map-cuisine').value;
 renderedCategorySearch=Boolean(q||$('map-cuisine').value);
 let found=locationScope.filter(r=>(!cuisine||r.cuisine===cuisine)&&(!q||matches(r,q)));
 // Extending a query often leaves exactly the same rows. Keep their DOM,
 // focus, scroll and loaded photos intact. Never skip a full data refresh.
 if(searchOnly && q && previousMatches?.length===found.length &&
    found.every((row,i)=>row===previousMatches[i]))return;
 previousMatches=q?found:null;
 if(collection==='michelin')found=sortMichelin(found);
 const pendingCount=found.filter(isToTry).length;
 for(const o of $('visit-filter').options)o.textContent=o.value==='all'?`All visits (${found.length})`:o.value==='visited'?`Visited (${found.length-pendingCount})`:`To try (${pendingCount})`;
 $('visit-filter').value=visitFilter;
 const topOption=$('sort').querySelector('[value="top"]');
 topOption.hidden=topOption.disabled=collection!=='us';
 if(collection!=='us'&&$('sort').value==='top')$('sort').value='best';
 const ranked=$('sort').value==='top';
 const criteria=[
  ranked?'Top Rated':'',
  selectedCountry==='__unknown'?'Country not set':selectedCountry,selectedCity,$('map-cuisine').value,
  visitFilter==='all'?'':visitFilter==='visited'?'Visited':'To try',
  collection!=='michelin'&&$('sort').value==='worst'?'Lowest rated':''
 ].filter(Boolean);
 $('filter-count').textContent=String(criteria.length);
 $('filter-count').hidden=!criteria.length;
 $('criteria-list').textContent=criteria.join(' · ');
 $('criteria-list').parentElement.hidden=!criteria.length&&!q;
 if(visitFilter!=='all')found=found.filter(r=>visitFilter==='to-try'?isToTry(r):!isToTry(r));
 const rankings=ranked?topRated(found):null;
 if(rankings)found=rankings.flatMap(city=>city.categories.flatMap(category=>category.rows));
 $('sort').disabled=collection==='michelin';$('sort').parentElement.hidden=collection==='michelin';
 for(const [id,name]of [['tab-all','us'],['tab-international','international'],['tab-michelin','michelin']])$(id).setAttribute('aria-selected',String(collection===name));
 $('michelin-count').textContent=active.filter(r=>r.michelinStars>0).length||'';
 $('restaurants').setAttribute('aria-labelledby',collection==='michelin'?'tab-michelin':collection==='international'?'tab-international':'tab-all');
 $('city-heading').textContent=selectedCity||(selectedCountry==='__unknown'?'Country not set':selectedCountry)||(collection==='michelin'?'Michelin':collection==='international'?'International':'US');$('count').textContent=`${found.length} ${found.length===1?'restaurant':'restaurants'}`;
 $('empty').hidden=active.length>0||collection==='michelin'||view==='map';$('restaurants').replaceChildren();
 if((active.length||collection==='michelin')&&!found.length){
  const emptyMessage=collection==='michelin'?'No starred restaurants yet. Add Michelin stars when editing a place.':'No places in this collection yet. Try another collection or add a place.';
  $('restaurants').append(node('p',ranked?'No rated NYC or Cleveland restaurants match these filters.':region.length?'No restaurants match. Clear all filters or try another search.':emptyMessage,'no-results'));
 }
 $('restaurants').hidden=view==='map';$('map-section').hidden=view!=='map';$('view-list').setAttribute('aria-pressed',String(view==='list'));$('view-map').setAttribute('aria-pressed',String(view==='map'));if(view==='map')maps.render(found);
 if(!drawGallery(found,collection,view,active,rankings)){
  if(collection==='michelin')appendListings($('restaurants'),found);
  else for(const group of categoryTree(found))$('restaurants').append(categorySection(group));
 }

 const newCount=active.filter(r=>r.assistantNew).length;$('assistant-notice').hidden=!newCount;$('assistant-new-count').textContent=`${newCount} new ${newCount===1?'restaurant':'restaurants'} from your assistant.`;
 for(const note of document.querySelectorAll('.category-notes')){if(openNotes.has(note.dataset.noteKey))note.open=true;const input=note.querySelector('textarea');if(focusKey===input.dataset.categoryNote){note.open=true;input.focus({preventScroll:true});input.setSelectionRange(...selection);}}
 $('trash-count').textContent=rows.filter(r=>r.deletedAt).length||'';
 $('backup-notice').hidden=!active.length||!(window.backupDue??true);
}
function categorySection(group,depth=0){
 const detail=node('details',undefined,'category'+(depth?' subcategory':''));
 detail.dataset.categoryKey=JSON.stringify([collection,selectedCountry,selectedCity,...group.path]);
 detail.open=renderedCategorySearch||expandedCategories.has(detail.dataset.categoryKey);
 const summary=node('summary',group.label);summary.append(node('span',String(group.count),'category-count'));detail.append(summary,categoryNote(group.path));
 appendListings(detail,sortRestaurants(group.rows,$('sort').value));for(const child of group.children)detail.append(categorySection(child,depth+1));return detail;
}
function categoryNote(path){
 const key='category-note:'+JSON.stringify([selectedCity||'*',...path]),detail=node('details',undefined,'category-notes'),summary=node('summary','Notes'),label=node('label','Your notes'),input=node('textarea'),status=node('span',undefined,'hint');
 detail.dataset.noteKey=key;input.dataset.categoryNote=key;input.rows=3;input.maxLength=20000;input.placeholder='Best overall, top favorites, places to remember…';input.setAttribute('aria-label',`Notes for ${selectedCity||'All cities'} · ${path.join(' · ')}`);status.setAttribute('role','status');
 if(categoryNoteDrafts.has(key))input.value=categoryNoteDrafts.get(key);else setting(key).then(value=>{if(!categoryNoteDrafts.has(key))input.value=value||'';}).catch(e=>status.textContent=e.message);
 let timer;const save=()=>{clearTimeout(timer);const value=input.value;pendingCategoryNotes.add(key);setting(key,value).then(()=>{if(categoryNoteDrafts.get(key)===value)pendingCategoryNotes.delete(key);status.textContent='Saved on this device.';}).catch(e=>status.textContent='Could not save: '+e.message);};
 input.oninput=()=>{categoryNoteDrafts.set(key,input.value);pendingCategoryNotes.add(key);status.textContent='Saving…';clearTimeout(timer);timer=setTimeout(save,300);};input.onblur=()=>{if(categoryNoteDrafts.has(key))save();};label.append(input);detail.append(summary,label,status);return detail;
}
function appendListings(container,items){
 for(const r of items.filter(r=>!isToTry(r)))container.append(card(r));
 const pending=items.filter(isToTry);
 if(pending.length){const section=node('section',undefined,'to-try-section');section.append(node('h4',`To try · ${pending.length}`,'to-try-heading'));for(const r of pending)section.append(card(r));container.append(section);}
}
function actionIcon(kind,label,action){
 const b=button('',action,'listing-icon');b.setAttribute('aria-label',label);b.title=label;
 const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
 const path=document.createElementNS('http://www.w3.org/2000/svg','path');path.setAttribute('d',kind==='edit'?'M16 3l5 5M3 21l5-1L21 7a2 2 0 0 0-4-4L4 16z':'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7');svg.append(path);b.append(svg);return b;
}
let deleteId=null;
function confirmDelete(r){deleteId=r.id;$('delete-message').textContent=`Move “${r.name}” to Trash? You can restore it later.`;$('delete-error').textContent='';$('delete-dialog').showModal();$('delete-cancel').focus();}
$('delete-dialog').addEventListener('close',()=>{deleteId=null;if(document.activeElement===document.body)$('view-list').focus();});
$('delete-confirm').onclick=async()=>{if(!deleteId)return;const id=deleteId;$('delete-confirm').disabled=true;try{const current=(await all()).find(r=>r.id===id);if(current&&!current.deletedAt)await writeIfCurrent({...current,deletedAt:new Date().toISOString(),updatedAt:new Date().toISOString()},current);$('delete-dialog').close();await refresh();toast('Moved to Trash. You can restore it anytime.');}catch(e){if(e.code==='STALE_RECORD')await refresh().catch(()=>{});$('delete-error').textContent=e.code==='STALE_RECORD'?'This restaurant changed while moving it to Trash. Cancel and review it before trying again.':e.message;}finally{$('delete-confirm').disabled=false;}};
function card(r,trash=false){
 const box=node('article',undefined,'card'),body=node('div',undefined,'card-main'),title=node('div',undefined,'listing-title');title.append(node('h3',r.name));if(isToTry(r))box.classList.add('to-try-card');
 if(r.michelinStars>0){const mark=node('span',undefined,'michelin-badge');mark.setAttribute('aria-label',`${r.michelinStars} Michelin ${r.michelinStars===1?'star':'stars'}`);mark.title=`${r.michelinStars} Michelin ${r.michelinStars===1?'star':'stars'}`;for(let i=0;i<r.michelinStars;i++){const image=node('img');image.src='./icons/michelin-star.png';image.alt='';image.width=24;image.height=26;mark.append(image);}title.append(mark);}
 body.append(title,node('p',`${r.city} · ${r.cuisine}`,'meta'));if(r.notes)body.append(tastings(r.notes));if(r.address)body.append(node('p',r.address,'meta'));
 if(r.url){const a=node('a','Visit website ↗');a.href=r.url;a.target='_blank';a.rel='noopener noreferrer';body.append(a);}
 const side=node('div',undefined,'listing-side'),actions=node('div',undefined,'card-actions');
 if(trash)actions.append(button('Restore',async()=>{
  try{
   await writeIfCurrent({...r,deletedAt:null,updatedAt:new Date().toISOString()},r);
   await refresh();renderTrash();toast('Restaurant restored.');
  }catch(e){
   if(e.code==='STALE_RECORD'){
    await refresh().catch(()=>{});renderTrash();
    const warning=node('p','This restaurant changed. Close Trash and review it before trying again.','error');
    warning.setAttribute('role','alert');$('trash-list').prepend(warning);
   }else fail(e);
  }
 }));
 else actions.append(actionIcon('edit',`Edit ${r.name}`,()=>edit(r)),actionIcon('delete',`Delete ${r.name}`,()=>confirmDelete(r)));
 const badge=node('div',undefined,`rating-badge${r.rating==null?' unrated':''}`);if(r.rating==null){badge.textContent=isToTry(r)?'To try':'Visited · unrated';if(isToTry(r))badge.classList.add('to-try-badge');}else{badge.textContent=String(r.rating);badge.append(node('small',' / 5'));}
 badge.dataset.tone=r.rating==null?'unrated':r.rating>=4?'high':r.rating>=3?'mid':'low';side.append(badge,actions);box.append(body,side);return box;
}
// Native selects work on iPhone without relying on datalist/keyboard suggestions.
for(const [id,field] of [['city-picker','city'],['category-picker','cuisine']]){
 const picker=$(id);
 picker.onchange=()=>{if(picker.value)$(field).value=picker.value;};
 $(field).addEventListener('input',()=>{picker.value=[...picker.options].some(o=>o.value===$(field).value)?$(field).value:'';});
}
function populateEditorPickers(){
 const active=rows.filter(r=>!r.deletedAt);
 for(const [id,field,prompt] of [['city-picker','city','Choose a saved city'],['category-picker','cuisine','Choose a saved category']]){
  const values=[...new Set(active.map(r=>r[field]).filter(Boolean))].sort((a,b)=>a.localeCompare(b));
  const picker=$(id);
  const option=(value,label)=>{const el=node('option',label);el.value=value;return el;};
  picker.replaceChildren(option('',prompt),...values.map(value=>option(value,value)));
  picker.hidden=!values.length;
  picker.value=values.includes($(field).value)?$(field).value:'';
 }
}
function updateRatingOptions(){
 const rated=$('rating').value!=='';
 $('visited-label').hidden=rated;
 const items=tastingNotes($('notes').value).items;
 $('use-average').hidden=rated||!items.length;
 if(!rated&&items.length){
  const average=roundQuarter(items.reduce((sum,item)=>sum+item.rating,0)/items.length);
  $('use-average').textContent='Use dish average · '+average+' / 5';
  $('use-average').onclick=()=>{
   $('rating').value=String(average);
   updateRatingOptions();
   $('rating').focus();
  };
 }
}
$('notes').addEventListener('input',updateRatingOptions);
$('rating').addEventListener('input',updateRatingOptions);
function edit(r){$('note-help').textContent='';editingSnapshot=r?JSON.parse(JSON.stringify(r)):null;$('edit-form').reset();$('edit-error').textContent='';$('edit-id').value=r?.id||'';for(const f of ['name','city','country','cuisine','rating','notes','address','url','latitude','longitude'])$(f).value=r?.[f]??(f==='city'?selectedCity:'');$('country').value=r?restaurantCountry(r):'';$('visited').checked=!!r&&hasExplicitVisit(r);
 updateRatingOptions();
 $('tags').value=(r?.tags||[]).filter(t=>!['visited','to try',norm(VISITED_UNRATED)].includes(norm(t))).join(', ');$('michelin-enabled').checked=(r?.michelinStars||0)>0;$('michelin-stars').value=String(r?.michelinStars||1);$('michelin-stars').disabled=!$('michelin-enabled').checked;$('editor-title').textContent=r?'Edit restaurant':'Add restaurant';populateEditorPickers();$('editor').showModal();$('name').focus();}
$('add').onclick=()=>edit();$('empty-add').onclick=()=>edit();
$('edit-form').addEventListener('submit',async event=>{event.preventDefault();if(busy)return;try{const raw=Object.fromEntries(['name','city','country','cuisine','rating','notes','address','url','latitude','longitude'].map(f=>[f,$(f).value]));raw.michelinStars=$('michelin-enabled').checked?Number($('michelin-stars').value):0;raw.tags=$('tags').value.split(',').map(t=>t.trim()).filter(Boolean);if($('visited').checked)raw.tags.push(VISITED_UNRATED);const value=clean(raw),old=editingSnapshot,now=new Date().toISOString();busy=true;$('save').disabled=true;await writeIfCurrent({...old,...value,id:old?.id||crypto.randomUUID(),createdAt:old?.createdAt||now,updatedAt:now},old);
 // Only new places switch the journal to their region.
 if(!old){
  collection=restaurantCountry(value)==='United States'?'us':'international';
  selectedCountry='';
  if($('sort').value!=='top')selectedCity='';
 }
 await refresh();$('editor').close();toast('Restaurant saved on this device.');maps.locateMissing();}catch(e){if(e.code==='STALE_RECORD')await refresh().catch(()=>{});$('edit-error').textContent=e.message;}finally{busy=false;$('save').disabled=false;}});
$('editor').addEventListener('close',()=>{if(document.activeElement===document.body)$('view-list').focus();});
$('michelin-enabled').onchange=()=>{$('michelin-stars').disabled=!$('michelin-enabled').checked;};
for(const [id,name]of [['tab-all','us'],['tab-international','international'],['tab-michelin','michelin']])$(id).onclick=()=>{collection=name;selectedCountry='';selectedCity='';$('map-cuisine').value='';render();};
document.querySelector('.collection-tabs').addEventListener('keydown',e=>{if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;const buttons=[...document.querySelectorAll('.collection-tabs [role=tab]')],index=buttons.indexOf(e.target);if(index<0)return;e.preventDefault();const next=e.key==='Home'?0:e.key==='End'?buttons.length-1:(index+(e.key==='ArrowRight'?1:-1)+buttons.length)%buttons.length,id=buttons[next].id;buttons[next].click();$(id)?.focus();});
$('search').oninput=()=>render({searchOnly:true});$('sort').onchange=()=>{
 if($('sort').value==='top'){
  view='list';
  if(visitFilter==='to-try')visitFilter='all';
  filterDropdown.open=false;
 }
 render();
};
for(const b of document.querySelectorAll('[data-close]'))b.onclick=()=>$(b.dataset.close).close();
let importRead=0,transferRead=0;
function startImport(kind='list'){++importRead;reviewRows=[];$('import-text').value='';$('import-file').value='';$('default-city').value=selectedCity;$('default-cuisine').value='';$('review').replaceChildren();$('import-actions').hidden=true;$('import-error').textContent='';$('import-title').textContent=kind==='assistant'?'Add from your assistant':'Bring your list';$('importer').showModal();}
$('batch').onclick=()=>startImport();$('empty-import').onclick=()=>startImport();$('assistant').onclick=()=>startImport('assistant');
$('import-file').onchange=async()=>{const version=++importRead,file=$('import-file').files[0];if(!file)return;try{if(file.size>5_000_000)throw Error('Choose a file smaller than 5 MB.');const text=await file.text();if(version!==importRead||!$('importer').open)return;$('import-text').value=text;$('review').replaceChildren();$('import-actions').hidden=true;toast('File loaded. Choose Review import.');}catch(e){if(version===importRead&&$('importer').open)$('import-error').textContent=e.message;}};
$('import-text').addEventListener('input',()=>{++importRead;});$('importer').addEventListener('close',()=>{++importRead;});
$('preview').onclick=()=>{try{reviewRows=parseImport($('import-text').value,{city:$('default-city').value,cuisine:$('default-cuisine').value});if(!reviewRows.length)throw Error('No restaurants found.');$('import-error').textContent='';renderReview();}catch(e){$('import-error').textContent=e.message;$('import-actions').hidden=true;$('review').replaceChildren();}};
function reviewValues(){const list=[];for(const fieldset of $('review').children){if(!fieldset.querySelector('[data-include]').checked)continue;const raw={...(reviewRows[Number(fieldset.dataset.index)].value.country!==undefined?{country:reviewRows[Number(fieldset.dataset.index)].value.country}:{})};for(const input of fieldset.querySelectorAll('[data-field]'))raw[input.dataset.field]=input.dataset.field==='tags'?input.value.split(';').map(t=>t.trim()).filter(Boolean):input.value;raw.deletedAt=reviewRows[Number(fieldset.dataset.index)].value.deletedAt??null;list.push(clean(raw));}return list;}
function backupNotesFromInput(){const text=$('import-text').value.trim();if(!text.startsWith('{'))return undefined;const packet=JSON.parse(text);return packet.format==='restaurant-log-backup'?packet.categoryNotes:undefined;}
function updateSummary(){try{const p=planImport(rows,reviewValues());$('import-summary').textContent=`${p.add.length} new entries · ${p.duplicates} duplicates skipped`;const notes=backupNotesFromInput();const count=notes&&typeof notes==='object'&&!Array.isArray(notes)?Object.keys(notes).length:0;if(count)$('import-summary').textContent+=` · ${count} category notes to merge`;$('commit-import').disabled=p.add.length===0&&!count;$('import-error').textContent='';}catch(e){$('import-summary').textContent='Correct the highlighted row information before saving.';$('commit-import').disabled=true;$('import-error').textContent=e.message;}}
function renderReview(){$('review').replaceChildren();reviewRows.forEach((row,index)=>{const section=node('section',undefined,'review-row');section.dataset.index=String(index);const includeLabel=node('label',` Include restaurant ${index+1}`),include=node('input');include.type='checkbox';include.checked=true;include.dataset.include='';include.style.width='auto';include.style.display='inline';include.style.minHeight='auto';includeLabel.prepend(include);section.append(includeLabel);if(row.error)section.append(node('p',row.error,'error'));for(const f of ['name','city','cuisine','rating','notes','address','url','tags','michelinStars','latitude','longitude']){const label=node('label',f==='michelinStars'?'Michelin stars (0–3)':f==='rating'?'Rating (0–5, or blank)':f==='tags'?'Tags (separated by semicolons)':f.charAt(0).toUpperCase()+f.slice(1));const input=node(f==='notes'?'textarea':'input');input.dataset.field=f;input.setAttribute('aria-label',`${f} for restaurant ${index+1}`);const v=f==='michelinStars'?(row.value?.[f]??0):row.value?.[f];input.value=f==='tags'?(Array.isArray(v)?v.join('; '):''):(typeof v==='string'||typeof v==='number'?v:'');label.append(input);section.append(label);}if(row.value.deletedAt)section.append(node('p','This entry will be restored into Trash.','hint'));section.addEventListener('input',updateSummary);$('review').append(section);});$('import-actions').hidden=false;updateSummary();}
$('commit-import').onclick=async()=>{if(busy)return;busy=true;$('commit-import').disabled=true;try{const now=new Date().toISOString(),p=await writeReviewedImport(reviewValues().map(r=>({...r,id:crypto.randomUUID(),createdAt:now,updatedAt:now})),backupNotesFromInput());await refresh();$('importer').close();maps.locateMissing();toast(`${p.added} restaurants imported. ${p.duplicates} duplicates skipped.`);}catch(e){$('import-error').textContent=e.message;}finally{busy=false;$('commit-import').disabled=false;}};
async function backup(){try{for(const [key,value]of categoryNoteDrafts)await setting(key,value);const data=await notebookBackup();const blob=new Blob([JSON.stringify(data,null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=node('a');a.href=url;a.download=`restaurants-backup-${new Date().toISOString().slice(0,10)}.json`;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);await setting('lastExport',Date.now());window.backupDue=false;render();toast('Backup prepared. Save the downloaded file somewhere safe.');}catch(e){fail(e);}}
$('export').onclick=backup;$('backup-top').onclick=backup;
let transferPacket=null;
function openTransfer(){++transferRead;transferPacket=null;$('transfer-file').value='';$('transfer-status').textContent='Choose the JSON backup exported from your existing app.';$('transfer-save').disabled=true;$('transfer-dialog').showModal();}
$('restore').onclick=openTransfer;$('transfer').onclick=openTransfer;$('transfer-export').onclick=backup;$('pages-link').href=PAGES_URL;
$('transfer-file').onchange=async()=>{const version=++transferRead;transferPacket=null;$('transfer-save').disabled=true;try{const file=$('transfer-file').files[0];if(!file)return;if(file.size>20_000_000)throw Error('Choose a backup smaller than 20 MB.');const text=await file.text();if(version!==transferRead||!$('transfer-dialog').open)return;transferPacket=parseNotebookBackup(text);const count=transferPacket.restaurants.length,trash=transferPacket.restaurants.filter(r=>r.deletedAt).length;$('transfer-status').textContent=`Ready: ${count} entries (${trash} in Trash), ${Object.keys(transferPacket.categoryNotes).length} category notes. All entries will be retained; existing entries stay intact.`;$('transfer-save').disabled=false;}catch(e){if(version===transferRead&&$('transfer-dialog').open)$('transfer-status').textContent=e.message;}};
$('transfer-dialog').addEventListener('close',()=>{++transferRead;transferPacket=null;$('transfer-save').disabled=true;});
$('transfer-save').onclick=async()=>{if(!transferPacket||busy)return;busy=true;$('transfer-save').disabled=true;try{const result=await restoreNotebook(transferPacket);await refresh();$('transfer-status').textContent=`Transfer complete: ${result.added} entries added; ${result.kept} already present.${result.copies?' Conflicting versions were kept as separate entries.':''}${result.labelWarning?' '+result.labelWarning+' Reopen the app to retry the label update.':''} Verify your collection before removing the old installation.`;transferPacket=null;toast('Notebook restored. All existing entries were kept.');}catch(e){$('transfer-status').textContent=e.message;$('transfer-save').disabled=false;}finally{busy=false;}};
let textExport=null,textExportRequest=0,textExportBusy=false;
function textExportControls(disabled){for(const id of ['text-save','text-share','text-copy'])$(id).disabled=disabled;}
function selectExportText(){const input=$('text-preview');input.focus();input.select();input.setSelectionRange(0,input.value.length);}
$('export-text').onclick=async()=>{
 if($('text-export-dialog').open)return;
 const request=++textExportRequest;textExport=null;textExportBusy=false;textExportControls(true);
 $('text-preview').value='';$('text-export-status').textContent='Preparing your notebook…';
 $('text-share').hidden=typeof navigator.share!=='function';$('text-export-dialog').showModal();
 try{
  const [current,notes]=await Promise.all([all(),categoryNotes()]);
  // Include the latest category-note draft even if its debounce has not saved yet.
  for(const [key,value]of categoryNoteDrafts)notes[key.slice('category-note:'.length)]=value;
  const now=new Date().toISOString(),text=readableNotebook(current,notes,now),filename=`restaurants-${now.slice(0,10)}.txt`;
  if(request!==textExportRequest||!$('text-export-dialog').open)return;
  textExport={text,filename,blob:new Blob([text],{type:'text/plain;charset=utf-8'})};
  $('text-preview').value=text;$('text-export-status').textContent='Ready. Save a .txt file, share it, or copy the text to paste into a chat.';textExportControls(false);
 }catch(e){if(request===textExportRequest&&$('text-export-dialog').open)$('text-export-status').textContent='Could not prepare the export: '+e.message;}
};
$('text-export-dialog').addEventListener('close',()=>{++textExportRequest;textExport=null;textExportBusy=false;});
$('text-save').onclick=()=>{
 if(!textExport||textExportBusy)return;
 try{
  const url=URL.createObjectURL(textExport.blob),a=node('a');a.href=url;a.download=textExport.filename;document.body.append(a);
  try{a.click();}finally{a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);}
  $('text-export-status').textContent='Text file prepared. Save it to Files. If a download is unavailable, try Share or Copy text.';
 }catch(e){$('text-export-status').textContent='Could not download. Try Share or Copy text.';}
};
$('text-share').onclick=async()=>{
 if(!textExport||textExportBusy)return;
 const request=textExportRequest,snapshot=textExport;textExportBusy=true;textExportControls(true);
 try{
  let data={title:'Restaurant notebook',text:snapshot.text};
  if(typeof File==='function'&&typeof navigator.canShare==='function'){
   const file=new File([snapshot.blob],snapshot.filename,{type:'text/plain'});
   if(navigator.canShare({files:[file]}))data={files:[file]};
  }
  // Call from this click, without asynchronous preparation, for iPhone activation.
  await navigator.share(data);
  if(request===textExportRequest)$('text-export-status').textContent='Share sheet completed.';
 }catch(e){if(request===textExportRequest)$('text-export-status').textContent=e.name==='AbortError'?'Sharing canceled. Your notebook is unchanged.':'Sharing is unavailable here. Try Save .txt or Copy text.';}
 finally{if(request===textExportRequest){textExportBusy=false;textExportControls(false);}}
};
$('text-copy').onclick=async()=>{
 if(!textExport||textExportBusy)return;
 const request=textExportRequest,snapshot=textExport;textExportBusy=true;textExportControls(true);
 try{
  if(!navigator.clipboard?.writeText)throw Error('Clipboard unavailable');
  await navigator.clipboard.writeText(snapshot.text);
  if(request===textExportRequest)$('text-export-status').textContent='Copied. You can now paste your notebook into a chat.';
 }catch{
  if(request===textExportRequest){selectExportText();let copied=false;try{copied=document.execCommand?.('copy')===true;}catch{}
   $('text-export-status').textContent=copied?'Copied. You can now paste your notebook into a chat.':'Text selected. Touch and hold the text, then choose Copy (or press Ctrl/Cmd+C).';}
 }finally{if(request===textExportRequest){textExportBusy=false;textExportControls(false);}}
};
function renderTrash(){$('trash-list').replaceChildren();const trashed=rows.filter(r=>r.deletedAt);if(!trashed.length)$('trash-list').append(node('p','Nothing in Trash.'));trashed.forEach(r=>$('trash-list').append(card(r,true)));}
$('trash').onclick=()=>{renderTrash();$('trash-dialog').showModal();};
$('persist').onclick=async()=>{try{$('persist-status').textContent=navigator.storage?.persist?(await navigator.storage.persist()?'Durable storage granted. Backups are still important.':'This browser did not grant durable storage. Keep regular backups.'):'This browser does not support durable-storage requests. Keep regular backups.';}catch(e){$('persist-status').textContent='Storage request unavailable. Keep regular backups.';}};
window.tableNotes=Object.freeze({schemaVersion:VERSION,prepareImport(packet){startImport('assistant');$('import-text').value=typeof packet==='string'?packet:JSON.stringify(packet,null,2);$('preview').click();}});
try{await openDB();await reconcilePochaCategories();await roundStoredRatings();await reconcileVisitStatus();const last=await setting('lastExport');window.backupDue=!last||Date.now()-last>7*86400000;await refresh();}catch(e){$('empty').hidden=true;$('restaurants').replaceChildren(node('p','Device storage is unavailable. Your changes cannot be saved. Check browser privacy settings and reload.','error'));for(const b of document.querySelectorAll('button'))b.disabled=true;fail(e);}
privateSharing=await startPrivateSharing().catch(e=>{$('sharing-summary').textContent='Private copy unavailable: '+e.message;});
const canReload=()=>!privateSharing?.busy&&!busy&&!checkingInbox&&!document.querySelector('dialog[open]')&&!pendingCategoryNotes.size&&!document.activeElement?.matches('input,textarea,[contenteditable="true"]');
const updates=await startUpdates({canReload,onWaiting:waiting=>{$('update').hidden=!waiting;},onStatus:text=>$('offline-status').textContent=text});
$('apply-update').onclick=()=>{if(!canReload()){toast('Finish your open form or save before updating.');return;}updates?.apply();};

async function readInbox(){
 const controller=navigator.serviceWorker?.controller;
 if(!controller){const r=await fetch('./api/inbox',{credentials:'same-origin',cache:'no-store',redirect:'error'});return {status:r.status,data:r.ok?await r.json():null};}
 return new Promise((resolve,reject)=>{const channel=new MessageChannel();const timer=setTimeout(()=>{channel.port1.close();reject(Error('Inbox check timed out.'));},15000);channel.port1.onmessage=event=>{clearTimeout(timer);channel.port1.close();resolve(event.data);};controller.postMessage({type:'CHECK_ASSISTANT_INBOX'},[channel.port2]);});
}
async function checkInbox(){
 if(onGitHubPages()){$('inbox-connect').hidden=true;$('inbox-check').hidden=true;$('inbox-status').textContent='Use Force pull list to receive assistant entries. Sign-in opens in a separate window; your notebook stays here.';return;}
 if(checkingInbox||busy||document.querySelector('dialog[open]'))return;
 checkingInbox=true;$('inbox-check').disabled=true;
 try{
  const result=await readInbox();$('inbox-connect').hidden=result.status!==401;
  if(result.status===401){$('inbox-status').textContent='Connect your ChatGPT account once to receive assistant entries. Your notebook stays local.';return;}
  if(result.status===404){$('inbox-status').textContent='Assistant inbox is available in the hosted Restaurants app.';$('inbox-connect').hidden=false;$('inbox-connect').href='https://table-notes-restaurants.asar1111.chatgpt.site/';$('inbox-connect').textContent='Open hosted Restaurants';return;}
  if(result.status!==200)throw Error('Inbox unavailable. Your notebook is still available offline.');
  if(busy||document.querySelector('dialog[open]'))return;
  const packets=result.data?.packets;if(!Array.isArray(packets)||packets.length>20)throw Error('Invalid inbox response.');
  let added=0;
  for(const packet of packets){
   const parsed=parseImport(JSON.stringify(packet.packet));if(parsed.some(r=>r.error))throw Error('An inbox delivery has invalid restaurant fields.');
   added+=await mergeDelivery(packet.id,parsed.map(r=>r.value));
   // Only receipt IDs leave the device. No notebook records are uploaded.
   const ack=await fetch('./api/inbox/ack',{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({ids:[packet.id]})});
   if(!ack.ok)throw Error('Entries saved locally; inbox receipt will be retried.');
  }
  await refresh();const saved=rows.filter(r=>!r.deletedAt).length;$('inbox-status').textContent=added?`${added} new restaurants saved on this device. ${saved} total.`:`Inbox up to date · ${saved} ${saved===1?'restaurant':'restaurants'} saved on this device.`;
  if(added)maps.locateMissing();
  if(added)toast(`${added} new restaurants from your assistant.`);
 }catch(e){await refresh().catch(()=>{});$('inbox-status').textContent=e.message;}
 finally{checkingInbox=false;$('inbox-check').disabled=false;}
}
$('inbox-check').onclick=checkInbox;
$('assistant-mark-seen').onclick=async()=>{
 try{await markAssistantSeen(rows.filter(r=>r.assistantNew).map(r=>r.id));}
 catch(e){fail(e);return;}
 try{await refresh();}
 catch{toast('Assistant entries marked as seen. Reload the app to refresh the list.');}
};
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')checkInbox();});
window.addEventListener('pageshow',()=>checkInbox());
for(const dialog of document.querySelectorAll('dialog'))if(dialog.id!=='tools-dialog')dialog.addEventListener('close',()=>checkInbox());
await checkInbox();


function tastings(notes){
 const {items,general}=tastingNotes(notes);
 const detail=node('details',undefined,'tasting-notes'),summary=node('summary',items.length?`Tasting notes · ${items.length}`:'Tasting notes');detail.append(summary);
 for(const item of items){const row=node('div',undefined,'tasting-row'),title=node('span',item.name,'tasting-name'),score=node('span',String(roundQuarter(item.rating)),'tasting-score');score.append(node('small',' / 5'));row.append(title,score);if(item.comment)row.append(node('p',item.comment,'tasting-comment'));detail.append(row);}
 if(general.length)detail.append(node('p',general.join('\n'),'tasting-general'));return detail;
}

$('github-pull').onclick=async()=>{
 if(checkingInbox||busy||document.querySelector('dialog[open]')){toast('Finish the open form before pulling.');return;}
 const previousIds=new Set(rows.map(row=>row.id));
 checkingInbox=true;$('github-pull').disabled=true;$('inbox-check').disabled=true;let saved=0,totalPackets=0,skippedExpired=0,skippedAcknowledged=0,recoveredExpired=0,cursor='';
 try{
  inbox.open();
  do{
  const response=await inbox.request('./api/github/pull'+(cursor?'?after='+encodeURIComponent(cursor):''),{method:'POST',credentials:'same-origin',cache:'no-store'}),data=await response.json();
  if(!response.ok)throw Error(data.error||'GitHub pull failed.');
  if(!Array.isArray(data.packets)||data.packets.length>20||data.nextCursor!=null&&(typeof data.nextCursor!=='string'||! /^[A-Za-z0-9_-]{8,100}\.json$/.test(data.nextCursor)||data.nextCursor<=cursor))throw Error('Invalid GitHub response.');
  totalPackets+=data.packets.length;skippedExpired+=data.skippedExpired||0;skippedAcknowledged+=data.skippedAcknowledged||0;
  if(data.unmatched&&!data.nextCursor&&!totalPackets)throw Error('A list is waiting for a different ChatGPT account. Sign in with the account used in this chat.');
  for(const packet of data.packets){
   const parsed=parseImport(JSON.stringify(packet.packet));if(parsed.some(r=>r.error))throw Error('Invalid GitHub entry fields.');
   const deliveryKey='github:'+packet.id,alreadySaved=await setting('delivery:'+deliveryKey);
   if(packet.recoveredExpired)recoveredExpired++;
   if(!alreadySaved){
    saved+=await mergeDelivery(deliveryKey,parsed.map(r=>r.value),!packet.recoveredExpired&&packet.packet.updateRatings===true,!packet.recoveredExpired);
    const verified=new Set((await all()).map(key));if(parsed.some(r=>!verified.has(key(r.value))))throw Error('Device storage verification failed. The GitHub file has been kept.');
   }
   const ack=await inbox.request('./api/github/ack',{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:packet.id,receipt:packet.receipt,receiptToken:packet.receiptToken})});
   const result=await ack.json();if(!ack.ok||!result.acknowledged)throw Error(result.error||'Saved locally; GitHub acknowledgement failed. Pull again to retry.');
  }
  cursor=data.nextCursor||'';
  $('inbox-status').textContent=`${saved} new restaurants saved locally · ${totalPackets} deliveries checked${cursor?' · pulling next batch…':''}`;
  }while(cursor);
  await refresh();
  if(saved&&$('sort').value!=='top'){
   const delivered=rows.filter(row=>!row.deletedAt&&!previousIds.has(row.id));
   // Keep an existing collection that shows this delivery, otherwise use its
   // regional tab. Mixed deliveries remain available through both tabs.
   if(delivered.length&&!regionRows(delivered,collection).length)collection=delivered.some(row=>restaurantCountry(row)==='United States')?'us':'international';
   selectedCountry='';selectedCity='';visitFilter='all';view='list';$('search').value='';$('map-cuisine').value='';render();
  }
  if(totalPackets)maps.locateMissing();
  inbox.close();
  const message=(totalPackets?`${saved} new restaurants saved locally. Existing entries preserved${recoveredExpired?`; ${recoveredExpired} older deliveries checked for missing entries`:''}. GitHub deletion acknowledged; cleanup is scheduled.`:`No new GitHub lists waiting. ${rows.filter(r=>!r.deletedAt).length} restaurants on this device.`)+(skippedExpired?` ${skippedExpired} expired deliveries skipped; ask your assistant to resend if needed.`:'')+(skippedAcknowledged?` ${skippedAcknowledged} previously acknowledged deliveries skipped.`:'');$('inbox-status').textContent=message;toast(message);
 }catch(e){await refresh().catch(()=>{});$('inbox-status').textContent=e.message;toast(e.message);}
 finally{checkingInbox=false;$('github-pull').disabled=false;$('inbox-check').disabled=false;}
};
