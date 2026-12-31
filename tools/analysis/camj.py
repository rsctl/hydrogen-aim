import sys, os, numpy as np, pickle
from collections import Counter

F = float(os.environ.get('FOC', 763.7))
CX, CY = 959.5, float(os.environ.get('CYV', 539.5))
DBG = [int(x) for x in os.environ['DBG'].split(',')] if os.environ.get('DBG') else None


def basis(yaw, pit):
    cy, sy, cp, sp = np.cos(yaw), np.sin(yaw), np.cos(pit), np.sin(pit)
    fw = np.array([cp * sy, sp, cp * cy])
    rt = np.array([cy, 0.0, -sy])
    up = np.array([-sp * sy, cp, -sp * cy])
    return rt, up, fw


def proj(W, c):
    rt, up, fw = basis(*c)
    x, y, z = W @ rt, W @ up, W @ fw
    z = np.maximum(z, 1e-3)
    return np.c_[CX + F * x / z, CY - F * y / z]


def back(P, c):
    rt, up, fw = basis(*c)
    x = (P[:, 0] - CX) / F
    y = -(P[:, 1] - CY) / F
    d = x[:, None] * rt + y[:, None] * up + fw
    return d / np.linalg.norm(d, axis=1, keepdims=True)


def solve(W, P, c):
    c = np.array(c, float)
    for _ in range(8):
        r0 = (proj(W, c) - P).ravel()
        e = 1e-6
        J = np.c_[((proj(W, c + [e, 0]) - P).ravel() - r0) / e, ((proj(W, c + [0, e]) - P).ravel() - r0) / e]
        if not np.isfinite(J).all() or not np.isfinite(r0).all():
            break
        d = np.linalg.lstsq(J, -r0, rcond=None)[0]
        c = c + d
        if abs(d).max() < 1e-8:
            break
    r = proj(W, c) - P
    return c, np.sqrt((r ** 2).sum(1))


def robust(W, P, c):
    c2, r = solve(W, P, c)
    if len(P) < 3 or r.max() < 4:
        return c2, r, r < 12
    best = None
    for j in range(len(P)):
        m = np.ones(len(P), bool); m[j] = False
        cc, rr = solve(W[m], P[m], c)
        full = np.sqrt(((proj(W, cc) - P) ** 2).sum(1))
        inl = full < 4
        sc = (inl.sum(), -np.median(full))
        if best is None or sc > best[0]:
            best = (sc, cc, inl)
    _, cc, inl = best
    if inl.sum() >= 2:
        cc, rr = solve(W[inl], P[inl], cc)
        full = np.sqrt(((proj(W, cc) - P) ** 2).sum(1))
        return cc, full, full < 4
    return c2, r, r < 4


def load(path):
    fr = []
    for l in open(path):
        v = l.split()
        a = np.array(v[1:], float).reshape(-1, 3) if len(v) > 1 else np.zeros((0, 3))
        fr.append(a)
    return fr


