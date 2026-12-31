import os; HERE = os.path.dirname(os.path.abspath(__file__))
# same measure for the three videos: everything looked at 30 times per second, with kill times apart
import sys, pickle, numpy as np, warnings; warnings.filterwarnings('ignore')
sys.path.insert(0,HERE)
from ev import fwd, ang, offset, events, basis
R=0.43
def repair(cam):
    f=fwd(cam); v=np.r_[0,ang(f[1:],f[:-1])]; n=len(v); dup=np.zeros(n,bool)
    for j in range(2,n-2):
        a,b=v[j-1],v[j+1]
        if v[j]<0.02 and (b>0.25 or a>0.25) and not dup[j-1]: dup[j]=True
    out=cam.copy(); real=np.nonzero(~dup)[0]
    for j in np.nonzero(dup)[0]:
        k=np.searchsorted(real,j)
        if k<2 or k+1>=len(real): continue
        ii=real[[k-2,k-1,k,k+1]]
        if np.abs(np.diff(cam[ii],axis=0)).max()>0.6: continue
        out[j]=np.polyfit(ii-j,cam[ii],3)[-1]
    return out,dup
def load(name,span=None,phase=0,rep=True):
    if name=='J':
        d=pickle.load(open('J.cam','rb')); cam=d['cam']; K=pickle.load(open('J.kills','rb')); fps=30000/1001
        if rep: cam,dup=repair(cam)
        t=np.arange(len(cam))/fps; k=[(q['tk'],q['w'],q['first']/fps) for q in K]
    else:
        cam,T,K=events(name); a,b=span if span else (0,1e9)
        k=[(q.get('tk',(q['e']-0.5)/60),q['w'],q['first']/60) for q in K if a<=q['e']/60<=b]
        cam=cam[phase::2]; t=(np.arange(len(cam))*2+phase)/60
    return t,cam,k
def flicks(t,cam,K):
    f=fwd(cam); sp=np.r_[0,ang(f[1:],f[:-1])/np.diff(t)]
    out=[]
    for i in range(len(K)-1):
        t0,w0,_=K[i]; t1,w1,b1=K[i+1]; T=t1-t0
        if T>1.0 or b1>t0+0.04: continue
        a=np.searchsorted(t,t0)-1; b=np.searchsorted(t,t1)   # frames a.. b-1 (last frame before the kill)
        if b-a<4: continue
        o=np.array([offset(cam[j],w1) for j in range(a,b)])*-1  # crosshair - target
        d=np.hypot(*o.T); D=d[0]
        if D<1.2: continue
        u=-o[0]/D; al=o@u; la=o@np.array([-u[1],u[0]])       # along: negative short, positive past
        v=sp[a+1:b]; tt=t[a:b]
        if np.max(np.hypot(*np.diff(o,axis=0).T))>30: continue
        pk=int(np.argmax(v)); th=max(12,0.10*v[pk])
        on=0
        while on<pk and v[on]<th: on+=1
        # end of the first stroke: first local minimum after the peak under 25% of it
        st=pk
        while st+1<len(v) and (v[st+1]<v[st] or v[st]>0.35*v[pk]): st+=1
        e=st+1
        ins=np.nonzero(d[1:]<R)[0]; arr=tt[1+ins[0]] if len(ins) else t1
        # stays inside until the end from:
        j=len(d)-1
        while j>0 and d[j]<R: j-=1
        last_in=tt[min(j+1,len(d)-1)]
        s=len(v)-1; c=0
        while s>=0 and v[s]<40 and d[s+1]<1.5: c+=1; s-=1
        corr=np.hypot(*(o[-1]-o[e]))
        path=np.hypot(*np.diff(o,axis=0).T).sum()/max(1e-6,np.hypot(*(o[-1]-o[0])))
        out.append(dict(i=i,t0=t0-K[0][0],D=D,T=T,peak=v[pk],tpk=(tt[pk+1]-t0),on=tt[on]-t0,al=al[e],la=la[e],stop=d[e],tstop=tt[e]-t0,dwell=t1-arr,dwell2=t1-last_in,settle=c/30*1.0,vclick=v[-1],click=d[-1],cal=al[-1],cla=la[-1],corr=corr,past=max(0,al.max()),path=path,bow=np.abs(la[:e+1]).max()/D,after=t1-tt[e],dirv=np.degrees(np.arctan2(u[1],u[0])),mins=int(((v[1:-1]<v[:-2])&(v[1:-1]<=v[2:])&(v[1:-1]<0.6*v[pk])).sum())))
    return out
