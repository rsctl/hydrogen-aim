import os; HERE = os.path.dirname(os.path.abspath(__file__))
import sys, pickle, numpy as np
sys.path.insert(0, HERE)
from cam import basis

D2R = np.pi / 180


def fwd(c):
    y, p = c[..., 0], c[..., 1]
    return np.stack([np.cos(p) * np.sin(y), np.sin(p), np.cos(p) * np.cos(y)], -1)


def ang(a, b):
    return np.degrees(np.arccos(np.clip((a * b).sum(-1), -1, 1)))


def offset(c, w):
    rt, up, fw = basis(*c)
    return np.degrees(np.array([np.arctan2(w @ rt, w @ fw), np.arctan2(w @ up, w @ fw)]))


def events(name):
    d = pickle.load(open(HERE + '/%s.cam' % name, 'rb'))
    cam, T = d['cam'], d['T']
    f = fwd(cam)
    K = []
    for i, t in enumerate(T):
        if t['seen'] < 3:
            continue
        L = t['last']
        if L + 1 >= len(cam):
            continue
        a = ang(f[L], t['w'])
        if a < float(__import__('os').environ.get('KR', 1.0)):
            again = [u for u in T if 0 <= u['first'] - L <= 12 and ang(u['w'], t['w']) < 0.6]
            if not again:
                K.append({'e': L + 1, 'w': t['w'], 'first': t['first'], 'id': i, 'last_off': a})
    K.sort(key=lambda k: k['e'])
    import os
    if os.path.exists(HERE + '/%s.kills' % name): K = pickle.load(open(HERE + '/%s.kills' % name, 'rb'))
    return cam, T, K


def runs(K, gap=3.0):
    e = np.array([k['e'] for k in K])
    out = []; s = 0
    for i in range(1, len(e) + 1):
        if i == len(e) or e[i] - e[i - 1] > gap * 60:
            if i - s > 80:
                out.append((s, i))
            s = i
    return out


if __name__ == '__main__':
    for nm in sys.argv[1:]:
        cam, T, K = events(nm)
        for a, b in runs(K):
            e0, e1 = K[a]['e'], K[b - 1]['e']
            print(nm, 'kills', b - a, 'from %.1f to %.1f s (%.1f s)' % (e0 / 60, e1 / 60, (e1 - e0) / 60))
