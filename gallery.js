import {createVenuePhotos} from './venue-photos.js';
import artwork from './cuisines.js';
import {canonicalCuisine, isKoreanPocha, isToTry, norm, sortRestaurants} from './core.js';

const cuisines = new Set(['japanese','korean','pizza','italian','french','mediterranean',
  'mexican','chinese','indian','seafood','bakery','steakhouse']);
const specialties = new Map([
  ['sushi','japanese'], ['ramen','japanese'], ['japanese / sushi','japanese'],
  ['korean bbq','korean'], ['pocha','korean'], ['dim sum','chinese'],
  ['bakery / pastry','bakery'], ['steak','steakhouse']
]);

// Never form a URL from a user-entered category or rewrite the stored label.
export function sketchFor(row) {
  const value = norm(canonicalCuisine(row.city, row.cuisine));
  if (isKoreanPocha(value)) return 'korean';
  return cuisines.has(value) ? value : specialties.get(value) || 'other';
}

function sketch(row) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  const use = document.createElementNS(ns, 'use');
  svg.setAttribute('viewBox','0 0 200 125');
  svg.setAttribute('aria-hidden','true');
  svg.setAttribute('class','sketch');
  use.setAttribute('href','#cuisine-' + sketchFor(row));
  svg.append(use);
  return svg;
}

