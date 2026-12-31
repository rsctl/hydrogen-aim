# the players again, on the cleaned tracks that the library uses, with the usual noise put back
from genall import *
def one(lab,cn,kn,fps,shift,cut,begin,holes):
    t,cam,T=track(cn,fps,cut); nz=np.radians(.022); g=np.random.default_rng(5); cam=cam+np.c_[g.normal(0,nz,len(cam))/np.maximum(.3,np.cos(cam[:,1])),g.normal(0,nz,len(cam))]
    K=[k for k in pickle.load(open(kn+'.kills','rb')) if k['tk']>begin]
    return feats(t,cam,[(k['tk']+shift,k['w'],k['first']/fps) for k in K],[(q['w'],q['first']/fps,q['last']/fps,q['seen']) for q in T])[0]
if __name__=='__main__':
    C={s[0]:one(*s) for s in SRC}; pickle.dump(C,open('deeps.pkl','wb')); A=pickle.load(open('deep.pkl','rb'))[0]
    for k in A['1800']: print('%-22s | %s | %s'%(k,' '.join('%7.2f'%A[v][k] for v in A),' '.join('%7.2f'%C[v][k] for v in A)))
