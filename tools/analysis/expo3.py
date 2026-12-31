# simulated runs (.cam) as traces for the C++ monitor
import sys,glob,pickle,numpy as np
sys.argv=[sys.argv[0]]+sys.argv[1:]
from deep import simload
dg=lambda w:(np.degrees(np.arctan2(w[0],w[2])),np.degrees(np.arcsin(w[1])))
for tag in sys.argv[1:]:
    for f in sorted(glob.glob(tag+'_*.cam')):
        t,cam,K,T=simload(f[:-4]); out=open('st31/sim_%s.txt'%f[:-4],'w'); out.write('%d\n'%len(K))
        for i,k in enumerate(K): out.write('%d %.4f %.4f %.4f %.4f\n'%(i+1,max(K[0][0]-.3,(K[i-1][0] if i else 0)-9),k[0],*dg(k[1])))
        m=(t>K[0][0]-.4)&(t<K[-1][0]+.2); c=np.degrees(np.unwrap(cam[m],axis=0)); tt=t[m]; x=np.arange(tt[0],tt[-1],1/240)
        for q,u,v in zip(x,np.interp(x,tt,c[:,0]),np.interp(x,tt,c[:,1])): out.write('%.5f %.4f %.4f\n'%(q,u,v))
