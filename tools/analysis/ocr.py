import os; HERE = os.path.dirname(os.path.abspath(__file__))
import sys, numpy as np, re, pickle, os
from rapidocr_onnxruntime import RapidOCR
eng = RapidOCR()
# name: (h, w, row box of accuracy (y0,y1,x0,x1))
G = {'P': (85, 175, (46, 58, 0, 175)), 'Q': (100, 180, (33, 45, 0, 180)), 'V': (75, 210, (25, 37, 0, 210)), 'D': (100, 240, (47, 59, 0, 140)), 'E': (100, 240, (47, 59, 0, 140)), 'F': (100, 240, (69, 81, 0, 140)), 'G': (100, 240, (47, 59, 0, 140)), 'H': (230, 310, (128, 144, 0, 300)),
     'A': (100, 240, (47, 59, 0, 140)), 'B': (100, 240, (47, 59, 0, 140)), 'Y': (100, 240, (47, 59, 0, 140)), 'C': (100, 117, (47, 59, 0, 117)), 'I': (100, 240, (47, 59, 0, 140))}
def read(n, lo, hi):
    h, w, (y0, y1, x0, x1) = G[n]
    a = np.memmap(HERE + '/%s.hud' % n, 'uint8', 'r').reshape(-1, h, w)
    row = a[lo:hi, y0:y1, x0:x1]
    b = row > 150
    ch = np.r_[True, (b[1:] ^ b[:-1]).sum((1, 2)) > 3]
    out = []; last = None
    for i in np.nonzero(ch)[0]:
        im = np.repeat(np.repeat(row[i], 3, 0), 3, 1)
        im = np.stack([im] * 3, -1)
        r, _ = eng(im)
        txt = ' '.join(x[1] for x in r) if r else ''
        m = re.search(r'(\d+)\s*/\s*(\d+)', txt.replace(' ', ''))
        if m:
            v = (int(m.group(1)), int(m.group(2)))
            if v != last: out.append((lo + i, v)); last = v
    return out
def clean(r, kc=None):
    c = [(f, (a, b)) for f, (a, b) in r if 0 <= b - a <= 12 and (kc is None or -2 <= kc(f) - a <= 5)]
    good = []
    for i, (f, (a, b)) in enumerate(c):
        nxt = c[i + 1:i + 3]
        if len(nxt) == 2 and not all(a2 >= a and b2 >= b and b2 - a2 >= b - a for _, (a2, b2) in nxt): continue
        if good and (a < good[-1][1][0] or b < good[-1][1][1]): continue
        good.append((f, (a, b)))
    return good
def misses(good):
    out = []
    for (f0, (a0, b0)), (f1, (a1, b1)) in zip(good, good[1:]):
        for _ in range((b1 - a1) - (b0 - a0)): out.append((f0, f1))
    return out
if __name__ == '__main__':
    n = sys.argv[1]; lo, hi = int(float(sys.argv[2]) * 60), int(float(sys.argv[3]) * 60)
    r = read(n, lo, hi)
    pickle.dump(r, open(HERE + '/ocr_%s_%d.pkl' % (n, lo), 'wb'))
    import sys as _s; _s.path.insert(0, HERE)
    from ev import events
    cam, T, K = events(n); e = np.array([k['e'] for k in K]); e0 = e[(e >= lo)][0]
    kc = lambda f: int(((e >= lo) & (e <= f)).sum())
    good = clean(r, kc)
    pickle.dump(good, open(HERE + '/ocrg_%s_%d.pkl' % (n, lo), 'wb'))
    ms = misses(good)
    print(n, sys.argv[2], 'readings', len(r), 'kept', len(good), 'last', good[-1] if good else None, 'misses', len(ms), [(round(f/60,2), round(g/60,2)) for f, g in ms])
