# exact kill frames from the counter on screen: every time the number changes
import numpy as np, sys
def kills(path,h,w,a0,b0,th=None,want=None,mind=6):
    a=np.fromfile(path,np.uint8).reshape(-1,h,w).astype(float)
    n=len(a); D=np.zeros(n)
    for i in range(3,n-3): D[i]=np.abs(a[i:i+3].mean(0)-a[i-3:i].mean(0)).mean()
    pk=[i for i in range(max(4,a0),min(n-4,b0)) if D[i]==D[i-3:i+4].max() and D[i]>0.5]
    pk.sort(key=lambda i:-D[i]); keep=[]
    for i in pk:
        if all(abs(i-j)>=mind for j in keep): keep.append(i)
    s=[D[i] for i in keep]
    if want: print('value at place',want,':',np.round(s[want-3:want+6],2)); keep=keep[:want]
    return np.array(sorted(keep)),D
if __name__=='__main__':
    k,D=kills('k/Qk.raw',20,34,140,3760,want=197); print(len(k),k[:6],k[-6:],np.sort(np.diff(k))[:8]); np.save('k/Q_hud.npy',k)
