"""Dates of each conference's next edition, from Wikidata, into data/next.json.

    python3 tools/extractors/next/extract.py            # what the twice-weekly refresh runs
    python3 tools/extractors/next/extract.py selftest   # offline check of the choosing rules

For every conference with a `wikidata` id, it asks the Wikidata query service for items that are part
of that series (P179 or P361) and have a start time (P580), and keeps the earliest one that has not
ended yet, with its end time (P582) and location (P276). Wikidata is CC0.
Hand-entered dates are kept too: a record in data/next.json with a `source` URL other than Wikidata
stays until it is over, so a date found on an official site can be added by hand.
Network hosts are blocked in the Claude sandbox, so this runs in GitHub Actions.
"""
import datetime, importlib.util, json, os, sys, urllib.parse

spec = importlib.util.spec_from_file_location('refresh', os.path.join(os.path.dirname(__file__), '..', 'refresh', 'extract.py'))
refresh = importlib.util.module_from_spec(spec)
spec.loader.exec_module(refresh)

CATALOG, NEXT = 'catalog.json', 'data/next.json'
SPARQL = 'https://query.wikidata.org/sparql?'
QUERY = '''SELECT ?series ?item ?itemLabel ?start ?end ?placeLabel WHERE {
  VALUES ?series { %s }
  ?item wdt:P179|wdt:P361 ?series; wdt:P580 ?start.
  OPTIONAL { ?item wdt:P582 ?end }
  OPTIONAL { ?item wdt:P276 ?place }
  FILTER(?start > NOW() - "P400D"^^xsd:duration)
  SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
}'''


def day(value):
    return value[:10] if value and value[:1] != '-' else None


def rows(qids):
    status, _, body = refresh.get(SPARQL + urllib.parse.urlencode({'query': QUERY % ' '.join('wd:' + q for q in qids), 'format': 'json'}))
    if status != 200:
        raise SystemExit(f'Wikidata query failed ({status}); data/next.json left as it was')
    return [{k: v['value'] for k, v in row.items()} for row in json.loads(body)['results']['bindings']]


def choose(found, today):
    """Per series qid, the earliest edition that has not ended by today."""
    best = {}
    for row in found:
        start, end = day(row.get('start')), day(row.get('end'))
        if not start or (end or start) < today:
            continue
        series = row['series'].rsplit('/', 1)[-1]
        if series not in best or start < best[series]['start']:
            best[series] = {'start': start, **({'end': end} if end and end != start else {}),
                            'name': row.get('itemLabel', ''), **({'place': row['placeLabel']} if row.get('placeLabel') else {}),
                            'source': row['item'].replace('http://', 'https://')}
    return best


def merge(old, conferences, best, today):
    """Wikidata dates for matched conferences, plus hand-entered dates that are not over."""
    out = {cid: event for cid, event in old.items()
           if 'wikidata.org' not in event.get('source', '') and (event.get('end') or event['start']) >= today}
    for record in conferences:
        event = best.get(record.get('wikidata'))
        if event and record['id'] not in out:
            out[record['id']] = event
    return dict(sorted(out.items()))


def main():
    today = datetime.date.today().isoformat()
    conferences = json.load(open(CATALOG, encoding='utf-8'))['conferences']
    qids = sorted({r['wikidata'] for r in conferences if r.get('wikidata')})
    found = [row for i in range(0, len(qids), 50) for row in rows(qids[i:i + 50])]
    old = json.load(open(NEXT, encoding='utf-8'))['next'] if os.path.exists(NEXT) else {}
    nxt = merge(old, conferences, choose(found, today), today)
    data = {'about': 'Next edition of each conference where a date is known: from Wikidata (CC0), or added by hand with its source. '
                     'Rewritten by tools/extractors/next/extract.py.', 'checked': today, 'next': nxt}
    open(NEXT, 'w', encoding='utf-8').write(json.dumps(data, ensure_ascii=False, indent=1) + '\n')
    print(f'next: {len(nxt)} conferences have a known next date')


def selftest():
    row = lambda q, item, start, end=None: {'series': f'http://www.wikidata.org/entity/{q}', 'item': f'http://www.wikidata.org/entity/{item}',
                                           'itemLabel': item, 'start': start + 'T00:00:00Z', **({'end': end + 'T00:00:00Z'} if end else {})}
    best = choose([row('Q1', 'Q10', '2026-11-20', '2026-11-25'),  # over
                   row('Q1', 'Q12', '2027-12-01'), row('Q1', 'Q11', '2026-11-30', '2026-12-03'),  # ongoing beats later
                   row('Q2', 'Q20', '2027-03-01', '2027-03-01')], '2026-12-01')
    assert best['Q1']['source'] == 'https://www.wikidata.org/entity/Q11' and best['Q1']['end'] == '2026-12-03', best
    assert 'end' not in best['Q2'], best
    old = {'hand': {'start': '2027-01-05', 'source': 'https://example.org'}, 'gone': {'start': '2026-01-01', 'source': 'https://example.org'},
           'a': {'start': '2026-12-20', 'source': 'https://www.wikidata.org/entity/Q99'}}
    out = merge(old, [{'id': 'a', 'wikidata': 'Q1'}, {'id': 'b'}, {'id': 'hand', 'wikidata': 'Q2'}], best, '2026-12-01')
    assert list(out) == ['a', 'hand'] and out['a']['name'] == 'Q11' and out['hand']['source'] == 'https://example.org', out
    print('selftest ok')


if __name__ == '__main__':
    selftest() if sys.argv[1:] == ['selftest'] else main()
