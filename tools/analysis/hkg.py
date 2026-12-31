import os; HERE = os.path.dirname(os.path.abspath(__file__))
import sys, pickle, numpy as np
sys.path.insert(0,HERE)
from ev import fwd, ang
from au import onsets
def build(n,off,spans):
    d=pickle.load(open(n+'.cam','rb')); T=d['T']; f=fwd(d['cam']); tt,_,_=onsets(n+'.pcm',th=.7); K=[]; used=set()
    byl=sorted(range(len(T)),key=lambda i:T[i]['last'])
    for a,b in spans:
        for x in tt[(tt>a)&(tt<b)]+off:
            e0=int(np.ceil(x*60)); c=[]
            for i in byl:
                t=T[i]
                if t['last']<e0-20 or i in used or t['seen']<3 or t['first']>e0-2: continue
                if t['last']>e0+2: continue
                c.append((ang(f[max(0,e0-2):e0+1],t['w']).min(),i))
            if not c: print(n,'none at %.2f'%x); continue
            dd,i=min(c)
            if dd>0.9: print(n,'far %.2f at %.2f'%(dd,x)); 
            used.add(i); K.append(dict(e=e0,tk=x,w=T[i]['w'],first=T[i]['first'],id=i,last_off=dd))
    print(n,len(K),np.percentile([k['last_off'] for k in K],[50,90,98]).round(2)); pickle.dump(K,open(n+'.kills','wb'))

build('N',-.134,((7,69.5),(70,134),(139,202)))
