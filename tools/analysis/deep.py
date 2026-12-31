import os; HERE = os.path.dirname(os.path.abspath(__file__))
# many details of a run, the same way for every video: what stands out against five people
import sys, os, pickle, numpy as np, warnings; warnings.filterwarnings('ignore')
os.chdir(HERE); sys.path.insert(0,HERE)
from ev import fwd, ang, offset
from m30 import repair
from scipy.interpolate import Akima1DInterpolator as Ak
R=0.43; H=1/120
VODS={'1800':('V2','V2',None),'1821':('J','J',None),'1880':('H','H',None),'1900':('P2','P2',None),'1902':('Q2','Q2',None)}
HYD={'R1 1871':('R','R',(14,75)),'R2 1880':('R','R',(78,139)),'R3 1860':('R','R',(141,201.5)),'R5 1850':('R','R',(214.2,275.5))}
OLD={'M2 1880':('M','M',(68,131)),'N1 1881':('N','N',(7,69)),'N2 1880':('N','N',(70,134)),'N3 1880':('N','N',(139,202))}
def load(cn,kn,span):
    d=pickle.load(open(cn+'.cam','rb')); cam=d['cam']; fps=30000/1001 if cn=='J' else 60.
    if cn=='J': cam,_=repair(cam)
    K=pickle.load(open(kn+'.kills','rb')); a,b=span or (0,1e9)
    k=[(q.get('tk',(q['e']-.5)/fps),q['w'],q['first']/fps) for q in K]; k=[q for q in k if a<=q[0]<=b]
    if cn=='J': k=[(x-.008,w,f) for x,w,f in k]
    T=[(t['w'],t['first']/fps,t['last']/fps,t['seen']) for t in d['T']]
    return np.arange(len(cam))/fps,cam,k,T
def simload(tag):
    d=pickle.load(open(tag+'.cam','rb')); cam,T=d['cam'],d['T']; K=[]
    for q in T:
        if q['last']<len(cam)-2: K.append((q['last']+.5,q['w'],q['first']))
    K.sort(key=lambda k:k[0]); K=[(k/60,w,b/60) for k,w,b in K if k<60*60.4]
    # the same tracking noise as in the videos
    nz=np.radians(float(os.environ.get('NZ','0.022'))); g=np.random.default_rng(len(cam)+int(1e3*abs(cam[100,0])))
    cam=cam+np.c_[g.normal(0,nz,len(cam))/np.maximum(.3,np.cos(cam[:,1])),g.normal(0,nz,len(cam))]
    return np.arange(len(cam))/60.,cam,K,[(t['w'],t['first']/60,t['last']/60,99) for t in T]
