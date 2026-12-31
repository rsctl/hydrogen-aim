# writes flick_library.hpp from the records of genall
from genall import *
S=pickle.load(open('genall.pkl','rb')); order=['1800','1900','1902','1880','1821']
fmt=lambda a:', '.join('%.3ff'%z for z in a.ravel())
out=[]; out.append('''#pragma once
// Flicks of five runs of 1wall 6targets small: 1800.85, 1900.81, 1902.40, 1880.46 and 1821.30 points (184 of 188, 194 of 198, 197 of 204, 191 of 194 and 187 of 192 shots).
// Each one goes from the kill before it to its own kill, with the kills timed by the counter of the game, the sound of the hits or the new target that shows, and the camera
// recovered from the video and freed from the noise of recovering it (0.02 degrees): that noise, played again and measured again, made the hand shake.
// Each path is the crosshair minus the target in degrees, x to the right and y up, in n points at the same distance in time. time: seconds from kill to kill.
// next, turn: distance of the flick that came after it and how much its direction turned (radians, left is positive). before, bend: the same for the one before. 0: not known.
// The 1800 run flicks past the target and comes back; the two of 1900 stop short of it and glide in, shooting on the way; the 1880 one is fast to the target and stops on it.
// The 1821 run is the calmest: slower than the others, he stops short, puts it right without hurry and shoots. Its video has 30 frames per second, joined to 60.
namespace flick
{
    struct rec_t { float D, dir, time; int n; float next, turn, before, bend; const float* q; };
''')
ent=[]; split=[]; k=0
for lab in order:
    split.append(k)
    for r in S[lab]:
        out.append('    inline constexpr float q%d[] = { %s };\n'%(k,fmt(r['q']))); ent.append('        { %.3ff, %.4ff, %.4ff, %d, %.2ff, %.3ff, %.2ff, %.3ff, q%d },\n'%(r['D'],r['dir'],r['T'],len(r['q']),r['next'],r['turn'],r['before'],r['bend'],k)); k+=1
out.append('    inline constexpr rec_t library[] = {\n'); out+=ent
out.append('    };\n    // Where each run begins: 1800, the two of 1900, 1880 and 1821.\n    inline constexpr int library_size = %d, library_1900 = %d, library_1880 = %d, library_1821 = %d;\n\n'%(k,split[1],split[3],split[4]))
# first flick of each run: from the first move of the hand to the kill
out.append('    // The first flick of a run, from the moment the hand moves to the kill. One of each run.\n'); st=[]
for j,lab in enumerate(order):
    src=[s for s in SRC if s[0]==lab][0]; R,_,(t,cam,K,tk)=records(*src); t1,w=tk[0],K[0]['w']; x=np.arange(t1,t1-.75,-1/60)[::-1]; a=np.searchsorted(t,x[0])-3; b=np.searchsorted(t,t1)+3; P=Ak(t[a:b],cam[a:b],method='makima')
    Q=np.array([-offset(P(y),w) for y in x]); v=np.r_[0,np.hypot(*np.diff(Q,axis=0).T)*60]; pk=int(np.argmax(v)); m=pk
    while m>0 and v[m]>5: m-=1
    if v[max(0,m-1)]>25: print(lab,'start not clean')
    q=Q[m:]; T_=(len(q)-1)/60; D=np.hypot(*q[0]); print(lab,'first flick D %.1f time %.3f n %d, peak %.0f, off at kill %.2f, first kill %.2f s of video'%(D,T_,len(q),v.max(),np.hypot(*q[-1]),t1), v[m:].round().astype(int).tolist())
    out.append('    inline constexpr float s%d[] = { %s };\n'%(j,fmt(q))); st.append('        { %.3ff, %.4ff, %.4ff, %d, 0.f, 0.f, 0.f, 0.f, s%d },\n'%(D,np.arctan2(q[0,1],q[0,0]),T_,len(q),j))
out.append('    inline constexpr rec_t starts[] = {\n'); out+=st; out.append('    };\n    inline constexpr int starts_size = %d, starts_1900 = 1, starts_1880 = 3, starts_1821 = 4;\n}\n'%len(order))
import sys
open(sys.argv[1],'w').write(''.join(out)); print('written',k,'flicks')
for lab in ('1900+1902',): c,own=law(S['1900']+S['1902']); print(lab,'law',c.round(4),'own',np.percentile(own,[1,10,50,90,99]).round(2))