def clean(fr):
    near = [a[(np.hypot(a[:, 0] - CX, a[:, 1] - CY) < 2.5)] for a in fr]
    ca = np.array([n[0, 2] for n in near if len(n) == 1])
    acr = np.median(ca) if len(ca) > 50 else 0
    cnt = Counter()
    for a in fr:
        for x, y, _ in a:
            cnt[(int(x // 3), int(y // 3))] += 1
    static = {k for k, c in cnt.items() if c > 0.08 * len(fr) and abs(k[0] * 3 - CX) + abs(k[1] * 3 - CY) > 12}
    obs = []
    for a in fr:
        keep = []
        for x, y, ar in a:
            if (int(x // 3), int(y // 3)) in static:
                continue
            d = np.hypot(x - CX, y - CY)
            if acr and d < 9:
                if ar < acr * 1.3:
                    continue
                t = ar - acr
                x, y = (ar * x - acr * CX) / t, (ar * y - acr * CY) / t
                ar = t
            keep.append((x, y, ar))
        obs.append(np.array(keep).reshape(-1, 3))
    return obs, acr, static


def run(name):
    fr = load(name + '.b')
    if os.environ.get('NF'):
        fr = fr[:int(os.environ['NF'])]
    obs, acr, static = clean(fr)
    n = len(obs)
    cam = np.zeros((n, 2)); ok = np.zeros(n, bool); res = np.zeros(n)
    T = []; alive = []; A_ = []
    c = np.zeros(2); v = np.zeros(2); lost = 0
    for i in range(n):
        o = obs[i]
        cp = c + v
        pairs = []
        if alive and len(o):
            Wk = np.array([T[k]['w'] for k in alive])
            pr = proj(Wk, cp)
            dd = np.hypot(pr[:, None, 0] - o[None, :, 0], pr[:, None, 1] - o[None, :, 1])
            need = min(len(alive), len(o)) - 1
            if len(o) >= 2 and len(alive) >= 2 and (dd.min(1) < 12).sum() < max(2, need):
                best = (sum((np.sort(dd.min(1)) < 12)), 0, None)
                for a in range(len(alive)):
                    for b in range(len(o)):
                        s = o[b, :2] - pr[a]
                        if np.hypot(*s) > 900: continue
                        cc = cp + np.array([-s[0], s[1]]) / F
                        cc, _ = solve(Wk[a:a+1], o[b:b+1, :2], cc)
                        if abs(cc - c).max() > 0.7: continue
                        q0 = proj(Wk, cc); q = np.hypot(q0[:, None, 0] - o[None, :, 0], q0[:, None, 1] - o[None, :, 1]).min(1)
                        cn = (q < 14).sum(); sc = (cn, -np.hypot(*(cc - cp)))
                        if sc > best[:2] and cn >= 2: best = (cn, sc[1], cc)
                if best[2] is not None:
                    cp = best[2]; pr = proj(Wk, cp)
                    dd = np.hypot(pr[:, None, 0] - o[None, :, 0], pr[:, None, 1] - o[None, :, 1])
            lim = 25 + 0.1 * np.hypot(*(v * F))
            for _ in range(min(len(alive), len(o))):
                a, b = np.unravel_index(np.argmin(dd), dd.shape)
                if dd[a, b] > lim:
                    break
                pairs.append((alive[a], b))
                dd[a, :] = 1e9; dd[:, b] = 1e9
        if DBG and DBG[0] <= i <= DBG[1]:
            print(i, 'alive', len(alive), 'obs', len(o), 'pairs', len(pairs))
        if pairs:
            Wm = np.array([T[k]['w'] for k, _ in pairs]); Pm = o[[b for _, b in pairs], :2]
            c2, r, inl = robust(Wm, Pm, cp)
            pairs = [p for p, q in zip(pairs, inl) if q]
            if pairs and np.isfinite(c2).all():
                v = c2 - c; c = c2
                ok[i] = True; res[i] = r[inl].mean()
            else:
                pairs = []
        if not ok[i]:
            v = np.zeros(2); lost += 1
            if lost >= 2:
                alive = []
        else:
            lost = 0
        cam[i] = c
        used = {b for _, b in pairs}
        hit = {k for k, _ in pairs}
        A_.append([(k, o[b, 0], o[b, 1]) for k, b in pairs])
        for k, b in pairs:
            t = T[k]; t['last'] = i; t['seen'] += 1
            wn = back(o[b:b + 1, :2], c)[0]
            if t['seen'] < 30:
                t['w'] = t['w'] * 0.8 + wn * 0.2; t['w'] /= np.linalg.norm(t['w'])
            t['px'] = o[b, :2]; t['ar'] = o[b, 2]
        for k in list(alive):
            if k not in hit and i - T[k]['last'] > 2:
                alive.remove(k)
        for b in range(len(o)):
            if b in used:
                continue
            if alive:
                pr = proj(np.array([T[k]['w'] for k in alive]), c)
                if np.hypot(*(pr - o[b, :2]).T).min() < 8:
                    continue
            w = back(o[b:b + 1, :2], c)[0]
            T.append({'w': w, 'first': i, 'last': i, 'seen': 1, 'px': o[b, :2], 'ar': o[b, 2]})
            alive.append(len(T) - 1)
    pickle.dump({'cam': cam, 'ok': ok, 'res': res, 'T': T, 'n': n, 'acr': acr, 'assoc': A_}, open(name + '.cam', 'wb'))
    print(name, 'frames', n, 'solved %.3f' % ok.mean(), 'res %.2f' % np.median(res[ok]), 'targets', len(T), 'crosshair area', acr, 'static', len(static))


if __name__ == '__main__':
    for nm in sys.argv[1:]:
        run(nm)
