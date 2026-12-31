import os; HERE = os.path.dirname(os.path.abspath(__file__))
import numpy as np, sys
def onsets(path, sr=16000, th=1.0, floor=0.02):
    a=np.fromfile(path,np.int16).astype(float)/32768; hop=16
    e=np.sqrt(np.convolve(a**2,np.ones(32)/32,'same'))[::hop]; t=np.arange(len(e))*hop/sr
    de=np.r_[0,np.diff(np.log(e+1e-4))]
    w=10
    pk=[i for i in range(w,len(e)-w) if de[i]>th and de[i]==de[i-w:i+w].max() and e[i+6]>floor]
    return t[pk], e, t
if __name__=='__main__':
    sys.path.insert(0,HERE)
    from ev2 import events2
    tt,e,t=onsets(HERE + '/H.pcm')
    cam,T,K=events2('H'); kb=np.array([k['e']/60 for k in K if k['e'] is not None])
    # offset: audio onset vs birth
    best=None
    for off in np.arange(-0.2,0.2,0.002):
        d=np.array([np.min(np.abs(kb-(x+off))) for x in tt]); s=(d<0.02).sum()
        if best is None or s>best[0]: best=(s,off)
    print('onsets',len(tt),'births',len(kb),'best offset %.3f matched %d'%(best[1],best[0]))
    off=best[1]; d=np.array([kb[np.argmin(np.abs(kb-(x+off)))]-(x+off) for x in tt])
    print('residual ms hist', np.histogram(d*1000,[-200,-50,-20,-10,0,10,20,50,200])[0])
    un=[round(x,2) for x,y in zip(tt,d) if abs(y)>0.03]; print('onsets without birth', len(un), un)
