import csv, sys, gzip, collections, math, json
D = sys.argv[1]
rd = lambda n: csv.DictReader(open(f'{D}/{n}', encoding='utf-8-sig', newline=''))
stops = {}
for s in rd('stops.txt'):
    try: la, lo = float(s['stop_lat']), float(s['stop_lon'])
    except: continue
    if 49.7781 < la < 49.8957 and 18.4468 < lo < 18.6088: stops[s['stop_id']] = (s['stop_name'], la, lo)
print('stops in bounds', len(stops)); print([v[0] for v in list(stops.values())[:8]])
routes = {r['route_id']: r for r in rd('routes.txt')}
print('route cols', list(next(iter(routes.values())).keys()))
trips = {}
trip_cols = None
st_rows = collections.defaultdict(list)
with gzip.open(f'{D}/stop_times.txt.gz', 'rt', encoding='utf-8-sig', newline='') as f:
    r = csv.reader(f); head = next(r); ix = {h: i for i, h in enumerate(head)}; print('st cols', head)
    for row in r:
        if row[ix['stop_id']] in stops: st_rows[row[ix['trip_id']]].append(row)
print('trips touching', len(st_rows), 'rows', sum(len(v) for v in st_rows.values()))
tr = {}
for t in rd('trips.txt'):
    if t['trip_id'] in st_rows: tr[t['trip_id']] = t
by_route = collections.Counter(tr[t]['route_id'] for t in tr)
print('routes', len(by_route))
for rid, n in by_route.most_common(60):
    r = routes[rid]; print(' ', r.get('route_short_name'), '|', r.get('route_long_name', '')[:50], '| type', r.get('route_type'), '| trips', n)
json.dump({'stops': stops, 'n': len(st_rows)}, open('/tmp/gtfs_probe.json', 'w'))
