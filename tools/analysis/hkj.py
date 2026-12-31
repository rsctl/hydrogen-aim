import os; HERE = os.path.dirname(os.path.abspath(__file__))
import sys, pickle, numpy as np
sys.path.insert(0,HERE)
from ev import fwd, ang
from au import onsets
FPS=30000/1001
d=pickle.load(open('J.cam','rb')); cam,T=d['cam'],d['T']; f=fwd(cam); N=len(cam)
tt,_,_=onsets('J.pcm',th=.7); tt=tt[(tt>2.8)&(tt<64)]
B=np.array(sorted(t['first'] for t in T if t['seen']>=5 and 85<t['first']<1900 and not any(u is not t and u['last']<t['first'] and t['first']-u['last']<40 and ang(u['w'],t['w'])<1.0 for u in T)))
print('births',len(B),'sounds',len(tt))
best=[]
for off in np.arange(-0.3,0.2,0.002):
    fr=np.ceil((tt+off)*FPS); best.append((sum(np.min(np.abs(B-x))==0 for x in fr),off))
m=max(best)[0]; off=np.mean([o for s,o in best if s>=m-2]); print('best',m,'off %.3f'%off,[round(o,3) for s,o in best if s>=m-2])
tk=tt+off   # moment of the kill in video time
# births with no sound
nb=[b for b in B if np.min(np.abs(tk*FPS-b))>2.5]; print('births without sound',nb)
K=[];used=set()
for x in list(tk):
    e0=int(np.ceil(x*FPS)); cand=[]
    for i,t in enumerate(T):
        if i in used or t['seen']<2 or t['first']>e0-2 or t['last']<e0-14 or t['last']>e0+1: continue
        cand.append((ang(f[max(0,e0-2):e0],t['w']).min(),i))
    if not cand: print('no target at %.2f'%x); continue
    dd,i=min(cand); used.add(i)
    if dd>0.8: print('far %.2f at %.2f frame %d'%(dd,x,e0))
    K.append(dict(e=e0,tk=x,w=T[i]['w'],first=T[i]['first'],id=i,last_off=dd))
print('kills',len(K),'dist pct',np.percentile([k['last_off'] for k in K],[10,50,90,97]).round(2),'first/last',K[0]['tk'],K[-1]['tk'])
pickle.dump(K,open('J.kills','wb'))
