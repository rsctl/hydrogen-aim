import os; HERE = os.path.dirname(os.path.abspath(__file__))
import sys, numpy as np, pickle, warnings; warnings.filterwarnings('ignore')
sys.path.insert(0,HERE)
from ev import events, offset, fwd, ang
from scipy.optimize import minimize
import ex
def camat(w):
    return np.array([np.arctan2(w[0], w[2]), np.arcsin(np.clip(w[1], -1, 1))])
def decisions(n, end):
    cam,K,f,e,a,b=ex.segs(n,end); T=ex._c[n][1]
    out=[]
    for j in range(a, b-2):
        k0,k1,k2=K[j],K[j+1],K[j+2]
        if k2['e']-k1['e']>90 or k1['e']-k0['e']>90: continue
        when=k1['e']
        c=camat(k1['w'])
        came=offset(cam[k0['e']-1], k1['w'])
        cand=[]; chosen=None
        for i,t in enumerate(T):
            if t['seen']<3 or t['first']>when or t['last']<when-1: continue
            if ang(t['w'],k1['w'])<0.3: continue
            d=offset(c,t['w']); age=(when-t['first'])/60
            if ang(t['w'],k2['w'])<0.3: chosen=len(cand)
            cand.append((d,age))
        # the chosen one must be there; skip if the next target was not alive at decision time
        if chosen is None or len(cand)<3: continue
        P=np.array([d for d,_ in cand]); A=np.array([a_ for _,a_ in cand])
        away=np.maximum(0.1,np.hypot(*P.T))
        # two more: shortest path through two other candidates
        m=len(P); dm=np.hypot(*(P[:,None]-P[None]).transpose(2,0,1))
        two=np.full(m,60.)
        for t_ in range(m):
            for a_ in range(m):
                if a_==t_: continue
                bb=[dm[a_,x] for x in range(m) if x not in (a_,t_)]
                if bb: two[t_]=min(two[t_],dm[t_,a_]+min(bb))
        w=np.hypot(*came); cosv=(P@came)/(w*away) if w>0.1 else np.zeros(m)
        out.append(dict(away=away,ady=np.abs(P[:,1])/away,dx=P[:,0],cos=cosv,two=two,age=A,ch=chosen,w=w))
    return out
NAMES=['vertical','side','near_turn','far_turn','two','fresh','touch','doubt']
def cost(th,dd):
    vert,side,nt,ft,two,fresh,touch,s=th
    k=dd['away']+vert*dd['ady']+side*dd['dx']+two*dd['two']
    if dd['w']>0.1: k=k-np.maximum(-2,nt-ft*dd['away'])*dd['cos']
    young=dd['age']<0.2; mid=(dd['age']>=0.2)&(dd['age']<0.35)
    k=k+19*young+fresh*mid-touch*np.clip((7-dd['away'])/3,0,1)*(~young)
    return k
def nll(th,D):
    s=max(0.05,th[7]); L=0
    for dd in D:
        u=-cost(th,dd)/s; u-=u.max(); L-=u[dd['ch']]-np.log(np.exp(u).sum())
    return L
def fit(D, x0=(0.8,0.06,2.6,0.2,0.11,5.3,4.0,1.6)):
    r=minimize(nll,np.array(x0),args=(D,),method='Nelder-Mead',options=dict(maxiter=6000,maxfev=6000,xatol=1e-3,fatol=1e-3))
    return r.x, r.fun
def acc(th,D):
    return np.mean([np.argmin(cost(th,dd))==dd['ch'] for dd in D])
if __name__=='__main__':
    sets={}
    for arg in sys.argv[1:]:
        tag,_,names=arg.partition('=')
        D=[]
        for n in names.split(','):
            nm,_,e=n.partition('@'); D+=decisions(nm,float(e) if e else None)
        sets[tag]=D
    G=(0.8,0.06,2.6,0.2,0.11,5.3,4.0,1.6); C=(3.3,0.06,7.5,0.37,0.22,4.5,8.0,2.0)
    for tag,D in sets.items():
        x,f=fit(D)
        print('%-6s n %d  fitted %s  nll %.1f per choice %.3f  guess %.0f%% | with glide %.0f%% (nll %.1f) classic %.0f%% (nll %.1f)'%(tag,len(D),' '.join('%s %.2f'%(a,b) for a,b in zip(NAMES,x)),f,f/len(D),100*acc(x,D),100*acc(G,D),nll(np.array(G),D),100*acc(C,D),nll(np.array(C),D)))
        pickle.dump(x,open(HERE + '/choice_%s.pkl'%tag,'wb'))
