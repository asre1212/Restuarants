import {test} from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';
import {cache} from '../venue-photos.js';
import {identity,candidate,venueEvidence,sameLocation,attribution,lookup,PHOTO_LIMIT} from '../venue-source.js';

const venue = identity({name:'Table One',city:'NYC',notes:'private'});
const label = value => ({labels:{en:{value}}});
const claim = value => [{mainsnak:{snaktype:'value',datavalue:{value}}}];
const claims = {P131:claim({id:'Q60'}),P17:claim({id:'Q30'}),P31:claim({id:'Q11707'}),
  P625:claim({latitude:40,longitude:-73}),P18:claim('Table.jpg')};
const entity = {...label(venue.name),claims};
const locations = {Q60:label('New York City'),Q30:label('United States of America')};
const info = {mime:'image/jpeg',thumbwidth:500,thumbheight:320,
  thumburl:'https://upload.wikimedia.org/wikipedia/commons/thumb/a/b/Table.jpg/500px-Table.jpg',
  descriptionurl:'https://commons.wikimedia.org/wiki/File:Table.jpg',
  extmetadata:{LicenseUrl:{value:'https://creativecommons.org/licenses/by/4.0/'},
    LicenseShortName:{value:'CC BY 4.0'},Artist:{value:'<a>Creator</a>'}}};
const page = {imagerepository:'local',title:'File:Table.jpg',imageinfo:[info]};
test('requires a single exact result and ignores sensitive or incomplete input',()=>{
  const item={label:venue.name,id:'Q1'};
  assert.equal(candidate({search:[item]},venue),'Q1');
  for (const result of [{search:[]},{search:[item,item]},{search:[item],'search-continue':10},{search:[{...item,label:'Table'}]}])
    assert.equal(candidate(result,venue),null);
  assert.equal(identity({name:'a@email.org',city:'NYC'}),null);
  assert.equal(identity({name:'Table'}),null);
  assert.ok(!JSON.stringify(venue).includes('private'));
});
test('restaurant, single image, coordinates, city and country must agree',()=>{
  const ev=venueEvidence(entity,venue);
  assert.ok(sameLocation(ev,locations,venue));
  assert.ok(!sameLocation(ev,{...locations,Q60:label('Boston')},venue));
  assert.ok(!sameLocation(ev,{...locations,Q30:label('Canada')},venue));
  for(const diff of [{P31:claim({id:'Q5'})},{P18:[]},{P18:claim('Table logo.png')},{P625:[]},{P18:[...claims.P18,...claims.P18]}])
    assert.equal(venueEvidence({...entity,claims:{...claims,...diff}},venue),null);
  assert.equal(venueEvidence({...entity,descriptions:{en:{value:'restaurant chain'}}},venue),null);
});
test('only linked, credited and explicitly licensed Commons thumbnails',()=>{
  assert.equal(attribution(page,'Table.jpg').creator,'Creator');
  assert.equal(attribution(page,'Other.jpg'),null);
  for(const diff of [{thumbwidth:900},{thumburl:'https://elsewhere.example/'},{descriptionurl:'javascript:alert(1)'},
    ...[{LicenseUrl:null},{LicenseShortName:{value:'CC BY-SA 4.0'}},{Artist:null},{Restrictions:{value:'limited'}}]
      .map(x=>({extmetadata:{...info.extmetadata,...x}}))])
    assert.equal(attribution({...page,imageinfo:[{...info,...diff}]},'Table.jpg'),null);
});
test('anonymous bounded requests reject oversized photos and respect server backoff',async()=>{
  const replies=[{search:[{label:venue.name,id:'Q1'}]},{entities:{Q1:entity}},{entities:locations},{query:{pages:{1:page}}}];
  await assert.rejects(lookup(venue,null,async(url,options)=>{
    assert.equal(options.credentials,'omit');
    assert.equal(options.referrerPolicy,'no-referrer');
    assert.doesNotMatch(url,/private|NYC|new.york/i);
    return replies.length?Response.json(replies.shift()):new Response(new Uint8Array(PHOTO_LIMIT+1),{headers:{'Content-Type':'image/jpeg'}});
  }),/too large|response size/);
  await assert.rejects(lookup(venue,null,async()=>new Response('',{status:429,headers:{'Retry-After':'92'}})),{retry:92});
});
test('independent cache bounds count and bytes, retries misses and clears',async()=>{
  const put=(key,size)=>cache('save',{key,created:key,photo:size?{blob:new Blob([new Uint8Array(size)])}:null});
  await put(0,100);
  for(let i=1;i<=81;i++)await put(i);
  assert.ok((await cache('read',0)).photo);
  assert.ok(await cache('read',1));
  assert.ok(await cache('read',2));
  await put(82,PHOTO_LIMIT+1);
  assert.equal(await cache('read',82),undefined);
  for(let i=83;i<=109;i++)await put(i,PHOTO_LIMIT);
  assert.equal(await cache('read',83),undefined);
  await cache('retry');
  assert.equal(await cache('read',81),undefined);
  assert.ok(await cache('read',109));
  await cache('clear');
  assert.equal(await cache('read',109),undefined);
});
test('NYC accepts verified borough identifiers, aliases and specialist restaurant types',()=>{
  const named = {...entity,...label('Table One Pizza'),aliases:{en:[{value:'Table One'}]},
    claims:{...claims,P31:claim({id:'Q1501212'}),P131:claim({id:'Q11299'})}};
  const evidence=venueEvidence(named,venue);
  assert.ok(evidence);
  assert.ok(sameLocation(evidence,{...locations,Q11299:label('Manhattan')},venue));
  assert.ok(!sameLocation(evidence,{...locations,Q11299:label('Boston')},venue));
  assert.ok(!sameLocation(evidence,{...locations,Q11299:label('Manhattan')},{...venue,place:'brooklyn'}));
  assert.equal(venueEvidence({...named,aliases:{}},venue),null);
});
test('a brand needs local branch evidence and cannot borrow another location',async()=>{
  const {nearBranch}=await import('../venue-source.js');
  const point={latitude:40.73,longitude:-74};
  assert.ok(!nearBranch(venue,point));
  assert.ok(nearBranch({...venue,...point},point));
  assert.ok(!nearBranch({...venue,...point,latitude:40.74},point));
});
test('a missing result stays a miss, API overload is a temporary failure',async()=>{
  const replies=[{search:[]},{entities:{'-1':{missing:''}}}];
  assert.equal(await lookup(venue,null,async()=>Response.json(replies.shift())),null);
  await assert.rejects(lookup(venue,null,async()=>Response.json({error:{code:'cirrussearch-too-busy-error'}})),{retry:60});
});
