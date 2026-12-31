from deep import *
import glob
def cols(tags):
    A=pickle.load(open('deep.pkl','rb'))[0]; B=pickle.load(open('deep.pkl','rb'))[1]
    S={}
    for tg in tags:
        r=[feats(*simload(p[:-4]))[0] for p in sorted(glob.glob(tg+'_*.cam'))]; S[tg]={k:np.mean([x[k] for x in r]) for k in r[0]}
    return A,B,S
if __name__=='__main__':
    tags=[a for a in sys.argv[1:] if not a.startswith('-')]; A,B,S=cols(tags)
    keys=[k for k in A['1800'] if any(s in k for s in (os.environ.get('F','').split(',')))]
    print('%-22s | %s | %s | %s'%('',' '.join('%7s'%v for v in A),'real 3.0',' '.join('%8s'%t for t in tags)))
    for k in keys:
        a=np.array([A[v][k] for v in A]); lo,hi=a.min(),a.max()
        m=lambda x:'%7.2f%s'%(x,'*' if x<lo-.02*abs(lo) or x>hi+.02*abs(hi) else ' ')
        print('%-22s | %s | %s | %s'%(k,' '.join('%7.2f'%x for x in a),m(np.mean([B[v][k] for v in B])),' '.join(m(S[t][k]) for t in tags)))
