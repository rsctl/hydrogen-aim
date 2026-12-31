import os; HERE = os.path.dirname(os.path.abspath(__file__))
import sys, pickle, numpy as np
sys.path.insert(0, HERE)
from ev import fwd, ang
# Kills found from the target that the crosshair reaches and the new target born right after: for videos where the crosshair hides the target.
def events2(name, reach=0.6, win=14):
    d = pickle.load(open(HERE + '/%s.cam' % name, 'rb'))
    cam, T = d['cam'], d['T']; f = fwd(cam); n = len(cam)
    ends = []
    for i, t in enumerate(T):
        if t['seen'] < 3 or t['last'] + 1 >= n: continue
        L = t['last']
        if [u for u in T if 0 <= u['first'] - L <= 12 and ang(u['w'], t['w']) < 0.6]: continue
        ends.append((L, i))
    births = sorted((t['first'], j) for j, t in enumerate(T) if t['seen'] >= 3)
    bf = np.array([b for b, _ in births])
    K = []; used = set()
    for L, i in sorted(ends):
        w = T[i]['w']
        d = ang(f[L:min(n, L + win)], w)
        if d.min() > reach: continue
        # the new target: born after L, far from this one, not a target seen before at that place
        c = [j for b, j in births if L < b <= L + win and j not in used and ang(T[j]['w'], w) > 1.5
             and not [u for u in T if u['last'] < b and b - u['last'] < 40 and ang(u['w'], T[j]['w']) < 0.6]]
        if c:
            j = c[0]; used.add(j); e = T[j]['first']
        else:
            e = None
        K.append({'e': e, 'w': w, 'first': T[i]['first'], 'id': i, 'last': L, 'reach': L + int(np.argmin(d))})
    return cam, T, K
if __name__ == '__main__':
    n = sys.argv[1]
    cam, T, K = events2(n)
    e = [k['e'] for k in K]
    print(n, 'kills', len(K), 'with birth', sum(x is not None for x in e))
    if len(sys.argv) > 2:
        from ev import events
        _, _, K1 = events(n); e1 = np.array([k['e'] for k in K1])
        d = [min(abs(e1 - x)) for x in e if x is not None]
        print('vs old: old kills', len(e1), 'match within 1 frame', np.mean(np.array(d) <= 1), 'hist', np.bincount(np.minimum(d, 10)))
