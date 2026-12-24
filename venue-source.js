// Wikimedia Action API. Only a public venue name and public entity/file IDs
// leave the browser. City and country are compared locally.
import {canonicalCountry, isNYC, norm, restaurantCountry} from './core.js';

const DATA = 'www.wikidata.org';
const COMMONS = 'commons.wikimedia.org';
const types = new Set(['Q11707','Q30022','Q187456','Q1311064','Q274393']);
const normalize = s => norm(s).replace(/[’‘]/g,"'").replace(/\s+/g,' ');
const cityName = s => isNYC(s) ? 'new york city' : normalize(s);
const id = s => /^Q[1-9]\d*$/.test(s);
const DAY = 86400000;
export const PHOTO_LIMIT = 450000;
export const PHOTO_TTL = 30 * DAY;
export const MISS_TTL = 7 * DAY;

export function identity({name,city,country}) {
  if (typeof name !== 'string' || typeof city !== 'string') return null;
  name = name.trim();
  // Skip free-form, address-like and contact fields mistakenly used as names.
  if (!city.trim() || name.length < 3 || name.length > 110 ||
      /[\r\n@<>]|https?:|www\.|\d{7}|\b(?:password|reservation|confirmation)\b/i.test(name)) return null;
  const place = cityName(city);
  const nation = norm(restaurantCountry({country,city}));
  return {name,place,nation,key:JSON.stringify([normalize(name),place,nation])};
}

function values(entity, property) {
  return (entity.claims?.[property] || []).filter(s => s.rank !== 'deprecated' &&
    !s.qualifiers?.P582 && s.mainsnak?.snaktype === 'value')
    .map(s => s.mainsnak.datavalue?.value).filter(Boolean);
}

const ids = (entity,p) => values(entity,p).map(v=>v.id).filter(id);

export function candidate(search, venue) {
  if (!Array.isArray(search.search) || search['search-continue'] != null) return null;
  const exact = search.search.filter(x => normalize(x.label) === normalize(venue.name));
  return exact.length === 1 && id(exact[0].id) ? exact[0].id : null;
}

