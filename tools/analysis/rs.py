import os; HERE = os.path.dirname(os.path.abspath(__file__))
import sys, numpy as np
sys.path.insert(0, HERE)
from ev import events, fwd, ang
from fl import flicks

RUNS = {
    'P': [(None, 1900.0)], 'Q': [(None, 1902.0)], 'V': [(None, 1790.0)],
    'Y': [(140.5, 1872.4), (207.9, 1860.5), (274.4, 1883.1), (345.4, 1871.3)],
    'B': [(216.3, 1862.5), (305.4, 1881.3)],
    'A': [(141.5, 1881.3), (497.8, 1882.4), (575.7, 1871.8)],
    'C': [(62.0, 1871.8), (136.6, 1890.8), (198.4, 1870.5)],
    'E': [(62.75, 1870.8)],
    'F': [(62.35, 1800.5), (137.1, 1780.5), (208.6, 1840.1)],
    'G': [(96.25, 1870.4), (163.75, 1868.0)],
    'H': [(None, 1880.46)],
    'I': [(123.1, 1861.28), (232.0, 1870.82)],
    'D': [(81.8, 1880.8), (168.4, 1891.0), (231.7, 1890.5)],
}

_cache = {}


def run_flicks(name, end):
    if name not in _cache:
        _cache[name] = events(name)
    cam, T, K = _cache[name]
    e = np.array([k['e'] for k in K])
    if end is None:
        a, b = 0, len(K)
        b = a + int(np.argmax(np.diff(e) > 180)) + 1 if (np.diff(e) > 180).any() else b
    else:
        a = int(np.searchsorted(e, (end - 60.3) * 60)); b = int(np.searchsorted(e, end * 60 + 5))
    return flicks(name, (a, b)), b - a, (e[b - 1] - e[a]) / 60


def law_fit(F):
    D = np.array([f['D'] for f in F]); T = np.array([f['T'] for f in F])
    A = np.c_[np.ones(len(D)), np.log(D / 0.86 + 1), np.maximum(0, D - 28)]
    m = T < 0.6
    for _ in range(3):
        b = np.linalg.lstsq(A[m], T[m], rcond=None)[0]
        r = T - A @ b; m = (r < 0.08) & (T < 0.6)
    return b


def lawv(b, D):
    D = np.asarray(D)
    return b[0] + b[1] * np.log(D / 0.86 + 1) + b[2] * np.maximum(0, D - 28)


def stats(F, b):
    g = lambda k: np.array([f[k] for f in F])
    D, T = g('D'), g('T')
    r = T - lawv(b, D)
    stall = r > 0.09
    out = dict(n=len(F), resid=np.median(r[~stall]) * 1000, rsd=np.std(r[~stall]) * 1000, stalls=stall.sum(), stall_s=r[stall].sum())
    for lo, hi, nm in ((0, 8, 's'), (8, 18, 'm'), (18, 60, 'l')):
        m = (D >= lo) & (D < hi) & ~stall
        out['T' + nm] = np.median(T[m]) * 1000
        out['pk' + nm] = np.median(g('peak')[m])
        out['dw' + nm] = np.mean(g('dwell')[m]) * 1000
        out['vc' + nm] = np.median(g('vclick')[m])
        out['sh' + nm] = np.median(g('short')[m])
        out['ar' + nm] = np.median(g('arr')[m]) * 1000
        out['on' + nm] = np.median(g('onset')[m]) * 1000
    out['frz'] = g('frz').sum() / max(1, sum(f['n'] for f in F)) * 100
    return out


if __name__ == '__main__':
    names = sys.argv[1:] or list(RUNS)
    ref = run_flicks('P', None)[0] + run_flicks('Q', None)[0]
    b = law_fit(ref)
    print('law P+Q', b.round(4))
    cols = ['n', 'resid', 'rsd', 'stalls', 'stall_s', 'Ts', 'Tm', 'Tl', 'pks', 'pkm', 'pkl', 'dws', 'dwm', 'dwl', 'vcs', 'vcm', 'vcl', 'shm', 'shl', 'arm', 'onm', 'frz']
    print('%-10s %7s %5s' % ('run', 'score', 'kills') + ''.join('%7s' % c for c in cols))
    for nm in names:
        for end, sc in RUNS[nm]:
            F, k, dur = run_flicks(nm, end)
            s = stats(F, b)
            print('%-10s %7.1f %5d' % (nm + ('' if end is None else '@%d' % end), sc, k) + ''.join('%7.1f' % s[c] for c in cols))
