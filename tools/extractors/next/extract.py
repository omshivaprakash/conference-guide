"""Dates of each conference's next edition, from Wikidata, into data/next.json.

    python3 tools/extractors/next/extract.py            # what the twice-weekly refresh runs
    python3 tools/extractors/next/extract.py selftest   # offline check of the choosing rules

For every conference with a `wikidata` id, it searches Wikidata for items that are part
of that series (P179 or P361) and have a start time (P580), and keeps the earliest one that has not
ended yet, with its end time (P582) and location (P276). Wikidata is CC0.
Hand-entered dates are kept too: a record in data/next.json with a `source` URL other than Wikidata
stays until it is over, so a date found on an official site can be added by hand.
Network hosts are blocked in the Claude sandbox, so this runs in GitHub Actions.
"""
import datetime, importlib.util, json, os, sys

spec = importlib.util.spec_from_file_location('refresh', os.path.join(os.path.dirname(__file__), '..', 'refresh', 'extract.py'))
refresh = importlib.util.module_from_spec(spec)
spec.loader.exec_module(refresh)

CATALOG, NEXT = 'catalog.json', 'data/next.json'
ENTITY = 'http://www.wikidata.org/entity/'


def when(entity, prop):
    """ISO day of a time claim, or None if it is missing or less precise than a day."""
    values = [v for v in refresh.claims(entity, prop) if v and v.get('precision', 0) >= 11]
    return values[0]['time'].lstrip('+')[:10] if values else None


def rows(qids):
    """Edition items of each series (P179 or P361) that have a start time, through the Wikidata API the refresh
    already uses (the SPARQL query service rate-limits GitHub's runners)."""
    found, places, failed = [], {}, 0
    for qid in qids:
        reply = refresh.api(action='query', list='search', srsearch=f'haswbstatement:P179={qid}|P361={qid}', srlimit=50)
        if 'query' not in reply:
            failed += 1
            continue
        ids = [hit['title'] for hit in reply['query']['search']]
        for item, entity in refresh.api(action='wbgetentities', ids='|'.join(ids), props='claims|labels', languages='en').get('entities', {}).items() if ids else []:
            start = when(entity, 'P580')
            if not start:
                continue
            place = next((v['id'] for v in refresh.claims(entity, 'P276') if v), None)
            found.append({'series': ENTITY + qid, 'item': ENTITY + item, 'itemLabel': entity.get('labels', {}).get('en', {}).get('value', ''),
                          'start': start, 'end': when(entity, 'P582'), 'place': place})
            if place:
                places[place] = ''
    if qids and failed == len(qids):
        raise SystemExit('Wikidata did not answer; data/next.json left as it was')
    ids = list(places)
    for i in range(0, len(ids), 50):
        for qid, entity in refresh.api(action='wbgetentities', ids='|'.join(ids[i:i + 50]), props='labels', languages='en').get('entities', {}).items():
            places[qid] = entity.get('labels', {}).get('en', {}).get('value', '')
    for row in found:
        label = places.get(row.pop('place', None))
        if label:
            row['placeLabel'] = label
    return found


def choose(found, today):
    """Per series qid, the earliest edition that has not ended by today."""
    best = {}
    for row in found:
        start, end = row.get('start'), row.get('end')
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
                                           'itemLabel': item, 'start': start, 'end': end}
    best = choose([row('Q1', 'Q10', '2026-11-20', '2026-11-25'),  # over
                   row('Q1', 'Q12', '2027-12-01'), row('Q1', 'Q11', '2026-11-30', '2026-12-03'),  # ongoing beats later
                   row('Q2', 'Q20', '2027-03-01', '2027-03-01')], '2026-12-01')
    assert best['Q1']['source'] == 'https://www.wikidata.org/entity/Q11' and best['Q1']['end'] == '2026-12-03', best
    assert 'end' not in best['Q2'], best
    old = {'hand': {'start': '2027-01-05', 'source': 'https://example.org'}, 'gone': {'start': '2026-01-01', 'source': 'https://example.org'},
           'a': {'start': '2026-12-20', 'source': 'https://www.wikidata.org/entity/Q99'}}
    out = merge(old, [{'id': 'a', 'wikidata': 'Q1'}, {'id': 'b'}, {'id': 'hand', 'wikidata': 'Q2'}], best, '2026-12-01')
    assert list(out) == ['a', 'hand'] and out['a']['name'] == 'Q11' and out['hand']['source'] == 'https://example.org', out
    claim = lambda t, p: {'mainsnak': {'datavalue': {'value': {'time': t, 'precision': p}}}}
    entity = {'claims': {'P580': [claim('+2027-03-12T00:00:00Z', 11)], 'P582': [claim('+2027-00-00T00:00:00Z', 9)]}}
    assert when(entity, 'P580') == '2027-03-12' and when(entity, 'P582') is None and when({}, 'P580') is None
    print('selftest ok')


if __name__ == '__main__':
    selftest() if sys.argv[1:] == ['selftest'] else main()
