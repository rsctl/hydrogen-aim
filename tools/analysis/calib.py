import os; HERE = os.path.dirname(os.path.abspath(__file__))
import sys, os, pickle, numpy as np
from scipy.optimize import least_squares
n = sys.argv[1]; d = pickle.load(open(HERE + '/%s.cam' % n, 'rb')); A = d['assoc']
CX, CY = 959.5, 539.5
rng = np.random.default_rng(1)
pairs = []
for i in range(0, len(A) - 8, 7):
    a = {k: (x, y) for k, x, y in A[i]}; b = {k: (x, y) for k, x, y in A[i + 6]}
    c = [k for k in a if k in b]
    if len(c) >= 4:
        P = np.array([a[k] for k in c]); Q = np.array([b[k] for k in c])
        if np.abs(P - Q).mean() > 25:
            pairs.append((P, Q))
pairs = pairs[:250]
def R(y, p, r):
    cy, sy, cp, sp, cr, sr = np.cos(y), np.sin(y), np.cos(p), np.sin(p), np.cos(r), np.sin(r)
    Ry = np.array([[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]]); Rx = np.array([[1, 0, 0], [0, cp, -sp], [0, sp, cp]]); Rz = np.array([[cr, -sr, 0], [sr, cr, 0], [0, 0, 1]])
    return Ry @ Rx @ Rz
def res(x):
    F = x[0]; out = []
    for j, (P, Q) in enumerate(pairs):
        y, p, r = x[1 + 3 * j:4 + 3 * j]
        v = np.c_[(P[:, 0] - CX) / F, -(P[:, 1] - CY) / F, np.ones(len(P))]
        w = v @ R(y, p, r).T
        u = np.c_[CX + F * w[:, 0] / w[:, 2], CY - F * w[:, 1] / w[:, 2]]
        out.append((u - Q).ravel())
    return np.concatenate(out)
x0 = np.r_[763.7, np.zeros(3 * len(pairs))]
for j, (P, Q) in enumerate(pairs):
    s = (Q - P).mean(0); x0[1 + 3 * j] = -s[0] / 763.7; x0[2 + 3 * j] = s[1] / 763.7
r = least_squares(res, x0, loss='soft_l1', f_scale=2)
e = np.abs(r.fun)
print(n, 'pairs', len(pairs), 'F %.1f' % r.x[0], 'hfov %.1f' % np.degrees(2 * np.arctan(960 / r.x[0])), 'median px err %.2f' % np.median(e), 'roll sd %.3f deg' % np.degrees(np.std(r.x[3::3])))
