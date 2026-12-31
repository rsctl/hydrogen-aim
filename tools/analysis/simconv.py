import os; HERE = os.path.dirname(os.path.abspath(__file__))
import sys, numpy as np, pickle
sys.path.insert(0,HERE)
from ev import fwd
def conv(path, tag):
    names=[]; cam=[]; T=[]; head=None
    for l in open(path):
        x=l.split()
        if x[0]=='RUN': head=x; cam=[]; T=[]
        elif x[0]=='C': cam.append((float(x[1]),float(x[2])))
        elif x[0]=='T':
            y,p=np.radians(float(x[1])),np.radians(float(x[2]))
            T.append({'w':fwd(np.array([y,p])),'first':int(x[3]),'last':int(x[4]),'seen':int(x[4])-int(x[3])+1})
        elif x[0]=='END':
            c=np.radians(np.array(cam)); nm='%s_%s'%(tag,head[1])
            pickle.dump({'cam':c,'ok':np.ones(len(c),bool),'T':T,'score':float(head[7]),'start':int(head[9])},open(HERE + '/%s.cam'%nm,'wb')); names.append((nm,float(head[7])))
    return names
if __name__=='__main__':
    print(conv(sys.argv[1],sys.argv[2]))
