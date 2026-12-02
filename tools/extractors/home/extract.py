"""Keep the home page and README in step with the data.

    python3 tools/extractors/home/extract.py            # what the refresh and home workflows run
    python3 tools/extractors/home/extract.py selftest   # offline check of the rewrite rules

The home page works out its counts, "this month" and "coming up" from catalog.json and today's date
on every visit, so it never needs rebuilding. What can go stale is written text, so this:
- sets catalog.json `updated` to today (the home page shows it as "Updated ...");
- rewrites the counts in README.md's "What is covered" section.
"""
import datetime, json, re, sys

CATALOG, EDITIONS, README = 'catalog.json', 'data/editions.json', 'README.md'


def counts(catalog, editions):
    conferences = catalog['conferences']
    return len(conferences), sum(r.get('region') == 'India' for r in conferences), len(catalog['streams']), len(editions)


def readme(text, total, india, streams, editions):
    text = re.sub(r'\*\*\d+ recurring conferences, \d+ of them in India, across \d+ streams:\*\*',
                  f'**{total} recurring conferences, {india} of them in India, across {streams} streams:**', text)
    return re.sub(r'\*\*\d+ notable editions so far', f'**{editions} notable editions so far', text)


def main():
    text = open(CATALOG, encoding='utf-8').read()
    catalog = json.loads(text)
    editions = json.load(open(EDITIONS, encoding='utf-8')).get('editions', [])
    # Only the `updated` line changes, so the one-record-per-line layout stays as it is.
    text = re.sub(r'"updated": "[^"]*"', f'"updated": "{datetime.date.today().isoformat()}"', text, count=1)
    open(CATALOG, 'w', encoding='utf-8').write(text)
    page = readme(open(README, encoding='utf-8').read(), *counts(catalog, editions))  # read before opening for write
    open(README, 'w', encoding='utf-8').write(page)
    print('home: %d conferences, %d in India, %d streams, %d editions' % counts(catalog, editions))


def selftest():
    catalog = {'streams': [{}, {}], 'conferences': [{'region': 'India'}, {'region': 'Europe'}, {}]}
    got = counts(catalog, [{}])
    assert got == (3, 1, 2, 1), got
    old = 'x **159 recurring conferences, 44 of them in India, across 12 streams:** y\n**12 notable editions so far list'
    assert readme(old, *got) == 'x **3 recurring conferences, 1 of them in India, across 2 streams:** y\n**1 notable editions so far list'
    print('selftest ok')


if __name__ == '__main__':
    selftest() if sys.argv[1:] == ['selftest'] else main()
