"""Build app/data/targets.json. Usage: build_catalog.py NGC.csv addendum.csv stellarium_catalog.txt"""
import csv, json, math, re, sys
from pathlib import Path
ROOT = Path(__file__).resolve().parent.parent
def sx(s, m):
    sign = -1 if s.startswith('-') else 1
    a, b, c = (float(x) for x in s.strip('+-').split(':'))
    return sign*(a+b/60+c/3600)*m
f = lambda v: float(v) if v else None
ngc, messier = {}, {}
for p in sys.argv[1:3]:
    for r in csv.DictReader(open(p, encoding='utf-8'), delimiter=';'):
        if not r['RA']: continue
        ngc[r['Name']] = r
        if r['M'] and r['Type'] != 'Dup': messier[int(r['M'])] = r
st = {}
for line in open(sys.argv[3], encoding='utf-8'):
    if line.startswith('#'): continue
    c = line.rstrip('\n').split('\t')
    if len(c) < 30: continue
    for col, k in ((21,'Sh2-'),(20,'B'),(22,'VdB'),(24,'LDN')):
        if c[col].strip() not in ('','0'): st.setdefault(k+c[col].strip(), c)
out = []
for line in open(ROOT/'tools/curated.txt', encoding='utf-8'):
    if line.startswith('#') or not line.strip(): continue
    ref,name,kind,ha,o3,size,sb,note = [x.strip() for x in line.rstrip('\n').split('|')]
    row, center = None, None
    showpiece = name.startswith('*'); name = name.lstrip('*')
    name, _, keep = name.partition(' #'); name, _, cat = name.partition(' = ')
    if '@' in ref[1:]: ref, center = ref.split('@')
    if ref.startswith('@'):
        ra, dec = map(float, ref[1:].split(','))
        ref = ''
    elif (m := re.match(r'^M(\d+)$', ref)) or re.match(r'^(NGC|IC)\d', ref):
        if m: row = messier.get(int(m[1])) or ngc.get('M%03d' % int(m[1]))
        else:
            p, n = re.match(r'(NGC|IC)(\d+)', ref).groups(); row = ngc.get(f'{p}{int(n):04d}')
        if not row: print('MISSING', ref); continue
        ra, dec = sx(row['RA'],15), sx(row['Dec'],1)
    else:
        c = st.get(ref)
        if not c: print('MISSING', ref); continue
        ra, dec = float(c[1]), float(c[2])
    if center: ra, dec = map(float, center.split(','))
    rough = size.endswith('~'); size, _, tilt = size.rstrip('~').partition('@')
    if size: w, h = map(float, size.split('x'))
    else:
        w = f(row['MajAx']); h = f(row['MinAx']) or w
        if not w: print('NOSIZE', ref); continue
    # w is always the long side, and pa its angle from north toward east
    pa = f(tilt) if tilt else f(row['PosAng']) if row and not size else None
    if pa is None: pa = 90.0 if w >= h else 0.0
    w, h = max(w, h), min(w, h)
    mag = f(row['V-Mag']) if row else None
    if sb: s = float(sb)
    elif ha or o3: s = None
    elif mag and not size: s = mag + 2.5*math.log10(math.pi/4*w*h*3600)
    elif row and f(row['SurfBr']): s = f(row['SurfBr'])-.7   # B to approximate V
    else: print('NOSB', ref, name); continue
    label = re.sub(r'^(NGC|IC|LDN|VdB|B)(\d)', r'\1 \2', ref).replace('VdB','vdB')
    out.append(dict(id=keep or re.sub(r'[^a-z0-9]+','-',(ref or name).lower()).strip('-'), ref=label, name=name, cat=cat or label, kind=kind,
      ra=round(ra,4), dec=round(dec,4), w=w, h=h, mag=mag, sb=round(s,2) if s else None,
      ha=float(ha or 0), o3=float(o3 or 0), pa=pa, rough=rough, note=note, show=showpiece))
assert len({t['id'] for t in out}) == len(out)
(ROOT/'app/data/targets.json').write_text(json.dumps(out, indent=0, ensure_ascii=False))
print(len(out))
