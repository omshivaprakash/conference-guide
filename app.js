const byId = id => document.getElementById(id);
// Same layout as FilmFest and LitFest Guide: chips pick a stream (like a festival there); "All" opens the home page.
const streamTabs = { discover: 'Discover', list: 'Conferences', map: 'Map' };
const allTabs = { list: 'Conferences', map: 'Map' };
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
let streamId = '';
let view = 'home';

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}
function button(text, className, action) {
  const node = element('button', text, className);
  node.type = 'button';
  node.addEventListener('click', action);
  return node;
}
function source(url, label) {
  const link = element('a', label, 'source');
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener';
  return link;
}
function options(select, values, defaultLabel) {
  const previous = select.value;
  select.replaceChildren(new Option(defaultLabel, ''), ...values.map(([value, label]) => new Option(label, value)));
  if (values.some(([value]) => value === previous)) select.value = previous;
}
const normalize = value => value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
const number = value => value.toLocaleString('en-IN');
// "12–15 Mar 2027" from ISO days; the end is optional.
function dateRange(start, end) {
  const show = (iso, parts) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', ...parts });
  if (!end) return show(start, { day: 'numeric', month: 'short', year: 'numeric' });
  const [a, b] = [start.slice(0, 7), end.slice(0, 7)];
  return `${show(start, a === b ? { day: 'numeric' } : start.slice(0, 4) === end.slice(0, 4) ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' })}–${show(end, { day: 'numeric', month: 'short', year: 'numeric' })}`;
}
// Great-circle distance in km between two { lon, lat } points.
function distanceKm(a, b) {
  const rad = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lon - a.lon) * rad) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}
const initials = name => {
  const words = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  return (words.length > 1 ? words.slice(0, 2).map(part => part[0]).join('') : words[0].slice(0, 3)).toUpperCase();
};
// "August to October" covers August, September and October; "March to April (Europe), November (…)" covers each named month and range.
function monthsOf(text) {
  const found = [];
  for (const part of text.split(/,/)) {
    const named = MONTHS.map((name, index) => [index, part.indexOf(name)]).filter(([, at]) => at >= 0).sort((a, b) => a[1] - b[1]).map(([index]) => index);
    if (named.length === 2 && / to /.test(part)) for (let i = named[0]; ; i = (i + 1) % 12) { found.push(i); if (i === named[1]) break; }
    else found.push(...named);
  }
  return [...new Set(found)];
}
// One label per conference for "how often", read from the free-text `every` field so the catalogue stays the single source.
const CADENCES = ['Annual', 'Several a year', 'Every two years', 'Every three years', 'Every four years', 'Irregular', 'On hold'];
function cadenceOf(every) {
  if (/on hold/i.test(every)) return 'On hold';
  if (/several a year/i.test(every)) return 'Several a year';
  if (/^annual|annual since/i.test(every)) return 'Annual';
  if (/two to three|year or two|irregular/i.test(every)) return 'Irregular';
  const found = /every (two|three|four) years/i.exec(every);
  return found ? `Every ${found[1].toLowerCase()} years` : null;
}
const tally = (records, keysOf) => {
  const counts = new Map();
  for (const record of records) for (const key of keysOf(record)) counts.set(key, (counts.get(key) || 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])));
};

