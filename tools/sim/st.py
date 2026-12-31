import sys,numpy as np
r=[l.split() for l in sys.stdin if l.startswith('run')]
k=np.array([int(x[3]) for x in r]); s=np.array([int(x[5]) for x in r]); sc=np.array([float(x[7]) for x in r])
print('%s score %.1f sd %.1f p10/50/90 %s min/max %.0f %.0f kills %.1f misses %.2f (%d..%d) in 1869-1891: %d%%  <1880 %d%%'%(sys.argv[1],sc.mean(),sc.std(),np.percentile(sc,[10,50,90]).round(0),sc.min(),sc.max(),k.mean(),(s-k).mean(),(s-k).min(),(s-k).max(),100*((sc>1869)&(sc<1891)).mean(),100*(sc<1880).mean()))
