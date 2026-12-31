# The whole flick library again, all players the same way: from kill to kill with exact times, without the tracking noise.
from deep import *
from filt import smooth
wrap=lambda a:(a+np.pi)%(2*np.pi)-np.pi
SRC=[('1800','V2','V2',60.,0.,14.,1.2,[22.45]),('1900','P2','P2',60.,0.,14.,1.5,[]),('1902','Q2','Q2',60.,0.,14.,2.3,[]),('1880','H','H',60.,0.,14.,0.,[]),('1821','J','J',30000/1001,-.008,11.,0.,[])]
def track(cn,fps,cut):
    d=pickle.load(open(cn+'.cam','rb')); cam=d['cam']; t=np.arange(len(cam))/fps
    if cn=='J':
        cam,_=repair(cam); c=np.unwrap(cam,axis=0); j=np.nonzero(np.abs(np.diff(c,axis=0)).max(1)>.75)[0]+1; e=[0,*j,len(c)]
        x=np.arange(0,t[-1],1/60); o=np.full((len(x),2),np.nan)
        for a,b in zip(e,e[1:]):
            if b-a<6: continue
            m=(x>=t[a])&(x<=t[b-1]); o[m]=Ak(t[a:b],c[a:b],method='makima')(x[m])
        ok=np.isfinite(o[:,0]); idx=np.nonzero(ok)[0]; o[~ok]=o[idx[np.searchsorted(idx,np.nonzero(~ok)[0]).clip(0,len(idx)-1)]]
        return x,smooth(o,'b',cut),d['T']
    return t,smooth(cam,'b',cut),d['T']
def records(lab,cn,kn,fps,shift,cut,begin,holes):
    t,cam,T=track(cn,fps,cut); K=pickle.load(open(kn+'.kills','rb')); K=[k for k in K if k['tk']>begin]
    tk=np.array([k['tk'] for k in K])+shift; R=[]; skip={}
    def no(r): skip[r]=skip.get(r,0)+1
    for i in range(len(K)-1):
        t0,t1,w=tk[i],tk[i+1],K[i+1]['w']; T_=t1-t0
        if T_>.56: no('long'); continue
        if T_<.12: no('short'); continue
        if any(t0<h<t1 for h in holes): no('hole'); continue
        if K[i+1]['first']/fps>t0+.035: no('late target'); continue
        a=np.searchsorted(t,t0)-4; b=np.searchsorted(t,t1)+4
        if a<0 or b>len(t): continue
        c=cam[a:b]
        if np.abs(np.diff(c,axis=0)).max()>.5: no('jump'); continue
        P=Ak(t[a:b],c,method='makima'); n=max(7,int(round(T_*60))+1); Q=np.array([-offset(P(y),w) for y in np.linspace(t0,t1,n)])
        D=np.hypot(*Q[0]); end=np.hypot(*Q[-1]); v=np.hypot(*np.diff(Q,axis=0).T)*(n-1)/T_
        if D<.9: no('near'); continue
        if end>.52: no('off at the kill'); continue
        if v[-1]>32: no('fast at the kill'); continue
        if v.max()>16.5*max(1,D)**.81*1.9: no('noise'); continue
        R.append(dict(i=i,q=Q,D=D,dir=float(np.arctan2(Q[0,1],Q[0,0])),T=T_,v=v))
    by={r['i']:r for r in R}
    for r in R:
        nx,pv=by.get(r['i']+1),by.get(r['i']-1); r['next']=nx['D'] if nx else 0.; r['turn']=float(wrap(nx['dir']-r['dir'])) if nx else 0.; r['before']=pv['D'] if pv else 0.; r['bend']=float(wrap(r['dir']-pv['dir'])) if pv else 0.
    return R,skip,(t,cam,K,tk)
def law(R):
    D=np.array([r['D'] for r in R]); T=np.array([r['T'] for r in R]); s2=np.sin([r['dir'] for r in R])**2
    A=np.c_[np.ones(len(D)),np.log(D/.86+1),np.maximum(0,D-28),s2]; w=np.ones(len(D))
    for _ in range(15):
        P=np.diag([0,0,.02,.02]); c=np.linalg.solve((A*w[:,None]).T@A+P*len(D)*1e-1*np.array([0,0,1,1]),(A*w[:,None]).T@T); r=T-A@c; s=1.48*np.median(abs(r)); w=1/(1+(r/(2.2*s))**2)
    c[2]=np.clip(c[2],.0015,.006); c[3]=np.clip(c[3],0,.02); m=T/(A@c); c*=np.median(m) if abs(np.median(m)-1)>.002 else 1
    return c,T/(A@c)
if __name__=='__main__':
    S={}
    for lab,*a in SRC:
        R,skip,_=records(lab,*a); S[lab]=R; c,own=law(R); T=np.array([r['T'] for r in R]); D=np.array([r['D'] for r in R])
        print(lab,'records',len(R),skip,'mean T %.3f mean D %.1f'%(T.mean(),D.mean()),'law',c.round(4),'own pct',np.percentile(own,[1,10,50,90,99]).round(2),'>1.4:',(own>1.4).sum(),'peak near/mid/far',[int(np.median([r['v'].max() for r in R if lo<=r['D']<hi])) for lo,hi in ((1,8),(8,18),(18,60))])
    pickle.dump(S,open('genall.pkl','wb'))
