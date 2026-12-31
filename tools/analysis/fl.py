import os; HERE = os.path.dirname(os.path.abspath(__file__))
import sys, pickle, numpy as np
sys.path.insert(0, HERE)
from ev import events, runs, fwd, ang, offset

R = 0.42


def flicks(name, seg=None):
    cam, T, K = events(name)
    f = fwd(cam)
    sp = np.r_[0, ang(f[1:], f[:-1])] * 60
    out = []
    rr = runs(K) if seg is None else [seg]
    for ri, (a, b) in enumerate(rr):
        for j in range(a, b - 1):
            k0, k1 = K[j], K[j + 1]
            e0, e1 = k0['e'], k1['e']
            if e1 - e0 > 90 or k1['first'] > e0:
                continue
            d = ang(f[e0 - 1:e1], k1['w'])
            D = d[0]
            v = sp[e0:e1]
            if len(v) < 3:
                continue
            ins = np.nonzero(d[1:] < R)[0]
            arr = ins[0] + 1 if len(ins) else len(d) - 1
            pk = int(np.argmax(v))
            mv = np.nonzero(v > max(15, 0.15 * v[pk]))[0]
            onset = mv[0] if len(mv) else 0
            stop = pk
            while stop + 1 < len(v) and v[stop + 1] < v[stop]:
                stop += 1
            o_end = offset(cam[e0 - 1 + stop], k1['w'])
            o_0 = offset(cam[e0 - 1], k1['w'])
            u = -o_0 / max(1e-6, np.hypot(*o_0))
            along = (o_end * -1) @ u
            out.append(dict(run=ri, t=(e0 - K[a]['e']) / 60, D=D, T=(e1 - e0) / 60, peak=v[pk], tpk=(pk + 1) / 60, onset=onset / 60,
                            arr=arr / 60, dwell=(len(d) - 1 - arr) / 60, vclick=v[-1], vend=v[-2] if len(v) > 1 else v[-1],
                            short=-(along), stopd=d[stop + 1], first_stroke=(stop + 1) / 60, frz=int(((v[1:-1] < 1) & (v[:-2] > 40) & (v[2:] > 40)).sum()), n=len(v)))
    return out


def summary(F, lab):
    g = lambda k: np.array([x[k] for x in F])
    D = g('D')
    rows = []
    for lo, hi in ((0, 8), (8, 18), (18, 60)):
        m = (D >= lo) & (D < hi) & (g('T') < 1.0)
        rows.append((lo, hi, m.sum(), np.median(g('T')[m]), np.median(g('peak')[m]), np.median(g('arr')[m]), np.median(g('dwell')[m]), np.mean(g('dwell')[m]), np.median(g('vclick')[m]), np.median(g('short')[m]), np.median(g('onset')[m])))
    return rows


if __name__ == '__main__':
    for nm in sys.argv[1:]:
        F = flicks(nm)
        print(nm, 'flicks', len(F))
        for r in summary(F, nm):
            print('  D %2d-%2d n %3d  T %.3f  peak %5.0f  arrive %.3f  dwell med %.3f mean %.3f  vclick %4.1f  short %+.2f  onset %.3f' % r)
