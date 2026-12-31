import os; HERE = os.path.dirname(os.path.abspath(__file__))
# kill list with its target from known kill times (seconds): the target nearest the crosshair that ends there
import sys, pickle, numpy as np
sys.path.insert(0,HERE)
from ev import fwd, ang
def births(T,a,b):
    B=[]
    for i,t in enumerate(T):
        if t['seen']<5 or not a<t['first']<b: continue
        if any(u is not t and u['last']<t['first'] and t['first']-u['last']<60 and ang(u['w'],t['w'])<1.2 for u in T): continue
        B.append(t['first'])
    return np.array(sorted(B))
def build(cam_name,tk,out,fps=60.,far=0.9):
    d=pickle.load(open(cam_name+'.cam','rb')); T=d['T']; f=fwd(d['cam']); used=set(); K=[]
    for x in tk:
        e0=int(np.ceil(x*fps-1e-6)); c=[]
        for i,t in enumerate(T):
            if i in used or t['seen']<2 or t['last']<e0-20 or t['first']>e0-2 or t['last']>e0+2: continue
            c.append((ang(f[max(0,e0-3):e0+1],t['w']).min(),i))
        if not c: print(out,'no target at %.2f (frame %d)'%(x,e0)); continue
        dd,i=min(c)
        if dd>far: print(out,'far %.2f at %.2f (frame %d)'%(dd,x,e0))
        used.add(i); K.append(dict(e=e0,tk=x,w=T[i]['w'],first=T[i]['first'],id=i,last_off=dd))
    print(out,len(K),'of',len(tk),'distance at the kill pct 50/90/98',np.percentile([k['last_off'] for k in K],[50,90,98]).round(2))
    pickle.dump(K,open(out+'.kills','wb')); return K
if __name__=='__main__':
    q=np.load('k/Q_hud.npy'); q=q[q<3727]; T=pickle.load(open('Q2.cam','rb'))['T']; B=births(T,140,3730)
    for lab,x in (('Q',q),):
        dl=np.array([ (B[(B>=y-6)&(B<=y+6)]-y)[np.argmin(abs(B[(B>=y-6)&(B<=y+6)]-y))] if ((B>=y-6)&(B<=y+6)).any() else 99 for y in x]); print(lab,'births',len(B),'birth minus counter',{int(v):int((dl==v).sum()) for v in np.unique(dl)})
    build('Q2',(q-0.5)/60,'Q2')
