import {JSDOM} from 'jsdom';
import {indexedDB} from 'fake-indexeddb';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {clean,restaurantCountry,regionRows,parseImport} from '../core.js';
const dom=new JSDOM(fs.readFileSync(new URL('../index.html',import.meta.url),'utf8'),{url:'http://localhost:8080/'});
Object.assign(globalThis,{window:dom.window,document:dom.window.document,indexedDB});
Object.defineProperty(globalThis,'navigator',{value:dom.window.navigator,configurable:true});Object.defineProperty(navigator,'onLine',{value:false});
dom.window.HTMLDialogElement.prototype.showModal=function(){this.open=true;};dom.window.HTMLDialogElement.prototype.close=function(){this.open=false;};
globalThis.fetch=async()=>({status:401,ok:false});
const db=await import('../db.js');await db.openDB();
const places=[['a','Cleveland Bistro','Cleveland',4,0],['b','NYC Sushi','NYC',null,1],['c','Paris Bistro','Paris',4.75,2],['d','Nice Bistro','Nice',null,0],['e','London Bistro','London',3,1],['f','Unknown Bistro','Springfield',null,0]];
await db.write(places.map(([id,name,city,rating,michelinStars])=>({id,...clean({name,city,cuisine:'Bistro',rating,michelinStars,notes:'Original notes'} )})));
await import('../app.js');
document.getElementById('layout').click(); // Exercise the cuisine view.

