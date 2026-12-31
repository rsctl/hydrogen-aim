#include "stats_core.hpp"
#include <cstdlib>
#include <map>
int main(int c,char**v){ printf("%-22s %5s %6s %6s %6s | %6s %6s %6s %6s %6s | near/mid/far peak  stop  click  miss | gaps under 150 160 170 180 190\n","","kills","gap","best5","quick","speed%","stop","click","exact","moves");
 for(int a=1;a<c;a++){ FILE*f=fopen(v[a],"r"); if(!f) continue; int n; fscanf(f,"%d",&n); struct K{int id;double b,e;float x,y;}; std::vector<K> k(n); for(auto&q:k) fscanf(f,"%d %lf %lf %f %f",&q.id,&q.b,&q.e,&q.x,&q.y);
 stats::monitor_t m; m.new_run(); double t; float x,y; int kills=0; 
 while(fscanf(f,"%lf %f %f",&t,&x,&y)==3){ std::vector<flick::target_t> T; kills=0; for(auto&q:k){ if(q.e<=t)kills++; else if(q.b<=t) T.push_back({(std::uint64_t)q.id,{q.x,q.y}});} m.see({x,y},T,t); }
 auto&l=m.live(); printf("%-22s %5d %6.0f %6.2f %6.0f | %6.0f %6.0f %6.0f %6.0f %6.2f |",strrchr(v[a],'/')?strrchr(v[a],'/')+1:v[a],kills,l.gap,l.best_rate,l.quickest,l.speed,l.stop,l.click,l.exact,l.moves);
 auto med=[](std::vector<float> q){ if(q.empty()) return 0.f; std::nth_element(q.begin(),q.begin()+q.size()/2,q.end()); return q[q.size()/2]; };
 std::string s[4]; for(auto [lo,hi]:{std::pair<float,float>{1,8},{8,18},{18,60}}){ std::vector<float> p,st,ck,ms; for(auto&q:m.flicks()) if(q.D>=lo&&q.D<hi){p.push_back(q.peak);st.push_back(q.stop);ck.push_back(q.click);ms.push_back(q.miss);} char b[32]; sprintf(b,"%4.0f ",med(p)); s[0]+=b; sprintf(b,"%4.0f ",med(st)); s[1]+=b; sprintf(b,"%4.0f ",med(ck)); s[2]+=b; sprintf(b,"%4.2f ",med(ms)); s[3]+=b; }
 printf(" %s| %s| %s| %s|",s[0].c_str(),s[1].c_str(),s[2].c_str(),s[3].c_str()); for(int g:{150,160,170,180,190}){ int z=0; for(size_t i=1;i<k.size();i++) z+=(k[i].e-k[i-1].e)*1000<g; printf(" %d",z);} puts(""); fclose(f);} }
