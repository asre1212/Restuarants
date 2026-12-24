import test from 'node:test';
import assert from 'node:assert/strict';
import sprite from '../cuisines.js';
import {sketchFor} from '../gallery.js';

test('gallery maps only recognized categories and never changes data',()=>{
  for(const [cuisine,id] of [
    ['Pizza','pizza'],['Italian / Pizza','pizza'],['Korean / Pocha','korean'],
    ['Pocha','korean'],['Japanese / Sushi','japanese'],['Japanese / Italian','other'],
    ['French, Mexican','other'],['Unknown','other'],['../untrusted#url','other']
  ]) {
    const row = Object.freeze({city:'NYC',cuisine});
    assert.equal(sketchFor(row),id);
  }
});

test('each of the 13 trusted local symbols is reachable',()=>{
  const ids=[...sprite.matchAll(/<symbol id="cuisine-([^"]+)"/g)].map(m=>m[1]);
  assert.equal(new Set(ids).size,13);
  assert.doesNotMatch(sprite,/<script|href=|<foreignObject|<image/i);
  for (const cuisine of ids) assert.equal(sketchFor({cuisine}),cuisine);
});