const $=id=>document.getElementById(id),change=(id,value)=>{$(id).value=value;$(id).dispatchEvent(new dom.window.Event('change',{bubbles:true}));},names=()=>[...document.querySelectorAll('#restaurants .card h3')].map(el=>el.textContent),options=id=>[...$(id).options].map(o=>o.value);
const before=JSON.stringify(await db.all());
assert.deepEqual(names(),['Cleveland Bistro','NYC Sushi','Unknown Bistro']);assert.equal($('country-help').hidden,false);
assert.ok($('backup-notice').closest('#tools-dialog'));assert.equal(document.querySelector('main #backup-notice'),null);
assert.equal($('backup-notice').hidden,false);$('dock-tools').click();assert.equal($('tools-dialog').open,true);$('tools-dialog').close();
change('city-filter','NYC');assert.deepEqual(names(),['NYC Sushi']);change('visit-filter','visited');assert.deepEqual(names(),[]);change('visit-filter','all');
$('tab-international').click();assert.equal($('city-filter').value,'');assert.equal($('country-filter-label').hidden,false);assert.deepEqual(options('country-filter'),['','__unknown','France','United Kingdom']);
change('country-filter','France');assert.deepEqual(options('city-filter'),['','Nice','Paris']);assert.deepEqual(names(),['Paris Bistro','Nice Bistro']);
change('visit-filter','to-try');assert.deepEqual(names(),['Nice Bistro']);change('visit-filter','all');change('city-filter','Paris');assert.deepEqual(names(),['Paris Bistro']);
$('filter-dropdown').open=true;$('search').value='does not exist';$('search').dispatchEvent(new dom.window.Event('input'));assert.deepEqual(names(),[]);assert.equal($('filter-count').textContent,'2');assert.match($('criteria-list').textContent,/France · Paris/);
$('filter-dropdown').dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));assert.equal($('filter-dropdown').open,false);
$('search').value='';$('search').dispatchEvent(new dom.window.Event('input'));change('country-filter','United Kingdom');assert.equal($('city-filter').value,'');assert.deepEqual(names(),['London Bistro']);
$('tab-michelin').click();assert.deepEqual(names(),['Paris Bistro','London Bistro','NYC Sushi']);change('country-filter','United States');assert.deepEqual(names(),['NYC Sushi']);
$('tab-all').click();assert.equal($('country-filter').value,'');assert.equal($('country-filter-label').hidden,true);assert.deepEqual(names(),['Cleveland Bistro','NYC Sushi','Unknown Bistro']);
assert.equal(JSON.stringify(await db.all()),before);
assert.equal(restaurantCountry({city:'Paris',country:'UNITED STATES'}),'United States');assert.equal(restaurantCountry({city:'Springfield'}),'');assert.equal(regionRows([{city:'Paris',country:'US'}],'us').length,1);
const packet=parseImport('name,city,country,cuisine\nTest,Unknown,Japan,Bistro')[0];assert.equal(packet.value.country,'Japan');assert.equal(parseImport(JSON.stringify([packet.value]))[0].value.country,'Japan');
// Reset restores the collection, brings focus back to search and does not change data.
$('tab-international').click();
change('country-filter','France');
change('map-cuisine','Bistro');
assert.ok(document.querySelector('#restaurants > details').open);
change('sort','worst');
change('visit-filter','visited');
$('search').value='impossible';
$('search').dispatchEvent(new dom.window.Event('input'));
assert.ok(document.querySelector('.no-results'));
$('clear-filters').click();
assert.equal(document.activeElement,$('search'));
assert.equal($('sort').value,'best');
assert.equal($('criteria-list').parentElement.hidden,true);
assert.deepEqual(names(),['Paris Bistro','London Bistro','Nice Bistro','Unknown Bistro']);
$('dock-add').click();
$('notes').value='Dish — 4.2/5\nDessert — 4.6/5\nNo score';
$('notes').dispatchEvent(new dom.window.Event('input'));
assert.equal($('rating').value,'');
$('use-average').click();
assert.equal($('rating').value,'4.5');
$('rating').value='0';
$('rating').dispatchEvent(new dom.window.Event('input'));
assert.equal($('use-average').hidden,true);
assert.equal($('visited-label').hidden,true);
$('editor').close();
assert.equal(JSON.stringify(await db.all()),before);
// Post-delivery navigation uses current collection tabs, not the retired all state.
const deliveries=[{label:'us',start:'tab-international',selected:'tab-all',restaurants:[{name:'Synthetic delivered NYC',city:'NYC',cuisine:'French'}]},{label:'international',start:'tab-all',selected:'tab-international',restaurants:[{name:'Synthetic delivered Paris',city:'Paris',cuisine:'French'}]},{label:'mixed',start:'tab-michelin',selected:'tab-all',restaurants:[{name:'Synthetic mixed NYC',city:'NYC',cuisine:'French'},{name:'Synthetic mixed Paris',city:'Paris',cuisine:'French'}]}];
for(const delivery of deliveries){
 $(delivery.start).click();change('visit-filter','visited');$('search').value='no delivery matches';$('search').dispatchEvent(new dom.window.Event('input'));
 $('view-map').click();let acknowledgements=0,empty=false;
 globalThis.fetch=async(input,options)=>{
  if(String(input).includes('/api/github/pull'))return {ok:true,json:async()=>({packets:empty?[]:[{id:'synthetic-navigation-'+delivery.label,receipt:'synthetic-receipt',receiptToken:'synthetic-token',packet:{format:'restaurant-log-import',version:1,restaurants:delivery.restaurants}}],nextCursor:null})};
  if(String(input).includes('/api/github/ack')){acknowledgements++;assert.ok((await db.all()).some(r=>r.name===delivery.restaurants[0].name));return {ok:true,json:async()=>({acknowledged:true})};}
  return {ok:false,status:401};
 };
 await $('github-pull').onclick();
 assert.equal(document.querySelectorAll('.collection-tabs [aria-selected=true]').length,1);assert.equal($(delivery.selected).getAttribute('aria-selected'),'true');
 assert.equal($('search').value,'');assert.equal($('visit-filter').value,'all');assert.equal($('city-filter').value,'');assert.equal($('country-filter').value,'');assert.equal($('map-cuisine').value,'');assert.equal($('restaurants').hidden,false);
 for(const row of delivery.restaurants){$(row.city==='NYC'?'tab-all':'tab-international').click();assert.ok(names().includes(row.name));}
 assert.equal(await db.setting('delivery:github:synthetic-navigation-'+delivery.label),true);
 const saved=JSON.stringify(await db.all()),tab=document.querySelector('.collection-tabs [aria-selected=true]').id;
 change('map-cuisine','French');await $('github-pull').onclick();assert.equal(acknowledgements,2);assert.equal(JSON.stringify(await db.all()),saved);assert.equal(document.querySelector('.collection-tabs [aria-selected=true]').id,tab);assert.equal($('map-cuisine').value,'French');
 empty=true;await $('github-pull').onclick();assert.equal(JSON.stringify(await db.all()),saved);assert.equal(document.querySelector('.collection-tabs [aria-selected=true]').id,tab);assert.equal($('map-cuisine').value,'French');
}
// Existing Arrow/Home/End navigation still selects a tab and moves focus.
$('tab-all').focus();$('tab-all').dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));assert.equal(document.activeElement,$('tab-international'));assert.equal($('tab-international').getAttribute('aria-selected'),'true');
$('tab-international').dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'End',bubbles:true}));assert.equal(document.activeElement,$('tab-michelin'));
$('tab-michelin').dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'Home',bubbles:true}));assert.equal(document.activeElement,$('tab-all'));
for(const original of JSON.parse(before))assert.deepEqual((await db.all()).find(r=>r.id===original.id),original);
console.log('PASS: country/city/visit/search composition, post-delivery regional tabs, new-row filter reset, receipt retry/empty pull preservation, keyboard navigation and unchanged existing records.');process.exit(0);
