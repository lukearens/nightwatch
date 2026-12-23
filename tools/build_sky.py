"""Compact d3-celestial star and constellation data for the dome. Usage: build_sky.py stars.json lines.json"""
import json, sys
from pathlib import Path
s = [[round(f['geometry']['coordinates'][0] % 360, 2), round(f['geometry']['coordinates'][1], 2), f['properties']['mag'],
      round(float(f['properties']['bv'] or 0), 1)] for f in json.load(open(sys.argv[1]))['features']
     if f['properties']['mag'] <= 5.4 and f['geometry']['coordinates'][1] > -50]
l = [[[round(a % 360, 2), round(b, 2)] for a, b in seg] for f in json.load(open(sys.argv[2]))['features'] for seg in f['geometry']['coordinates']]
out = Path(__file__).resolve().parent.parent/'app/static/sky.json'
out.write_text(json.dumps({'stars': s, 'lines': l}, separators=(',', ':'))); print(len(s), out.stat().st_size)
