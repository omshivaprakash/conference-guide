// node event-watch.mjs [--today YYYY-MM-DD]
// Lists conferences whose next edition (data/next.json: Wikidata dates or dates added by hand with a source) starts in a week (7 or 6 days),
// just before (2, 1 or 0 days) or is on now, as a Markdown checklist for a person to compare with the conference's own site (programme,
// speakers, date changes). Nothing is changed in the data and no date is invented. Prints nothing when no conference is close.
// The event-watch workflow posts the output as one standing issue and closes it when nothing is close. Plain Node, no packages, no AI.
import { readFileSync } from 'node:fs';

const arg = process.argv.indexOf('--today');
const now = arg > 0 ? new Date(`${process.argv[arg + 1]}T00:00:00`) : new Date();
const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()), day = 864e5;
const { next = {} } = JSON.parse(readFileSync(new URL('./data/next.json', import.meta.url), 'utf8'));
const date = text => { const [y, m, d] = String(text).split('-').map(Number); return new Date(y, m - 1, d); };
const fmt = date => date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const rows = [];
for (const [id, edition] of Object.entries(next)) {
  if (!edition?.start) continue;
  const start = date(edition.start), end = date(edition.end || edition.start), toStart = Math.round((start - today) / day);
  let window;
  if (start <= today && today <= end) window = 'on now';
  else if (toStart === 7 || toStart === 6) window = 'a week ahead';
  else if (toStart >= 0 && toStart <= 2) window = 'just before';
  else continue;
  rows.push({ window, toStart, line: `- [ ] **${edition.name || id}** (\`${id}\`), ${window}: ${fmt(start)}${+end !== +start ? `–${fmt(end)}` : ''}${edition.place ? `, ${edition.place}` : ''}. Source: ${edition.source || 'none'}` });
}
const order = { 'on now': 0, 'just before': 1, 'a week ahead': 2 };
rows.sort((a, b) => order[a.window] - order[b.window] || a.toStart - b.toStart);
if (rows.length) console.log([`Event watch ${today.toISOString().slice(0, 10)}. Compare each with the conference's own site and add any announced date or programme to \`data/next.json\` with a source link; leave it out if no source says it.`, ...rows.map(row => row.line)].join('\n'));