RUNS={'VOD1821':('J',None),'M2_1880':('M',(68,131)),'N1_1881':('N',(7,69)),'N2_1880':('N',(70,134)),'N3_1880':('N',(139,202)),'M1':('M',(12,67)),'R1_1871':('R',(14,75)),'R2_1880':('R',(78,139)),'R3_1860':('R',(141,201.5)),'R5_1850':('R',(214.2,275.5)),'VOD1900':('P2',None),'VOD1902':('Q2',None),'VOD1800':('V2',None),'VOD1880':('H',None)}
if __name__=='__main__':
    res={k:flicks(*load(*v)) for k,v in RUNS.items()}
    pickle.dump(res,open('m30.pkl','wb'))
    g=lambda F,k:np.array([x[k] for x in F])
    names=list(res); print('%-26s'%''+''.join('%10s'%n for n in names))
    def row(lab,fn): print('%-26s'%lab+''.join('%10.3f'%fn(res[n]) for n in names))
    row('n',len)
    for lo,hi in ((1,8),(8,18),(18,60)):
        S=lambda F:[x for x in F if lo<=x['D']<hi]
        print('--- D %d-%d'%(lo,hi)); row('n',lambda F:len(S(F))); row('D med',lambda F:np.median(g(S(F),'D')))
        for k,fn in (('T',np.median),('on',np.median),('peak',np.median),('tpk',np.median),('tstop',np.median),('after',np.median),('dwell',np.median),('dwell2',np.median),('settle',np.mean),('vclick',np.median),('stop',np.median)):
            row(k+' '+fn.__name__,lambda F:fn(g(S(F),k)))
        row('al med',lambda F:np.median(g(S(F),'al'))); row('al sd',lambda F:np.std(np.clip(g(S(F),'al'),-3,3))); row('la sd',lambda F:np.std(np.clip(g(S(F),'la'),-2,2)))
        row('stop inside %',lambda F:100*np.mean(g(S(F),'stop')<R)); row('past>0.43 %',lambda F:100*np.mean(g(S(F),'past')>R)); row('path/line',lambda F:np.median(g(S(F),'path'))); row('bow',lambda F:np.median(g(S(F),'bow')))
        row('corr med',lambda F:np.median(g(S(F),'corr'))); row('minima mean',lambda F:np.mean(g(S(F),'mins')))
    print('--- all'); row('click off med',lambda F:np.median(g(F,'click'))); row('click off p90',lambda F:np.percentile(g(F,'click'),90)); row('click >0.3 %',lambda F:100*np.mean(g(F,'click')>.3)); row('click <0.1 %',lambda F:100*np.mean(g(F,'click')<.1))
    row('dwell<40ms %',lambda F:100*np.mean(g(F,'dwell')<.04)); row('dwell>120ms %',lambda F:100*np.mean(g(F,'dwell')>.12)); row('dwell p90',lambda F:np.percentile(g(F,'dwell'),90)); row('dwell sd',lambda F:np.std(g(F,'dwell')))
    row('T sd resid',lambda F:(lambda A,T:np.std(T-A@np.linalg.lstsq(A,T,rcond=None)[0]))(np.c_[np.ones(len(F)),np.log(g(F,'D')/.86+1)],g(F,'T')))