export function createGallery({$, node, button, edit, confirmDelete, tastings, render, showMap}) {
  // Only the packaged constant is parsed. Restaurant fields always use textContent.
  const symbols = new window.DOMParser().parseFromString(artwork, 'image/svg+xml').documentElement;
  symbols.setAttribute('class','cuisine-symbols');
  symbols.setAttribute('aria-hidden','true');
  document.body.append(document.importNode(symbols,true));
  const wide = window.matchMedia?.('(min-width: 760px)');
  const pane = $('reading-pane'), dialog = $('place-dialog'), layout = $('layout');
  let selected, displayed = [], grouped = false;
  const tiles = new Map();
  const photos = createVenuePhotos($);

  layout.onclick = () => { grouped = !grouped; render(); };
  function detail(row) {
    const content = node('article', undefined, 'place-content');
    const header = node('div', undefined, 'place-header');
    if (!wide?.matches) header.append(button('‹ Journal', () => dialog.close()));
    header.append(node('span', row.city), button('Edit', () => edit(row)));
    const heading = node('div', undefined, 'place-heading');
    const title = node('h2', row.name);
    title.id = 'place-name';
    heading.append(title);
    if (row.rating != null) {
      const score = node('strong', String(row.rating));
      score.append(node('small', ' / 5'));
      heading.append(score);
    }
    const status = isToTry(row) ? 'To try' : row.rating == null ? 'Visited · unrated' : 'Visited';
    const meta = [row.cuisine, status];
    if (row.michelinStars) meta.push(row.michelinStars + ' Michelin ' + (row.michelinStars === 1 ? 'star' : 'stars'));
    const frame = node('div', undefined, 'venue-frame');
    frame.append(sketch(row));
    const figure = node('div');
    figure.append(frame);
    photos.watch(frame,figure,row,true);
    content.append(header, figure, heading, node('p', meta.join(' · '), 'place-meta'));
    if (row.notes) {
      const notes = tastings(row.notes);
      notes.open = true;
      content.append(notes);
    }
    const quick = (label, dish) => button(label, () => {
      edit(row);
      const notes = $('notes');
      notes.focus();
      notes.setSelectionRange(notes.value.length, notes.value.length);
      $('note-help').textContent = dish ? 'Start a new line for each dish, e.g. Soup — 4.5/5. Add comments after the score.' : 'Add a note on a new line. Your existing notes are kept above.';
    });
    const shortcuts = node('div', undefined, 'place-actions');
    shortcuts.append(quick('+ Add dish', true), quick('+ Add note', false));
    content.append(shortcuts);
    if (row.address) content.append(node('p', row.address, 'place-meta'));
    const actions = node('div', undefined, 'place-actions');
    actions.append(button('Map', () => { if (dialog.open) dialog.close(); showMap(row); }, 'primary'));
    if (row.url) {
      const link = node('a', 'Website ↗');
      link.href = row.url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      actions.append(link);
    }
    actions.append(button('Move to Trash', () => confirmDelete(row)));
    content.append(actions, node('p', 'Stored on this device', 'place-caption'));
    return content;
  }

  function select(row, focus = false) {
    tiles.get(selected)?.removeAttribute('aria-current');
    selected = row.id;
    if (wide?.matches || dialog.open || focus) tiles.get(selected)?.setAttribute('aria-current', 'true');
    const host = wide?.matches ? pane : dialog;
    host.replaceChildren(detail(row));
    host.scrollTop = 0;
    if (host === dialog && !dialog.open) dialog.showModal();
    if (focus && host === pane) pane.focus({preventScroll:true});
  }

  dialog.addEventListener('close', () => {
    if (!dialog.open) dialog.replaceChildren();
    if (!wide?.matches && !dialog.open) tiles.get(selected)?.removeAttribute('aria-current');
    if (!wide?.matches && !dialog.open && document.activeElement === document.body) tiles.get(selected)?.focus({preventScroll:true});
  });
  pane.tabIndex = -1;
  pane.addEventListener('keydown', e => {
    if (e.key === 'Escape') tiles.get(selected)?.focus();
  });

  function adapt() {
    const split = !!wide?.matches && displayed.length > 0;
    const current = displayed.find(row => row.id === selected);
    document.body.classList.toggle('split', split);
    pane.hidden = !split;
    if (split) {
      if (dialog.open) dialog.close();
      dialog.replaceChildren();
      select(current || displayed[0]);
    } else {
      pane.replaceChildren();
      if (!dialog.open) tiles.get(selected)?.removeAttribute('aria-current');
      if (dialog.open) {
        if (current) select(current);
        else dialog.close();
      }
    }
  }
  wide?.addEventListener('change', adapt);

  function drawRankings(rankings) {
    for (const {city, limit, categories} of rankings) {
      const section = node('section', undefined, 'rankings');
      section.append(node('h2', city + ' · Top ' + limit));
      for (const {label, rows} of categories) {
        const list = node('ol');
        for (const row of rows) {
          const item = node('li');
          const link = node('a');
          link.href = '#place-name';
          link.onclick = event => {
            event.preventDefault();
            select(row, true);
          };
          link.append(node('span', row.name), node('strong', row.rating + ' / 5'));
          tiles.set(row.id, link);
          item.append(link);
          list.append(item);
        }
        section.append(node('h3', label), list);
      }
      $('restaurants').append(section);
    }
  }

  function tile(row) {
    const item = node('article', undefined, 'card tile');
    const open = button('', () => select(row, true));
    const art = node('span', undefined, 'tile-art');
    const score = row.rating == null ? (isToTry(row) ? 'To try' : 'Visited · unrated') : '☆ ' + row.rating;
    art.append(sketch(row), node('span', score, 'tile-score'));
    if (row.michelinStars) {
      const stars = node('span', '✿'.repeat(row.michelinStars), 'tile-stars');
      stars.setAttribute('aria-label', row.michelinStars + ' Michelin stars');
      art.append(stars);
    }
    const heading = node('h3');
    const name = node('span', row.name);
    open.append(art, name);
    heading.append(open);
    const meta = node('p', row.cuisine + ' · ' + row.city);
    open.setAttribute('aria-label', [row.name, meta.textContent, score, row.michelinStars ? row.michelinStars+' Michelin stars' : ''].filter(Boolean).join(', '));
    item.append(heading, meta);
    photos.watch(art,item,row);
    tiles.set(row.id, open);
    return item;
  }

  // Sort and filter the complete list, but only mount a few screens of cards.
  // The button is also a keyboard and non-IntersectionObserver fallback.
  const pageSize = 24;
  let observer, mounted = 0, previousQuery;
  function drawPage() {
    const fragment = document.createDocumentFragment();
    const more = button('Show more restaurants', () => append(true), 'more-places');
    function append(focus = false) {
      if (!more.isConnected) return;
      observer?.disconnect();
      const first = mounted;
      const end = Math.min(mounted + pageSize, displayed.length);
      while (mounted < end) fragment.append(tile(displayed[mounted++]));
      more.before(fragment);
      if (focus) tiles.get(displayed[first].id).focus();
      if (mounted === displayed.length) more.remove();
      else observer?.observe(more);
    }
    if (window.IntersectionObserver) {
      observer = new IntersectionObserver(entries => {
        if (entries.some(entry => entry.isIntersecting)) append();
      }, {rootMargin:'700px 0px'});
    }
    const query = JSON.stringify(['search','city-filter','country-filter','map-cuisine','visit-filter','sort'].map(id => $(id).value));
    // Keep short lists in one piece and preserve loaded pages across an edit.
    const initial = displayed.length <= 2 * pageSize ? displayed.length : pageSize;
    const limit = query === previousQuery ? Math.max(initial, mounted) : initial;
    previousQuery = query;
    mounted = 0;
    while (mounted < Math.min(limit, displayed.length)) fragment.append(tile(displayed[mounted++]));
    if (mounted < displayed.length) fragment.append(more);
    $('restaurants').append(fragment);
    if (more.isConnected) observer?.observe(more);
  }

  return function draw(found, collection, view, rows = found, rankings = null) {
    observer?.disconnect();
    photos.reset(rows);
    const active = view === 'list' && !grouped;
    const ranked = view === 'list' && rankings !== null;
    layout.hidden = view !== 'list' || ranked;
    layout.title = grouped ? 'Show gallery' : 'Browse by cuisine and edit category notes';
    layout.setAttribute('aria-label', layout.title);
    layout.setAttribute('aria-pressed', String(grouped));
    layout.querySelector('path').setAttribute('d', grouped ? 'M4 5h2M10 5h10M4 12h2M10 12h10M4 19h2M10 19h10' : 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z');
    $('restaurants').classList.toggle('gallery', active && !ranked);
    tiles.clear();
    displayed = [];
    if (ranked) {
      displayed = found;
      drawRankings(rankings);
    } else if (active) {
      const sorted = collection === 'michelin' ? found : sortRestaurants(found, $('sort').value);
      displayed = [...sorted.filter(row => !isToTry(row)), ...sorted.filter(isToTry)];
      drawPage();
    }
    adapt();
    return ranked || active || view === 'map';
  };
}