export function venueEvidence(entity, venue) {
  if (!entity || normalize(entity.labels?.en?.value) !== normalize(venue.name)) return null;
  if (!ids(entity,'P31').some(t => types.has(t)) || values(entity,'P576').length ||
      /\b(chain|franchise|former|defunct)\b/i.test(entity.descriptions?.en?.value || '')) return null;
  const places = ids(entity,'P131'), countries = ids(entity,'P17');
  const images = values(entity,'P18');
  const coordinates = values(entity,'P625');
  if (!places.length || places.length > 5 || countries.length !== 1 ||
      coordinates.length !== 1 || !Number.isFinite(coordinates[0].latitude) ||
      !Number.isFinite(coordinates[0].longitude) || images.length !== 1) return null;
  const file = images[0];
  if (typeof file !== 'string' || !/^[^|#<>\n]{1,245}\.(?:jpe?g|png)$/i.test(file) ||
      /\b(logo|menu|portrait|map|flag|drawing|illustration|advertisement)\b/i.test(file.replaceAll('_',' '))) return null;
  return {file, places, country:countries[0]};
}

export function sameLocation(evidence, entities, venue) {
  const label = key => entities[key]?.labels?.en?.value;
  return evidence.places.some(key => label(key) && cityName(label(key)) === venue.place) &&
    (!venue.nation || norm(canonicalCountry(label(evidence.country))) === venue.nation);
}

function plain(value) {
  // Metadata may contain markup. Never insert HTML or load embedded resources.
  return String(value || '').replace(/<[^>]*>/g,' ').replace(/&amp;/g,'&')
    .replace(/&#39;|&apos;/g,"'").replace(/&quot;/g,'"').replace(/\s+/g,' ').trim();
}

function canonicalLicense(url) {
  const match = /^https?:\/\/creativecommons\.org\/(licenses\/(?:by|by-sa)\/(?:2\.0|2\.5|3\.0|4\.0)|publicdomain\/zero\/1\.0)\/?$/i.exec(url);
  return match && 'https://creativecommons.org/' + match[1].toLowerCase() + '/';
}

export function attribution(page, file) {
  const info = page?.imageinfo?.[0], meta = info?.extmetadata;
  if (page?.imagerepository !== 'local' || page.title?.replaceAll('_',' ') !== 'File:'+file.replaceAll('_',' ') ||
      !meta || !['image/jpeg','image/png'].includes(info.mime) ||
      !(info.thumbwidth > 0 && info.thumbwidth <= 640 && info.thumbheight > 0 && info.thumbheight <= 900)) return null;
  const license = canonicalLicense(meta.LicenseUrl?.value);
  const label = plain(meta.LicenseShortName?.value);
  const creator = plain(meta.Attribution?.value) || plain(meta.Artist?.value);
  if (!license || !creator || creator.length > 300 || /^(unknown|anonymous|unknown author)$/i.test(creator) ||
      plain(meta.Restrictions?.value) || !/^CC (?:BY(?:-SA)? [234]\.[05])$|^CC0(?: 1\.0)?$/.test(label)) return null;
  const expected = label.startsWith('CC0') ? 'publicdomain/zero/1.0' : 'licenses/'+label.slice(3).toLowerCase().replace(' ','/');
  if (!license.endsWith('/'+expected+'/')) return null;
  if (!/^https:\/\/commons\.wikimedia\.org\/wiki\/File:/.test(info.descriptionurl) ||
      !/^https:\/\/(?:upload|thumb)\.wikimedia\.org\/wikipedia\/commons\/thumb\//.test(info.thumburl)) return null;
  return {file,creator,license,label,source:info.descriptionurl,thumb:info.thumburl};
}

async function bounded(response, limit) {
  if (Number(response.headers.get('Content-Length')) > limit || !response.body) {
    await response.body?.cancel();
    throw Error('Invalid response size');
  }
  const reader = response.body.getReader(), parts = [];
  let size = 0;
  for (;;) {
    const {done,value} = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) { await reader.cancel(); throw Error('Response too large'); }
    parts.push(value);
  }
  return new Blob(parts, {type:response.headers.get('Content-Type')?.split(';')[0]});
}

export async function lookup(venue, signal, request = fetch) {
  const options = {signal,credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',cache:'no-store'};
  async function get(url, api = true) {
    const headers = api ? {'Api-User-Agent':'RestaurantNotebook/1.0 (https://github.com/asre1212/Restuarants)'} : {};
    const response = await request(url,{...options,headers});
    if (!response.ok) {
      const error = Error('Wikimedia unavailable');
      if ([429,503].includes(response.status)) error.retry = Math.max(60,Number(response.headers.get('Retry-After'))||60);
      throw error;
    }
    return response;
  }
  async function api(host,params) {
    const query = new URLSearchParams({format:'json',origin:'*',...params});
    const response = await get('https://'+host+'/w/api.php?'+query);
    const data = JSON.parse(await (await bounded(response,600000)).text());
    if (data.error) throw Error('Wikimedia API error');
    return data;
  }
  const search = await api(DATA,{action:'wbsearchentities',language:'en',limit:10,search:venue.name});
  const key = candidate(search, venue);
  if (!key) return null;
  const entity = await api(DATA,{action:'wbgetentities',ids:key,props:'claims|labels|descriptions',languages:'en'});
  const evidence = venueEvidence(entity.entities[key], venue);
  if (!evidence) return null;
  const location = await api(DATA,{action:'wbgetentities',ids:[...evidence.places,evidence.country].join('|'),props:'labels',languages:'en'});
  if (!sameLocation(evidence, location.entities, venue)) return null;
  const commons = await api(COMMONS,{action:'query',titles:'File:'+evidence.file,prop:'imageinfo',
    iiprop:'url|extmetadata|mime|size',iiurlwidth:500,iiextmetadatalanguage:'en'});
  const pages = Object.values(commons.query.pages);
  if (pages.length !== 1) return null;
  const credit = attribution(pages[0],evidence.file);
  if (!credit) return null;
  const {thumb,...rights} = credit;
  const response = await get(thumb,false);
  if (!/^image\/(jpeg|png|webp)(;|$)/i.test(response.headers.get('Content-Type'))) return null;
  const blob = await bounded(response,PHOTO_LIMIT);
  // Keep Wikimedia's compressed rendition intact. No canvas re-encoding.
  const bitmap = await createImageBitmap(blob);
  const valid = bitmap.width <= 640 && bitmap.height <= 900;
  bitmap.close();
  return valid ? {...rights,blob} : null;
}
