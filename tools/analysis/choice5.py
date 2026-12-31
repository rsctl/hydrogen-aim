from deep import *
import chfit
from scipy.optimize import minimize
def decs(cn,kn,span):
    t,cam,K,T=load(cn,kn,span); out=[]
    for i in range(len(K)-2):
        t0,w0,_=K[i]; t1,w1,_=K[i+1]; t2,w2,_=K[i+2]
        if t1-t0>.62 or t2-t1>.62: continue
        c=chfit.camat(w1); came=offset(chfit.camat(w0),w1); W=[];A=[];ch=None
        for w,a,b,s in T:
            if s<4 or a>t1-.0 or b<t1+.02 or ang(w,w1)<.45: continue
            if any(ang(w,x)<.45 for x in W): continue
            W.append(w); A.append(t1-a)
        for j,w in enumerate(W):
            if ang(w,w2)<.45: ch=j
        if ch is None or len(W)<4: continue
        P=np.array([offset(c,w) for w in W]); A=np.array(A); away=np.maximum(.1,np.hypot(*P.T)); m=len(P); dm=np.hypot(*(P[:,None]-P[None]).transpose(2,0,1)); two=np.full(m,60.)
        for x in range(m):
            for y in range(m):
                if x!=y:
                    bb=[dm[y,z] for z in range(m) if z not in (x,y)]
                    if bb: two[x]=min(two[x],dm[x,y]+min(bb))
        wn=np.hypot(*came); out.append(dict(away=away,ady=np.abs(P[:,1])/away,dx=P[:,0],dy=P[:,1],cos=(P@came)/(max(.1,wn)*away),two=two,age=A,ch=ch,w=wn,t=t1-K[0][0]))
    return out
lo=np.array([0,-.1,0,0,0,0,0,.6]); hi=np.array([6,.15,9,.6,.35,8,14,4.])
def bfit(D,lam=0.0,ref=None):
    best=None
    def f(z):
        z=np.clip(z,lo,hi); v=chfit.nll(z,D)
        return v if ref is None else v+lam*(((z-ref)/(hi-lo))**2).sum()
    for x0 in ((2.05,.06,5.05,.285,.165,4.9,6.,1.8),(1,.05,3,.2,.1,4,10,3),(4,.05,1.5,.3,.1,3,8,2)):
        r=minimize(f,x0,method='Nelder-Mead',options=dict(maxiter=5000,maxfev=5000)); z=np.clip(r.x,lo,hi)
        if best is None or r.fun<best[1]: best=(z,r.fun)
    return best[0]
if __name__=='__main__':
    S={'1800':(3.3,.06,7.5,.37,.22,4.5,8.,2.0),'1821':(5.,.06,1.3,.33,.08,3.5,7.,3.),'1880':(2.05,.06,5.05,.285,.165,4.9,6.,1.8),'1900':(.8,.06,2.6,.2,.11,5.3,4.,1.6),'1902':(.8,.06,2.6,.2,.11,5.3,4.,1.6)}
    DD={k:decs(*v) for k,v in VODS.items()}; allD=sum(DD.values(),[]); ref=bfit(allD); print('pooled',len(allD),dict(zip(chfit.NAMES,ref.round(2))),'%.0f%% %.3f'%(100*chfit.acc(ref,allD),chfit.nll(ref,allD)/len(allD)))
    out={}
    for k,D in DD.items():
        z=bfit(D,lam=25,ref=ref); rk=np.array([int((d['away']<d['away'][d['ch']]-.2).sum()) for d in D]); s=np.array(S[k])
        print('%s n %d nearest %.0f%% 2nd %.0f%% 3rd+ %.0f%% | now: guess %.0f%% nll %.3f | pooled %.0f%% %.3f | own %.0f%% %.3f'%(k,len(D),100*np.mean(rk==0),100*np.mean(rk==1),100*np.mean(rk>1),100*chfit.acc(s,D),chfit.nll(s,D)/len(D),100*chfit.acc(ref,D),chfit.nll(ref,D)/len(D),100*chfit.acc(z,D),chfit.nll(z,D)/len(D)),dict(zip(chfit.NAMES,z.round(2)))); out[k]=z
    pickle.dump((ref,out),open('choice5.pkl','wb')); pickle.dump(DD,open('choice5_D.pkl','wb'))
