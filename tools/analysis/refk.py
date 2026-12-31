from m30 import *
fps=30000/1001
K=pickle.load(open('J.kills','rb')); d=pickle.load(open('J.cam','rb')); T=d['T']; f=fwd(d['cam'])
for k in K: k['tk']=k.setdefault('ts',k['tk'])
B=[]
for i,q in enumerate(T):
    if q['seen']<4 or not 90<q['first']<1880: continue
    if any(j!=i and u['last']<q['first'] and q['first']-u['last']<40 and ang(u['w'],q['w'])<1.2 for j,u in enumerate(T)): continue
    B.append(q['first'])
B=sorted(B); n0=len(B); used=set(); nb=0; dl=[]
for k in K:
    x=k['ts']*fps; c=[(abs(b-.5-x),b) for b in B if b not in used and abs(b-.5-x)<2.1]
    if c:
        b=min(c)[1]; used.add(b); k['tk']=(b-.5)/fps; nb+=1; dl.append(b-.5-x)
print('births',n0,'used',nb,'of',len(K),'shift frames mean %.2f sd %.2f'%(np.mean(dl),np.std(dl)))
g=np.diff([k['tk'] for k in K]); print('min gaps',np.sort(g)[:6].round(3)); pickle.dump(K,open('J.kills','wb'))
# a kill needs the crosshair on the target: the nearest moment where it is, at most 50 ms away
from scipy.interpolate import Akima1DInterpolator as Ak
t,cam,_=load('J'); sh=[]; bad=0
for k in K:
    a=np.searchsorted(t,k['tk'])-5; b=a+11
    P=Ak(t[a:b],np.unwrap(cam[a:b],axis=0),method='makima'); x=np.arange(-.05,.0501,.002)
    d=np.array([np.hypot(*offset(P(k['tk']+z),k['w'])) for z in x]); k['off0']=d[25]
    lim=max(0.33,d.min()+0.03); ok=np.nonzero(d<=lim)[0]; i=ok[np.argmin(abs(x[ok]))]; k['dmin']=d[i]
    if d[i]>0.5: bad+=1
    sh.append(x[i]); k['tk']=k['tk']+x[i]
sh=np.array(sh); print('moved %d, mean %.1f ms, sd %.1f, still off %d, off at kill pct'%((sh!=0).sum(),1000*sh.mean(),1000*sh.std(),bad),np.percentile([k['dmin'] for k in K],[10,50,90]).round(2))
pickle.dump(K,open('J.kills','wb'))