def flicks(t,cam,K):
    F=[]
    for i in range(len(K)-1):
        t0,w0,_=K[i]; t1,w1,b1=K[i+1]; T=t1-t0
        if T>0.9 or T<0.09 or b1>t0+0.05: continue
        a=np.searchsorted(t,t0)-6; b=np.searchsorted(t,t1)+7
        if a<0 or b>len(t): continue
        c=np.unwrap(cam[a:b],axis=0)
        if np.abs(np.diff(c,axis=0)).max()>0.55: continue
        P=Ak(t[a:b],c,method='makima')
        x=np.arange(t0-0.06,t1+0.0601,H); o=np.array([-offset(P(y),w1) for y in x]); z=int(round(0.06/H)); e=len(x)-1-z
        if np.abs(np.diff(o,axis=0)).max()>18: continue
        D=np.hypot(*o[z]); 
        if D<1.2: continue
        u=-o[z]/D; n=np.array([-u[1],u[0]]); al=o@u; la=o@n; d=np.hypot(*o.T)
        # speed over two video frames, so that all videos are smoothed alike
        w=2; v=np.r_[np.zeros(w),np.hypot(*(o[2*w:]-o[:-2*w]).T)/(2*w*H),np.zeros(w)]
        s=slice(z,e+1); pk=z+int(np.argmax(v[z:e+1])); vp=v[pk]
        on=pk
        while on>1 and v[on]>0.12*vp: on-=1
        h0=pk
        while h0>1 and v[h0]>.5*vp: h0-=1
        h1=pk
        while h1<e and v[h1]>.5*vp: h1+=1
        st=pk
        while st+1<=e and not (v[st]<max(.22*vp,14) and v[st+1]>=v[st]) and v[st]>9: st+=1
        # what comes after the first stop
        vv=v[st:e+1]; co=vv.max() if len(vv)>2 else 0; tco=(st+int(np.argmax(vv))-st)*H if len(vv)>2 else 0
        j=e
        while j>0 and d[j]<R: j-=1
        q=e; 
        while q>pk and v[q]<30 and d[q]<1.2: q-=1
        acc=np.gradient(v,H); jr=np.gradient(acc,H)
        F.append(dict(i=i,t=t0-K[0][0],D=D,T=T,dir=np.arctan2(u[1],u[0]),peak=vp,on=(on-z)*H,tpk=(pk-z)*H,wid=(h1-h0)*H,asym=(h1-pk)/max(1,h1-h0),tst=(st-z)*H,after=(e-st)*H,al=al[st],la=la[st],stop=d[st],
            amax=acc[z:pk+1].max() if pk>z else 0,dmax=-acc[pk:st+2].min(),jerk=np.sqrt((jr[on:e+1]**2).mean())*T**2/max(1,vp),
            cpk=co,ctm=tco,cor=np.hypot(*(o[e]-o[st])),ins=(e-j)*H,arr=(e-z-(np.nonzero(d[z:e+1]<R)[0][0] if (d[z:e+1]<R).any() else e-z))*H,settle=(e-q)*H,vc=v[e],click=d[e],cal=al[e],cla=la[e],cx=o[e][0],cy=o[e][1],
            past=max(0,al[z:e+1].max()),path=np.hypot(*np.diff(o[z:e+1],axis=0).T).sum()/max(1e-6,np.hypot(*(o[e]-o[z]))),bow=la[z+int((e-z)*.0):st+1][np.argmax(np.abs(la[z:st+1]))]/D if st>z else 0,
            sub=int(((v[z+1:e]>v[z:e-1])&(v[z+1:e]>=v[z+2:e+1])&(v[z+1:e]>12)).sum()),
            hf=np.abs(np.diff(o[z:e+1],n=3,axis=0)).mean()/H**0, w1=w1))
    return F
