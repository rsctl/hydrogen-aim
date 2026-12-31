from deep import *
from scipy.signal import butter, filtfilt
from scipy.ndimage import gaussian_filter1d
def smooth(cam,kind,p,fps=60.):
    c=np.unwrap(cam,axis=0); out=c.copy(); j=np.nonzero(np.abs(np.diff(c,axis=0)).max(1)>.55)[0]+1; e=[0,*j,len(c)]
    for a,b in zip(e,e[1:]):
        if b-a<20: continue
        if kind=='g': out[a:b]=gaussian_filter1d(c[a:b],p,axis=0,mode='nearest')
        else:
            B,A=butter(2,p/(fps/2)); out[a:b]=filtfilt(B,A,c[a:b],axis=0,padlen=12)
    return out
if __name__=='__main__':
    import itertools
    keys=['near peak','mid peak','far peak','mid width ms','mid brake','far brake','near submoves','mid submoves','far submoves','near jerk','mid jerk','far jerk','shake','near speed at click','mid speed at click','mid first miss deg','mid stop to kill ms','click off med']
    for n in ('1800','1880','1900','1902'):
        t,cam,K,T=load(*VODS[n]); print(n)
        rows={}
        for lab,kind,p in (('raw','g',1e-6),('g.45','g',.45),('g.6','g',.6),('b16','b',16),('b13','b',13),('b10','b',10)):
            o,_=feats(t,smooth(cam,kind,p),K,T); rows[lab]=o
        for k in keys: print('  %-20s'%k,' '.join('%9.2f'%rows[l][k] for l in rows))
    print(' '*22,' '.join('%9s'%l for l in rows))
