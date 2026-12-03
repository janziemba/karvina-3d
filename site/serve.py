#!/usr/bin/env python3
"""Local web server for Karviná 3D.

Serves this folder on http://localhost:<port>/ and relays live bus and train positions for the viewer:

    GET /live/odis   positions of public-transport vehicles around Karviná, as JSON
    GET /live/ping   {"ok": true}

The positions come from the public ODIS vehicle map (https://mpvnet.cz/odis/map), the same data that page shows.
It is not an official open-data service, so it may change or stop working. The relay asks at most once every
10 seconds (the map's own refresh rate), only while a viewer page is open and asking, and only for the Karviná area.
Nothing else leaves this computer. Uses only the Python standard library.
"""
import http.server
import json
import os
import shutil
import subprocess
import sys
import threading
import time
import urllib.request

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8765
ROOT = os.path.dirname(os.path.abspath(__file__))
ODIS_URL = 'https://mpvnet.cz/odis/map/mapData'
AREA = {'w': 18.43, 's': 49.765, 'e': 18.63, 'n': 49.91, 'zoom': 13, 'showStops': False, 'mapFilterId': None}
HEADERS = {'Content-Type': 'application/json; charset=utf-8', 'Origin': 'https://mpvnet.cz', 'Referer': 'https://mpvnet.cz/odis/map',
           'User-Agent': 'Karvina3D-local-viewer/1.0 (personal use)'}
MIN_AGE = 10.0        # seconds between questions to the map
BACK_OFF = 45.0       # seconds to wait after a failure
KEEP = ('t', 'cat', 'x', 'y', 'cn', 'n', 'ico', 'ds', 'dm', 'cr', 'tm')
_cache = {'t': 0.0, 'body': None, 'err': None}
_lock = threading.Lock()


def _ask():
    body = json.dumps(AREA).encode()
    try:
        req = urllib.request.Request(ODIS_URL, data=body, method='POST', headers=HEADERS)
        with urllib.request.urlopen(req, timeout=10) as r:
            return json.loads(r.read().decode('utf-8'))
    except Exception as first:
        # Some Python installs on macOS have no certificate store; curl uses the system one.
        curl = shutil.which('curl')
        if not curl:
            raise first
        cmd = [curl, '-s', '-S', '--fail', '-m', '10', '-X', 'POST', ODIS_URL, '--data-binary', '@-']
        for k, v in HEADERS.items():
            cmd += ['-H', f'{k}: {v}']
        out = subprocess.run(cmd, input=body, capture_output=True, timeout=15)
        if out.returncode != 0:
            raise RuntimeError(out.stderr.decode('utf-8', 'replace').strip() or str(first))
        return json.loads(out.stdout.decode('utf-8'))


def odis():
    with _lock:
        now = time.time()
        if _cache['body'] is not None and now - _cache['t'] < MIN_AGE:
            return _cache['body'], None
        if _cache['err'] and now - _cache['t'] < BACK_OFF:
            return None, _cache['err']
        try:
            raw = _ask()
            items = [{k: v[k] for k in KEEP if k in v} for v in raw.get('transmitters', []) if v.get('t') in ('H', 'T')]
            body = json.dumps({'at': now, 'refresh': raw.get('refreshInterval', 10), 'transmitters': items}, ensure_ascii=False).encode('utf-8')
            _cache.update(t=now, body=body, err=None)
            return body, None
        except Exception as e:  # noqa: BLE001 - any failure is reported to the page, never fatal
            _cache.update(t=now, body=None, err=str(e)[:200])
            return None, _cache['err']


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)

    def _json(self, code, body):
        self.send_response(code)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        path = self.path.split('?')[0]
        if path == '/live/ping':
            return self._json(200, b'{"ok":true}')
        if path == '/live/odis':
            body, err = odis()
            if body is None:
                return self._json(502, json.dumps({'error': err}).encode())
            return self._json(200, body)
        return super().do_GET()

    def end_headers(self):
        if not self.path.startswith('/live/'):
            self.send_header('Cache-Control', 'no-cache')     # a reload always picks up updated files
        super().end_headers()

    def log_message(self, *a):
        pass


if __name__ == '__main__':
    http.server.ThreadingHTTPServer.allow_reuse_address = True
    with http.server.ThreadingHTTPServer(('127.0.0.1', PORT), Handler) as srv:
        print(f'Karviná 3D is running at http://localhost:{PORT}/  (Ctrl+C to stop)')
        try:
            srv.serve_forever()
        except KeyboardInterrupt:
            pass
