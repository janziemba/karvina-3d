# Rebuilds only the DRIVE graph of site/data/graphs.json with the parking aisles added (process.py leaves them out), so that
# cars can drive to the parking places. Runs the head of process.py (up to the graphs) with the one filter changed.
#   python3 -I graph_drive.py [--check]     --check: build with the old filter and compare with the graph on disk
# Afterwards rebuild data/transit.json (transit_build.py): its routes refer to edges of this graph by index.
import sys, os, json
HERE = os.path.dirname(os.path.abspath(__file__)); check = '--check' in sys.argv
src = open(os.path.join(HERE, 'process.py')).read()
head = src[:src.index('wn, we = build_graph(walk_ways)')]
old = 'if hw in DRIVE or (hw == "service" and tg.get("service") in (None, "alley")):'
assert head.count(old) == 1
if not check: head = head.replace(old, 'if hw in DRIVE or (hw == "service" and tg.get("service") in (None, "alley", "parking_aisle")):')
sys.argv = ['process.py', os.path.join(HERE, 'raw'), '/tmp/graph_drive_out']; os.makedirs('/tmp/graph_drive_out', exist_ok=True)
ns = {'__name__': 'graph_drive', '__file__': os.path.join(HERE, 'process.py')}
exec(compile(head, 'process.py', 'exec'), ns)
G = ns['DRIVE_G']; p = os.path.join(HERE, 'site/data/graphs.json'); cur = json.load(open(p))
print('drive graph: nodes', len(G['nodes']) // 2, 'edges', len(G['edges']), '| on disk: nodes', len(cur['drive']['nodes']) // 2, 'edges', len(cur['drive']['edges']))
if check: print('identical to the graph on disk:', json.dumps(G, separators=(',', ':')) == json.dumps(cur['drive'], separators=(',', ':')))
else:
    cur['drive'] = G; open(p, 'w').write(json.dumps(cur, separators=(',', ':')))
    print('service edges:', sum(1 for e in G['edges'] if e[4] >= 7), 'written')