def feats(t,cam,K,T):
    F=flicks(t,cam,K); g=lambda k,S=F:np.array([x[k] for x in S]); o={}
    tk=np.array([k[0] for k in K]); gp=np.diff(tk); x=tk-tk[0]
    o['kills']=len(K)
    w=lambda s:[((x>=a)&(x<a+s)).sum()/s for a in np.arange(0,x[-1]-s,.05)]
    ok=gp<.6
    D=g('D'); TT=g('T')
    A=np.c_[np.ones(len(D)),np.log(D/.86+1)]; c=np.linalg.lstsq(A,TT,rcond=None)[0]; res=TT-A@c
    o['T base ms']=c[0]*1000; o['T slope ms']=c[1]*1000; o['T noise ms']=res.std()*1000
    o['gap sd ms']=gp[ok].std()*1000; o['gap p2 ms']=np.percentile(gp,2)*1000; o['max in 1 s']=np.max(w(1)); o['max 5 s /s']=max(w(5)); o['min 5 s /s']=min(w(5))
    o['corr next gap']=np.corrcoef(gp[:-1][ok[:-1]&ok[1:]],gp[1:][ok[:-1]&ok[1:]])[0,1]
    r=np.histogram(x,np.arange(0,61,10))[0]/10; o['10 s blocks sd']=r[:6].std(); o['first 10 s /s']=r[0]; o['last 10 s /s']=((x>x[-1]-10)).sum()/10
    # sizes of flicks and choice
    o['D mean']=D.mean(); o['D median']=np.median(D)
    nr=[];tr=[]
    for i in range(len(K)-1):
        t0,w0,_=K[i]; al=[ang(w0,q[0]) for q in T if q[1]<t0-.15 and q[2]>t0+.03 and q[3]>=4 and ang(w0,q[0])>.8]
        if len(al)>=3: a=ang(w0,K[i+1][1]); nr.append(sum(z<a-.3 for z in al))
    nr=np.array(nr); o['nearest %']=100*np.mean(nr==0); o['3rd or more %']=100*np.mean(nr>=2)
    dr=g('dir'); o['sideways %']=100*np.mean(np.abs(np.cos(dr))>.7)
    turn=np.abs((np.diff(dr)+np.pi)%(2*np.pi)-np.pi); o['turn mean deg']=np.degrees(turn.mean())
    for lo,hi,nm in ((1,8,'near'),(8,18,'mid'),(18,60,'far')):
        S=[q for q in F if lo<=q['D']<hi]; G=lambda k:g(k,S)
        for k,lab,m in (('peak','peak',1),('on','leave ms',1000),('tpk','to peak ms',1000),('wid','width ms',1000),('asym','slow side %',100),('tst','first stop ms',1000),('after','stop to kill ms',1000),('ins','inside ms',1000),('settle','settled ms',1000),('vc','speed at click',1),('stop','first miss deg',1),('al','short(-)/past',1),('cor','fix size',1),('cpk','fix speed',1),('path','path ratio',1)):
            o[nm+' '+lab]=np.median(G(k))*m
        o[nm+' acc']=np.median(G('amax')); o[nm+' brake']=np.median(G('dmax'))
        o[nm+' al sd']=np.std(np.clip(G('al'),-3,3)); o[nm+' la sd']=np.std(np.clip(G('la'),-2,2)); o[nm+' exact %']=100*np.mean(G('stop')<R); o[nm+' past %']=100*np.mean(G('past')>R); o[nm+' submoves']=G('sub').mean(); o[nm+' jerk']=np.median(G('jerk'))
        o[nm+' peak spread %']=100*np.std(np.log(G('peak')/D_law(G('D'),F)))
    ck=np.clip(g('click'),0,.7); o['click off med']=np.median(ck); o['click off p90']=np.percentile(ck,90); o['click centre %']=100*np.mean(ck<.12); o['click edge %']=100*np.mean(ck>.36)
    o['click along']=np.median(g('cal')); o['click along sd']=np.std(np.clip(g('cal'),-.7,.7)); o['click side sd']=np.std(np.clip(g('cla'),-.7,.7)); o['click x']=np.median(g('cx')); o['click y']=np.median(g('cy'))
    m=np.abs(np.cos(dr))>.7; ex=lambda q:np.median(g('peak')[q]/D_law(D[q],F))
    o['up/down vs side speed']=ex(~m)/ex(m); o['up vs down speed']=ex((~m)&(np.sin(dr)>0))/ex((~m)&(np.sin(dr)<0)); o['right vs left speed']=ex(m&(np.cos(dr)>0))/ex(m&(np.cos(dr)<0))
    b=g('bow')*np.sign(np.cos(dr)); o['bow up']=np.median(b[m]); o['bow size']=np.median(np.abs(g('bow')))
    o['bad stop costs']=np.corrcoef(np.clip(g('stop'),0,3),res)[0,1]; o['fast hits worse']=np.corrcoef(np.log(g('peak')/D_law(D,F)),np.clip(g('stop'),0,3))[0,1]
    o['late next late']=np.corrcoef(res[:-1],res[1:])[0,1]
    o['shake']=np.median(g('hf'))*100
    return o,F
def D_law(D,F):
    d=np.array([q['D'] for q in F]); p=np.array([q['peak'] for q in F]); m=d>2; c=np.polyfit(np.log(d[m]),np.log(p[m]),1); return np.exp(np.polyval(c,np.log(D)))
if __name__=='__main__':
    HYD={k:v for k,v in HYD.items() if os.path.exists(v[0]+'.cam')} or {k:VODS[k] for k in ('1880',)}; OLD={k:v for k,v in OLD.items() if os.path.exists(v[0]+'.cam')}  # recordings of Hydrogen are not in the repository: without them the 1880 player is shown again
    A={k:feats(*load(*v))[0] for k,v in VODS.items()}; B={k:feats(*load(*v))[0] for k,v in HYD.items()}; C={k:feats(*load(*v))[0] for k,v in OLD.items()}
    pickle.dump((A,B,C),open('deep.pkl','wb'))
    rows=[]
    for k in A['1800']:
        a=np.array([A[v][k] for v in A]); b=np.array([B[v][k] for v in B]); s=a.std(ddof=1)+1e-9
        out=((b>a.max())|(b<a.min())).mean()
        rows.append((abs(b.mean()-a.mean())/s,k,a,b,out))
    print('%-22s | %s | %s | z   out of range'%('',' '.join('%7s'%v for v in A),' '.join('%7s'%v[3:] for v in B)))
    order=sorted(rows,key=lambda r:-r[0]) if '-s' in sys.argv else rows
    for z,k,a,b,out in order: print('%-22s | %s | %s | %4.1f  %3.0f%%'%(k,' '.join('%7.2f'%x for x in a),' '.join('%7.2f'%x for x in b),(b.mean()-a.mean())/(a.std(ddof=1)+1e-9),100*out))
