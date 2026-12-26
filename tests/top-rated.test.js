import {test} from 'node:test';
import assert from 'node:assert/strict';
import {topRated} from '../core.js';

test('local rankings cap each canonical cuisine in each city and break ties by name then ID',()=>{
  const rows=[];
  for(const city of ['NYC','Cleveland']){
    for(const cuisine of ['Thai','Korean / Pocha']){
      for(const [id,name,rating] of [['b','A',5],['c','Z',5],['a','A',5],['d','D',3],['e','E',4],['f','F',2]]){
        rows.push({city,cuisine,id:city+cuisine+id,name,rating});
      }
    }
  }
  for(const input of [rows,rows.slice().reverse()]){
    const cities=topRated(input);
    assert.deepEqual(cities.map(g=>g.city),['NYC','Cleveland']);
    for(const {city,categories} of cities){
      assert.deepEqual(categories.map(g=>g.label),['Korean / Pocha','Thai']);
      for(const group of categories)assert.deepEqual(group.rows.map(r=>r.id.slice(-1)),city==='NYC'?['a','b','c','e','d']:['a','b']);
    }
  }
});

test('keep zero and short lists, ignore notes, unrated visits, pending, trash and other cities',()=>{
  const row={city:'New York City',cuisine:'Italian / Pizza',name:'Zero',id:'zero',rating:0};
  const cities=topRated([row,{...row,rating:5,deletedAt:'today'},{...row,rating:5,city:'Boston'},
    {...row,rating:null,tags:['Visited'],notes:'5/5'},{...row,rating:null,tags:['To try']}]);
  assert.deepEqual(cities,[{city:'NYC',limit:5,categories:[{label:'Pizza',rows:[row]}]}]);
});
