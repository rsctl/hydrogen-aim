import os; HERE = os.path.dirname(os.path.abspath(__file__))
import sys, pickle, warnings; warnings.filterwarnings('ignore')
sys.path.insert(0,HERE)
import numpy as np, rs
from ev import events, fwd, ang
from rs import RUNS, run_flicks, law_fit, lawv
_c={}
def segs(n,end):
    if n not in _c:
        cam,T,K=events(n); f=fwd(cam); _c[n]=(cam,T,K,f)
    cam,T,K,f=_c[n]; e=np.array([k['e'] for k in K])
    if end is None:
        a=0; b=int(np.argmax(np.diff(e)>180))+1 if (np.diff(e)>180).any() else len(e)
    else: a=int(np.searchsorted(e,(end-60.3)*60)); b=int(np.searchsorted(e,end*60+5))
    return cam,K,f,e,a,b
def smooth(f):
    # speed over 2 frames steps: insensitive to a recording that repeats or doubles a game frame
    return np.r_[0,0,ang(f[2:],f[:-2])]*30
def st(n,end):
    cam,K,f,e,a,b=segs(n,end); s2=smooth(f); s1=np.r_[0,ang(f[1:],f[:-1])]*60
    F=[]
    for j in range(a,b-1):
        e0,e1=K[j]['e'],K[j+1]['e']
        if e1-e0>90 or K[j+1]['first']>e0 or e1-e0<3: continue
        D=ang(f[e0-1],K[j+1]['w']); v2=s2[e0+1:e1]; v1=s1[e0:e1]
        acc=np.max(np.diff(s2[e0:e1+1]))*60
        F.append((D,(e1-e0)/60,v2.max(),v1.max(),acc))
    F=np.array(F); D,T,p2,p1,ac=F.T
    E=e[a:b]/60; g=np.diff(E)
    r1=[((E>=x)&(E<x+1)).sum() for x in np.arange(E[0],E[-1]-1,.05)]
    r3=[((E>=x)&(E<x+3)).sum()/3 for x in np.arange(E[0],E[-1]-3,.05)]
    r5=[((E>=x)&(E<x+5)).sum()/5 for x in np.arange(E[0],E[-1]-5,.05)]
    o={'kills':b-a,'dur':E[-1]-E[0],'kps':(b-a-1)/(E[-1]-E[0]),'max1s':max(r1),'t1s>=5%':100*np.mean(np.array(r1)>=5),'max3s':max(r3),'max5s':max(r5),'min5s':min(r5),'T p10':np.percentile(T,10)*1000,'T p50':np.median(T)*1000,'T p90':np.percentile(T,90)*1000,'meanD':D.mean()}
    ok=T<.55
    for lo,hi in ((0,5),(5,10),(10,15),(15,20),(20,30),(30,60)):
        m=(D>=lo)&(D<hi); k='%d-%d'%(lo,hi)
        o['T '+k]=np.mean(T[m&ok])*1000; o['Tq10 '+k]=np.percentile(T[m],10)*1000
        o['pk '+k]=np.median(p2[m]); o['pk90 '+k]=np.percentile(p2[m],90); o['ac '+k]=np.median(ac[m])/1000
        o['n '+k]=m.sum()
    o['topspd']=np.percentile(p2,98); 
    return o
if __name__=='__main__':
    cols=[]
    for n in sys.argv[1:]:
        nm,_,x=n.partition('@')
        if nm not in RUNS: RUNS[nm]=[(None,0)]
        for end,sc in RUNS[nm]:
            if x and float(x)!=end: continue
            cols.append((nm+('' if end is None else '@%d'%end),sc,st(nm,end)))
    print('%-12s'%''+''.join('%9s'%c[0] for c in cols)); print('%-12s'%'score'+''.join('%9.0f'%c[1] for c in cols))
    for k in cols[0][2]: print('%-12s'%k+''.join('%9.2f'%c[2][k] if ('kps' in k or 's' == k[-1] and k[:3] in('max','min')) else '%9.1f'%c[2][k] for c in cols))