async function start() {
  const search = byId('search');
  const where = byId('where');
  const state = byId('state');
  const city = byId('city');
  const month = byId('month');
  const often = byId('often');
  const detail = byId('detail');
  const content = byId('detail-content');
  const results = byId('results');
  const response = await fetch('catalog.json');
  if (!response.ok) throw new Error('Catalogue unavailable');
  const { streams, places, states = {}, conferences, updated } = await response.json();
  // Editions (people, sessions, awards) and their openly licensed photos are separate files; the guide works without them.
  const optional = url => fetch(url).then(reply => (reply.ok ? reply.json() : null)).catch(() => null);
  const [editionData, photoData, nextData] = await Promise.all([optional('data/editions.json'), optional('data/photos.json'), optional('data/next.json')]);
  // Next edition where a date is known (data/next.json, refreshed twice a week); a date already over is ignored.
  const today = new Date().toISOString().slice(0, 10);
  const nextDates = Object.fromEntries(Object.entries(nextData?.next || {}).filter(([, event]) => (event.end || event.start) >= today));
  const when = record => (nextDates[record.id] ? dateRange(nextDates[record.id].start, nextDates[record.id].end) : record.month);
  const { editions = [], people = {} } = editionData || {};
  const photos = photoData || { people: {}, editions: {} };
  const streamMap = new Map(streams.map(stream => [stream.id, stream]));
  const conferenceMap = new Map(conferences.map(record => [record.id, record]));
  const namesIn = event => [...event.sessions.flatMap(item => item.people || []), ...event.awards.flatMap(item => item.to)];
  const appearances = new Map();
  for (const event of editions.sort((a, b) => b.year - a.year)) {
    const record = conferenceMap.get(event.conference);
    (record.editions ||= []).push(event);
    for (const name of new Set(namesIn(event))) {
      if (!appearances.has(name)) appearances.set(name, []);
      appearances.get(name).push(event);
    }
  }
  for (const record of conferences) {
    record.cadence = cadenceOf(record.every);
    record.months = monthsOf(record.month);
    record.state = states[record.city];
    // Rotating conferences sit at their country's centre on the map, or off the map when they move between countries.
    const point = record.city ? places[record.city] : POS[record.country];
    if (point) [record.lon, record.lat] = point;
  }
  const place = record => record.city ? [record.city, record.state !== record.city && record.state, record.country].filter(Boolean).join(', ') : record.country ? `${record.country}, city changes` : 'Host country changes';
  const streamNames = record => record.streams.map(id => streamMap.get(id).name);
  const inStream = () => conferences.filter(record => !streamId || record.streams.includes(streamId));
  const filters = [search, where, state, city, month, often];
  const previous = byId('previous');
  const next = byId('next');
  let items = [];
  let grid = results;
  let page = 0;
  let pageCount = 1;

  const chips = ['', ...streamMap.keys()].map(id => button(id ? streamMap.get(id).name : 'All', 'fchip', () => go(id, id ? 'discover' : 'home')));
  byId('festival-strip').append(...chips);
  // ‹ › step through the types in order (All, then each stream), wrapping round at the ends.
  for (const [id, step] of [['type-previous', -1], ['type-next', 1]]) byId(id).addEventListener('click', () => {
    const order = ['', ...streamMap.keys()];
    const target = order[(order.indexOf(streamId) + step + order.length) % order.length];
    go(target, target ? 'discover' : 'home');
  });

  // Detail sheet
  function open(title, category) {
    const heading = element('h2', title);
    heading.id = 'detail-title';
    content.replaceChildren(element('p', category, 'tag'), heading);
    if (!detail.open) detail.showModal();
    detail.scrollTop = 0;
  }
  function list(heading, values) {
    if (!values.length) return;
    const ul = element('ul');
    for (const value of values) {
      const li = element('li');
      li.append(value);
      ul.append(li);
    }
    content.append(element('h3', heading), ul);
  }
  function showConference(record) {
    open(record.name, streamNames(record).join(' · '));
    content.append(element('p', [place(record), `usually ${record.month}`, record.every, record.since && `since ${record.since}`].filter(Boolean).join(' · '), 'meta'));
    const next = nextDates[record.id];
    if (next) content.append(element('p', `Next edition: ${dateRange(next.start, next.end)}${next.place ? `, ${next.place}` : ''}`, 'meta'));
    if (record.org) content.append(element('p', `Organised by ${record.org}`, 'meta'));
    if (photos.logos?.[record.id]) content.append(figure({ alt: `${record.short} logo`, ...photos.logos[record.id] }, 'logo-photo'));
    content.append(element('p', record.desc));
    list('Links', [
      record.url ? source(record.url, 'Official website') : source(`https://duckduckgo.com/?q=${encodeURIComponent(record.name)}`, 'Search the web for its official site'),
      /^Q\d+$/.test(record.wikidata || '') && source(`https://www.wikidata.org/wiki/${record.wikidata}`, 'Wikidata'),
      next && source(next.source, 'Source for the next dates')
    ].filter(Boolean));
    content.append(element('p', 'Dates and venues move. Check the official site before you plan travel or submit a paper.', 'meta'));
    for (const event of record.editions || []) showEdition(record, event);
    const others = conferences.filter(other => other !== record && other.streams[0] === record.streams[0] && other.months.some(m => record.months.includes(m)));
    list('Same stream, same time of year', others.slice(0, 6).map(other => button(`${other.short} · ${other.city || other.country || 'rotates'}`, 'credit-link', () => showConference(other))));
  }
  const editionLabel = (record, event) => `${record.short} ${event.year}`;
  const personButton = name => (people[name] || appearances.get(name)?.length > 1 ? button(name, 'credit-link', () => showPerson(name)) : name);
  const withPeople = (text, names = []) => {
    const row = element('span', names.length ? `${text} · ` : text);
    names.forEach((name, index) => row.append(index ? ', ' : '', personButton(name)));
    return row;
  };
  function figure(photo, className) {
    const box = element('figure', '', className);
    const image = element('img');
    image.src = photo.src;
    image.alt = photo.alt || '';
    image.loading = 'lazy';
    const caption = element('figcaption');
    caption.append(source(photo.source, photo.credit || 'Wikimedia Commons'), ' · ', photo.licenseUrl ? source(photo.licenseUrl, photo.license) : photo.license);
    box.append(image, caption);
    return box;
  }
  function showEdition(record, event) {
    content.append(element('h3', [event.year, event.number && (/^\d/.test(event.number) ? `${event.number} edition` : event.number)].filter(Boolean).join(' · ')));
    const photo = photos.editions[`${event.conference}-${event.year}`];
    if (photo) content.append(figure(photo, 'edition-photo'));
    content.append(element('p', [event.dates, [event.venue, event.city, event.country].filter(Boolean).join(', ')].filter(Boolean).join(' · '), 'meta'));
    if (event.theme) content.append(element('p', `Theme: ${event.theme}`));
    for (const fact of event.facts || []) content.append(element('p', fact, 'meta'));
    const sessions = element('ul');
    for (const item of event.sessions) {
      const li = element('li');
      li.append(withPeople(`${item.type}: ${item.title}`, item.people), ...(item.source ? [' · ', source(item.source, 'source')] : []));
      sessions.append(li);
    }
    const awards = element('ul');
    for (const item of event.awards) {
      const li = element('li');
      li.append(withPeople([item.award, item.work].filter(Boolean).join(': '), item.to), ...(item.source ? [' · ', source(item.source, 'source')] : []));
      awards.append(li);
    }
    if (event.sessions.length) content.append(element('h4', 'People, talks and sessions'), sessions);
    if (event.awards.length) content.append(element('h4', 'Awards'), awards);
    const links = element('p', 'Sources: ', 'meta');
    event.sources.forEach((url, index) => links.append(index ? ', ' : '', source(url, new URL(url).hostname.replace(/^www\./, ''))));
    content.append(links);
  }
  function showPerson(name) {
    open(name, 'Person');
    const photo = photos.people[name];
    if (photo) content.append(figure({ alt: name, ...photo }, 'profile-photo'));
    if (people[name]?.about) content.append(element('p', people[name].about, 'meta'));
    list('At these conferences', (appearances.get(name) || []).map(event => {
      const record = conferenceMap.get(event.conference);
      const roles = [...event.sessions.filter(item => item.people?.includes(name)).map(item => item.type), ...event.awards.filter(item => item.to.includes(name)).map(item => item.award)];
      const row = element('span');
      row.append(button(editionLabel(record, event), 'credit-link', () => showConference(record)), ` · ${[...new Set(roles)].join(', ')}`);
      return row;
    }));
  }
  function showAbout() {
    open('About Conference Guide', 'About');
    const G = 'https://github.com/omshivaprakash/conference-guide';
    const about = element('div', '', 'about');
    const section = (heading, ...parts) => {
      const p = element('p');
      for (const part of parts) p.append(Array.isArray(part) ? source(...part) : part);
      about.append(...(heading ? [element('h3', heading)] : []), p);
    };
    section('', `An independent, non-commercial guide to recurring conferences in India and around the world: ${number(conferences.length)} conferences across ${streams.length} streams, from technology and medicine to climate, design and the humanities. It is not affiliated with, endorsed by or sponsored by any conference.`);
    section('', 'It is the companion to ', ['https://omshivaprakash.github.io/litfest-speaker-guide/', 'LitFest Guide'], ' and ', ['https://omshivaprakash.github.io/filmfest-guide/', 'FilmFest Guide'], ', and is built the same way.');
    section('Where the information comes from', 'Each conference is hand-listed from its official site and organiser. The month shown is the usual one; dates, venues and host cities change from year to year, so the official site is always the final word.');
    section('Editions, people and awards', `${editions.length} editions so far list who spoke, the main sessions and the awards given, each with its sources. Photos come from Wikimedia Commons under open licences and are credited where they appear.`);
    section('Logos', 'Logos come from Wikimedia Commons where it has one, otherwise from the conference’s own website. They belong to their owners, are shown only to identify each conference, and are credited where they appear.');
    section('Open data', 'The list is open data under ', ['https://creativecommons.org/licenses/by/4.0/', 'CC BY 4.0'], '. See ', [`${G}/blob/main/LICENSE-DATA.md`, 'the data licence'], ' and ', [`${G}/blob/main/CITATION.cff`, 'how to cite'], '. The code is MIT.');
    section('Your privacy', 'No account, no tracking, no analytics and no cookies. Pages, data and fonts are served from this site. Conference sites open only when you tap them. “Near me” uses your location only inside your browser, and only after you allow it.');
    section('Use it as an app', 'Add it to your home screen from your browser’s menu, and it opens offline once you have visited.');
    section('Corrections and additions', 'Missing a conference, or spotted a wrong month? ', [`${G}/issues/new?template=suggest-event.yml`, 'Suggest an event on GitHub'], ' with the form, or open any issue to report a mistake.');
    content.append(about);
  }
  byId('open-about').addEventListener('click', showAbout);
  byId('open-explore').addEventListener('click', () => go(streamId, 'map'));
  for (const link of document.querySelectorAll('[data-go]')) link.addEventListener('click', () => go('', link.dataset.go));
  byId('open-search').addEventListener('click', () => {
    go(streamId, 'list');
    search.focus();
  });

  // Cards
  function result(record) {
    return () => {
      const card = button('', 'result', () => showConference(record));
      const copy = element('span', '', 'result-copy');
      copy.append(element('span', [streamNames(record)[0], when(record), record.cadence, record.editions && `${record.editions.length} edition${record.editions.length > 1 ? 's' : ''}`].filter(Boolean).join(' · '), 'tag'), element('span', record.name, 'card-title'), element('span', [place(record), record.org].filter(Boolean).join(' · '), 'card-copy'));
      const logo = photos.logos?.[record.id];
      const icon = element('span', logo ? '' : initials(record.short), logo ? 'thumbnail logo' : 'thumbnail');
      icon.setAttribute('aria-hidden', 'true');
      if (logo) icon.append(Object.assign(element('img'), { src: logo.src, alt: '', loading: 'lazy' }));
      card.append(icon, copy);
      return card;
    };
  }
  function kpis(target, values) {
    target.replaceChildren(...values.map(([value, caption]) => {
      const tile = element('div', '', 'kpi');
      tile.append(element('b', typeof value === 'number' ? number(value) : value), element('span', caption));
      return tile;
    }));
  }
  function barList(rows) {
    const peak = Math.max(1, ...rows.map(([, count]) => count));
    return rows.map(([name, count, action]) => {
      const row = button('', 'vb', action);
      const fill = element('i');
      fill.style.width = `${Math.max(1, (count / peak) * 100)}%`;
      row.append(element('span', name), fill, element('em', number(count)));
      row.title = `${name}: ${number(count)}`;
      return row;
    });
  }
  // Conferences per month, as clickable bars that open the list for that month.
  function monthBars(records) {
    const counts = MONTHS.map((_, index) => records.filter(record => record.months.includes(index)).length);
    const peak = Math.max(1, ...counts);
    const now = new Date().getMonth();
    const bars = element('div', '', 'bars months');
    counts.forEach((count, index) => {
      const bar = button('', index === now ? 'now' : '', () => listWith(streamId, month, MONTHS[index]));
      bar.title = `${MONTHS[index]}: ${count} conferences`;
      const fill = element('i');
      fill.style.height = `${Math.round((count / peak) * 100)}%`;
      bar.append(element('b', String(count)), fill, element('small', MONTHS[index].slice(0, 3)));
      bars.append(bar);
    });
    return bars;
  }
  function listWith(id, control, value) {
    go(id, 'list');
    control.value = value;
    renderList();
  }
  const whereOf = record => (record.region === 'India' ? 'India' : 'Outside India');

  // Home
  function renderHome() {
    // The catalogue date, kept current by the refresh and home workflows, so a visitor can see the data is fresh.
    if (updated) byId('home-updated').textContent = `Updated ${new Date(updated).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}.`;
    const india = conferences.filter(record => record.region === 'India');
    const countries = new Set(conferences.map(record => record.country).filter(Boolean));
    kpis(byId('home-kpis'), [
      [conferences.length, 'conferences listed'],
      [india.length, 'held in India'],
      [conferences.length - india.length, 'elsewhere or rotating worldwide'],
      [countries.size, 'host countries'],
      [streams.length, 'streams'],
      [conferences.filter(record => record.months.includes(new Date().getMonth())).length, `usually in ${MONTHS[new Date().getMonth()]}`]
    ]);
    const thisMonth = new Date().getMonth();
    // Known dates in the next three months first, by date; then conferences without a known date that usually meet then.
    const limit = new Date(); limit.setMonth(limit.getMonth() + 3);
    const dated = conferences.filter(record => nextDates[record.id]?.start <= limit.toISOString().slice(0, 10)).sort((a, b) => nextDates[a.id].start.localeCompare(nextDates[b.id].start));
    const soon = [...dated, ...[0, 1, 2].flatMap(step => conferences.filter(record => !nextDates[record.id] && record.months[0] === (thisMonth + step) % 12))];
    const recent = conferences.filter(record => record.editions).sort((a, b) => b.editions[0].year - a.editions[0].year);
    const cadences = tally(conferences, record => [record.cadence]).filter(([name]) => name);
    const indiaStreams = tally(india, record => record.streams);
    const hosts = tally(conferences, record => (record.country ? [record.country] : []));
    const conferenceRow = (record, text) => {
      const row = element('span');
      row.append(button(text || record.name, 'credit-link', () => showConference(record)), ` · ${record.city || record.country || 'rotates'} · ${when(record)}`);
      return row;
    };
    const sheet = (title, category, rows) => () => { open(title, category); content.append(...rows()); };
    // Every type of conference stays in view as one chip each, so nobody has to page to find them.
    byId('home-types').replaceChildren(element('h2', `${streams.length} types of conference`, 'hh'), ...streams.map(stream => {
      const chip = button('', 'tchip', () => go(stream.id, 'discover'));
      chip.append(element('span', stream.icon, 'ti'), stream.name, element('em', number(conferences.filter(record => record.streams.includes(stream.id)).length)));
      return chip;
    }));
    // Happening now: on today where next dates are known, otherwise usually held this month; India and international side by side.
    const isNow = record => (nextDates[record.id] ? nextDates[record.id].start <= today : record.months.includes(thisMonth));
    const nowRecords = conferences.filter(isNow).sort((a, b) => Boolean(nextDates[b.id]) - Boolean(nextDates[a.id]) || a.name.localeCompare(b.name));
    // A card with a short prefix on its tag line, such as "On now" or a distance.
    const card = (record, prefix) => {
      const made = result(record)();
      if (prefix) made.querySelector('.tag').prepend(element('b', prefix, 'onnow'), ' · ');
      return made;
    };
    const onNow = record => Boolean(nextDates[record.id]) && nextDates[record.id].start <= today;
    const nowColumn = (title, records, prefixOf = record => onNow(record) && 'On now') => {
      const column = element('section', '', 'nowcol');
      const head = element('div', '', 'nowhead');
      head.append(element('h3', `${title} · ${records.length}`), button('See all ›', 'lgo', sheet(title, MONTHS[thisMonth], () => records.map(record => conferenceRow(record)))));
      const cards = element('div', '', 'results nowlist');
      cards.append(...(records.length ? records.map(record => card(record, prefixOf(record))) : [element('p', near || nowMode === 'world' ? 'Nothing here right now.' : 'Choose your location or a city above.', 'empty')]));
      column.append(head, cards);
      return column;
    };
    // Two views of the same place on screen: India and international side by side, or nearest to the visitor first.
    const renderNow = () => {
      const top = element('div', '', 'nowtop');
      const dated = nowRecords.filter(onNow).length;
      top.append(element('h2', `Happening now · ${MONTHS[thisMonth]}`, 'hh'), element('span', dated ? `${dated} on today, ${nowRecords.length - dated} usually this month` : `${nowRecords.length} usually this month`, 'nowsub'));
      const modes = element('span', '', 'nowmodes');
      for (const [mode, text] of [['world', 'India & world'], ['near', 'Near me']]) {
        const pick = button(text, 'tchip', () => {
          nowMode = mode;
          if (mode === 'near' && !near) locate();
          renderNow();
        });
        pick.setAttribute('aria-pressed', String(nowMode === mode));
        modes.append(pick);
      }
      top.append(modes);
      const grid = element('div', '', 'nowgrid');
      if (nowMode === 'world') {
        grid.append(nowColumn('In India', nowRecords.filter(record => record.region === 'India')), nowColumn('International', nowRecords.filter(record => record.region !== 'India')));
      } else {
        // Choose "My location" or any host city; conferences that move between countries have no place and are left out.
        const from = element('select', '', 'nearfrom');
        from.setAttribute('aria-label', 'Near where');
        from.append(new Option('My location', ''), ...Object.keys(places).sort().map(city => new Option(city, city)));
        from.value = near?.label && places[near.label] ? near.label : '';
        from.addEventListener('change', () => {
          if (from.value) near = { lon: places[from.value][0], lat: places[from.value][1], label: from.value };
          else locate();
          renderNow();
        });
        modes.append(from);
        if (nearNote) top.append(element('span', nearNote, 'nowsub'));
        const byDistance = records => (near ? records.filter(record => record.lat !== undefined).sort((x, y) => distanceKm(near, x) - distanceKm(near, y)) : []);
        const away = record => (!record.city ? `Moves around ${record.country}` : distanceKm(near, record) < 25 ? `In ${record.city}` : `${number(Math.round(distanceKm(near, record)))} km`);
        const later = soon.filter(record => !nowRecords.includes(record));
        grid.append(nowColumn('Near you now', byDistance(nowRecords), away), nowColumn('Next 3 months', byDistance(later), away));
      }
      byId('home-now').replaceChildren(top, grid);
      fitNow();
    };
    // The position stays in this browser; nothing is sent anywhere.
    function locate() {
      nearNote = 'Finding your location…';
      if (!navigator.geolocation) { nearNote = 'This browser cannot share a location. Pick a city instead.'; return; }
      navigator.geolocation.getCurrentPosition(position => {
        near = { lon: position.coords.longitude, lat: position.coords.latitude, label: '' };
        nearNote = '';
        if (view === 'home') renderNow();
      }, () => {
        nearNote = 'Location is off. Pick a city instead.';
        if (view === 'home') renderNow();
      }, { maximumAge: 600000, timeout: 15000 });
    }
    // Every home view is a tab, so nothing hides in a rotating strip and the page still never scrolls; Happening now opens first.
    const upTo = `${MONTHS[thisMonth]} to ${MONTHS[(thisMonth + 2) % 12]}`;
    const roaming = conferences.filter(record => record.lon === undefined);
    const regionRows = tally(conferences, record => [record.region]);
    const barRows = rows => barList(rows).map(node => () => node);
    homeViews = {
      now: { label: 'Happening now', count: nowRecords.length, render: renderNow },
      months: { label: 'By month', note: `Conferences by usual month; ${MONTHS[thisMonth]} is highlighted. Tap a bar for that month’s list.`, chart: () => [monthBars(conferences)] },
      map: { label: 'Map', count: countries.size, note: `${conferences.length - roaming.length} conferences in ${countries.size} countries. Tap a dot for what meets there.`, chart: () => [worldMap(points(conferences)), mapLegend(), button(`${roaming.length} move between countries ›`, 'hlink', () => showPlace('Move between countries', roaming))] },
      soon: { label: 'Coming up', count: soon.length, note: `Starting ${upTo}, known dates first.`, items: () => soon.map(result) },
      editions: { label: 'Editions', count: recent.length, note: 'Editions that list people, talks, sessions and awards, newest first.', items: () => recent.map(result) },
      often: { label: 'How often', count: cadences.length, grid: 'vbars', note: 'How often they meet. Tap a row for that list.', items: () => barRows(cadences.map(([name, count]) => [name, count, () => listWith('', often, name)])) },
      india: { label: 'India by stream', count: india.length, grid: 'vbars', note: `${india.length} conferences held in India, by stream.`, items: () => barRows(indiaStreams.map(([id, count]) => [streamMap.get(id).name, count, () => listWith(id, where, 'India')])) },
      countries: { label: 'Host countries', count: hosts.length, grid: 'vbars', note: 'Host countries, by number of conferences. Tap a row for that list.', items: () => barRows(hosts.map(([name, count]) => [name, count, () => listWith('', where, name)])) },
      regions: { label: 'Regions', count: regionRows.length, grid: 'vbars', note: 'Where they meet, by region. Worldwide ones move between countries.', items: () => barRows(regionRows.map(([name, count]) => [name, count, () => listWith('', where, name)])) }
    };
    byId('home-tabs').replaceChildren(...Object.entries(homeViews).map(([key, item]) => {
      const pill = button(item.label, 'pill', () => showHomeTab(key));
      pill.dataset.tab = key;
      if (item.count !== undefined) pill.append(element('b', String(item.count)));
      return pill;
    }), button('All conferences ›', 'pill', () => go('', 'list')));
    showHomeTab(homeTab);
  }
  let homeViews = {};
  let homeTab = 'now';
  function showHomeTab(key) {
    homeTab = key;
    const item = homeViews[key];
    for (const pill of byId('home-tabs').children) if (pill.dataset.tab) pill.setAttribute('aria-pressed', String(pill.dataset.tab === key));
    const note = byId('home-note');
    note.textContent = item.note || '';
    note.hidden = !item.note;
    const grid = byId('home-grid');
    const chart = byId('home-chart');
    byId('home-now').hidden = !item.render;
    grid.hidden = !item.items;
    chart.hidden = !item.chart;
    byId('pager').hidden = !item.items;
    if (item.render) item.render();
    else if (item.chart) chart.replaceChildren(...item.chart());
    else {
      grid.className = `results ${item.grid || ''}`;
      showPage(grid, item.items());
    }
  }
  function mapLegend() {
    const legend = element('p', '', 'legend');
    for (const [className, text] of [['', 'Fixed city'], ['wip', 'Moves between cities in a country']]) {
      const key = element('span');
      key.append(element('i', '', className), text);
      legend.append(key);
    }
    return legend;
  }
  let nowMode = 'world';
  let near = null;
  let nearNote = '';

  // Show only the cards that fit whole in each "Happening now" column; "See all" lists the rest.
  function fitNow() {
    for (const list of document.querySelectorAll('.nowlist')) {
      for (const card of list.children) card.hidden = false;
      const bottom = list.getBoundingClientRect().bottom;
      for (const card of list.children) card.hidden = card.getBoundingClientRect().bottom > bottom + 1;
    }
  }
  new ResizeObserver(fitNow).observe(byId('home-now'));

  // Discover: one stream
  function renderDiscover(stream) {
    const records = inStream();
    const india = records.filter(record => record.region === 'India');
    byId('d-kicker').textContent = `${stream.icon} Stream`;
    byId('d-title').textContent = stream.name;
    byId('d-sub').textContent = `${records.length} recurring conferences, ${india.length} of them in India. Tap one for its usual month, organiser and official site.`;
    kpis(byId('d-kpis'), [
      [records.length, 'conferences'],
      [india.length, 'in India'],
      [new Set(records.map(record => record.country).filter(Boolean)).size, 'host countries'],
      [records.filter(record => !record.city).length, 'move between cities']
    ]);
    byId('d-bars').replaceChildren(monthBars(records));
    showPage(byId('d-shelf'), [...india, ...records.filter(record => record.region !== 'India')].map(result));
  }

  // Map
  function svgNode(tag, attrs) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
    return node;
  }
  function worldMap(dots) {
    const [W, H, x0, x1, y0, y1] = [720, 330, -180, 180, -56, 80];
    const px = lon => ((lon - x0) / (x1 - x0)) * W;
    const py = lat => ((y1 - lat) / (y1 - y0)) * H;
    const svg = svgNode('svg', { class: 'map', viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'World map of conferences' });
    for (let lon = -150; lon <= 180; lon += 30) svg.append(svgNode('path', { class: 'grat', d: `M${px(lon)} 0V${H}` }));
    for (let lat = -30; lat <= 60; lat += 30) svg.append(svgNode('path', { class: 'grat', d: `M0 ${py(lat)}H${W}` }));
    for (const outline of Object.values(LAND)) svg.append(svgNode('polygon', { class: 'land', points: outline.map(([lon, lat]) => `${px(lon).toFixed(1)},${py(lat).toFixed(1)}`).join(' ') }));
    const peak = Math.max(1, ...dots.map(dot => dot.count));
    for (const point of [...dots].sort((a, b) => b.count - a.count)) {
      const dot = svgNode('circle', { cx: px(point.lon).toFixed(1), cy: py(point.lat).toFixed(1), r: (3 + Math.sqrt(point.count / peak) * 12).toFixed(1), tabindex: 0, class: point.className || '' });
      const title = svgNode('title', {});
      title.textContent = point.title;
      dot.append(title);
      dot.addEventListener('click', point.action);
      dot.addEventListener('keydown', event => { if (event.key === 'Enter') point.action(); });
      svg.append(dot);
    }
    return svg;
  }
  // One dot per place; a hollow dot is a country whose conferences move between its cities.
  function points(records) {
    const groups = new Map();
    for (const record of records.filter(record => record.lon !== undefined)) {
      const key = record.city || `${record.country} (city changes)`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(record);
    }
    return [...groups].map(([key, group]) => ({
      lon: group[0].lon, lat: group[0].lat, count: group.length, className: group[0].city ? '' : 'wip',
      title: `${key}: ${group.map(record => record.short).join(', ')}`,
      action: () => (group.length === 1 ? showConference(group[0]) : showPlace(key, group))
    }));
  }
  function showPlace(key, group) {
    open(key, `${group.length} conferences`);
    list('Conferences', group.map(record => {
      const row = element('span');
      row.append(button(record.name, 'credit-link', () => showConference(record)), ` · ${record.month}`);
      return row;
    }));
  }
  function renderExplore() {
    const records = inStream();
    const roaming = records.filter(record => record.lon === undefined);
    byId('ex-note').textContent = `${records.length} conferences. Filled dots are fixed cities; hollow dots are countries whose conferences move between cities. ${roaming.length} move between countries.`;
    byId('ex-map').replaceChildren(worldMap(points(records)));
    byId('ex-bars').replaceChildren(
      element('h5', 'By region'), ...barList(tally(records, record => [record.region]).map(([name, count]) => [name, count, () => listWith(streamId, where, name)])),
      element('h5', 'Move between countries'), button(`${roaming.length} conferences ›`, 'vb roam', () => showPlace('Move between countries', roaming))
    );
  }

  // Conferences list
  const regions = [...new Set(conferences.map(record => record.region))].filter(region => region !== 'India').sort();
  const sorted = values => [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const group = (label, values) => {
    const optgroup = document.createElement('optgroup');
    optgroup.label = label;
    optgroup.append(...values.map(([value, text]) => new Option(text, value)));
    return optgroup;
  };
  // One "Where" list: India or not, a region, or a country; state and city below narrow to the places it holds.
  where.replaceChildren(new Option('Anywhere', ''), group('Regions', [['India', 'India'], ['Outside India', 'Outside India'], ...regions.map(region => [region, region])]), group('Countries', sorted(conferences.map(record => record.country)).map(name => [name, name])));
  const inWhere = record => !where.value || whereOf(record) === where.value || record.region === where.value || record.country === where.value;
  options(month, MONTHS.map(name => [name, name]), 'Any month');
  options(often, CADENCES.filter(name => conferences.some(record => record.cadence === name)).map(name => [name, name]), 'How often');
  function renderList() {
    const query = normalize(search.value.trim()).split(/\s+/).filter(Boolean);
    const match = values => query.every(term => normalize(values.flat().filter(Boolean).join(' ')).includes(term));
    const monthIndex = MONTHS.indexOf(month.value);
    const here = inStream().filter(inWhere);
    options(state, sorted(here.map(record => record.state)).map(name => [name, name]), 'Any state');
    options(city, sorted(here.filter(record => !state.value || record.state === state.value).map(record => record.city)).map(name => [name, name]), 'Any city');
    for (const select of [state, city]) select.parentElement.hidden = select.options.length < 2;
    items = here
      .filter(record => !state.value || record.state === state.value)
      .filter(record => !city.value || record.city === city.value)
      .filter(record => monthIndex < 0 || record.months.includes(monthIndex))
      .filter(record => !often.value || record.cadence === often.value)
      .filter(record => match([record.name, record.short, record.city, record.state, record.country, record.region, record.org, record.month, record.every, record.desc, streamNames(record), (record.editions || []).map(event => [event.theme, namesIn(event), event.sessions.map(item => item.title), event.awards.map(item => [item.award, item.work])])]))
      .sort((a, b) => (a.months[0] ?? 12) - (b.months[0] ?? 12) || a.name.localeCompare(b.name))
      .map(result);
    showPage(results, items);
  }
  // Every list fills the screen and turns pages instead of scrolling: home streams, a stream's conferences and the search list.
  function showPage(target, makers) {
    grid = target;
    items = makers;
    page = 0;
    paginate();
  }
  function paginate() {
    const results = grid;
    const style = getComputedStyle(results);
    const columns = Number(style.getPropertyValue('--columns'));
    const row = parseFloat(style.gridAutoRows);
    const gap = parseFloat(style.rowGap);
    const rows = Math.max(1, Math.floor((results.clientHeight + gap) / (row + gap)));
    const size = columns * rows;
    pageCount = Math.max(1, Math.ceil(items.length / size));
    page = Math.min(page, pageCount - 1);
    const first = page * size;
    const visible = items.slice(first, first + size);
    results.replaceChildren(...(visible.length ? visible.map(makeCard => makeCard()) : [element('p', 'No matches. Try a different search or filter.', 'empty')]));
    if (view === 'list') byId('count').textContent = items.length ? `${number(first + 1)}–${number(first + visible.length)} of ${number(items.length)}, by usual month` : '0 results';
    byId('page-status').textContent = `Page ${page + 1} of ${pageCount}`;
    previous.setAttribute('aria-disabled', String(page === 0));
    next.setAttribute('aria-disabled', String(page + 1 === pageCount));
  }

  // Routing: ?s=<stream> picks the stream, #<tab> picks the view.
  function go(id, nextView, resetFilters = true) {
    if (detail.open) detail.close();
    if (resetFilters) for (const input of filters) input.value = '';
    streamId = id;
    view = nextView;
    const url = new URL(location.href);
    if (id) url.searchParams.set('s', id);
    else url.searchParams.delete('s');
    url.hash = nextView === 'home' || (id && nextView === 'discover') ? '' : nextView;
    if (url.href !== location.href) history.pushState(null, '', url);
    render();
  }
  function readLocation() {
    const id = new URLSearchParams(location.search).get('s');
    streamId = streamMap.has(id) ? id : '';
    const tab = location.hash.slice(1);
    const tabs = streamId ? streamTabs : allTabs;
    view = Object.hasOwn(tabs, tab) ? tab : streamId ? 'discover' : 'home';
  }
  function render() {
    const selected = streamMap.get(streamId);
    chips.forEach((chip, index) => chip.setAttribute('aria-pressed', String((streams[index - 1]?.id || '') === streamId)));
    chips.find(chip => chip.getAttribute('aria-pressed') === 'true')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const tabs = selected ? streamTabs : view === 'home' ? {} : allTabs;
    byId('tabs').replaceChildren(...Object.entries(tabs).map(([key, text]) => {
      const link = element('a', text);
      link.href = key === 'discover' ? `?s=${streamId}` : `${selected ? `?s=${streamId}` : '?'}#${key}`;
      if (key === view) link.setAttribute('aria-current', 'page');
      link.addEventListener('click', event => {
        event.preventDefault();
        go(streamId, key);
      });
      return link;
    }));
    document.body.dataset.view = view;
    byId('home').hidden = view !== 'home';
    byId('discover').hidden = view !== 'discover';
    byId('archive').hidden = view !== 'list';
    byId('pager').hidden = view === 'map';
    byId('explore').hidden = view !== 'map';
    if (view === 'home') renderHome();
    else if (view === 'discover') renderDiscover(selected);
    else if (view === 'map') renderExplore();
    else renderList();
    document.title = selected ? `${selected.name} · Conference Guide` : 'Conference Guide';
  }

  for (const input of filters) input.addEventListener('input', renderList);
  byId('reset').addEventListener('click', () => {
    for (const input of filters) input.value = '';
    renderList();
  });
  for (const [control, step] of [[previous, -1], [next, 1]]) {
    control.addEventListener('click', () => {
      turn(step);
    });
  }
  function turn(step) {
    if (byId('pager').hidden || page + step < 0 || page + step >= pageCount) return;
    page += step;
    paginate();
  }
  // Arrow keys and a sideways swipe turn pages, as in LitFest Guide.
  document.addEventListener('keydown', event => {
    if (detail.open || event.target.closest('input, select, textarea') || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === 'ArrowLeft') turn(-1);
    else if (event.key === 'ArrowRight') turn(1);
  });
  let touch = null;
  document.addEventListener('touchstart', event => { touch = event.touches.length === 1 ? event.touches[0] : null; }, { passive: true });
  document.addEventListener('touchend', event => {
    if (!touch || detail.open || touch.target.closest?.('.fb-l, .tabs, .seg')) return;
    const dx = event.changedTouches[0].clientX - touch.clientX;
    const dy = event.changedTouches[0].clientY - touch.clientY;
    if (Math.abs(dx) > 50 && Math.abs(dx) > 2 * Math.abs(dy)) turn(dx < 0 ? 1 : -1);
  }, { passive: true });
  const sizes = new Map();
  const resized = new ResizeObserver(entries => {
    for (const { target } of entries) {
      const nextSize = `${target.clientWidth}x${target.clientHeight}`;
      if (nextSize === sizes.get(target)) continue;
      sizes.set(target, nextSize);
      if (target === grid && target.offsetParent) paginate();
    }
  });
  for (const target of [results, byId('home-grid'), byId('d-shelf')]) resized.observe(target);

  window.addEventListener('popstate', () => {
    readLocation();
    render();
  });
  readLocation();
  render();
}
if (typeof document !== 'undefined') start().catch(error => {
  console.error(error);
  document.querySelector('.app').append(element('p', 'The catalogue could not load. Refresh to try again.', 'empty'));
});
if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js');
if (typeof module !== 'undefined') module.exports = { monthsOf, cadenceOf, distanceKm };
