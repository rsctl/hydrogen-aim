// Offline stand-in for 1wall 6targets small: runs the flick engine against a virtual game and films it at 60 Hz.
#include "flick_core.hpp"
#include "stats_core.hpp"
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>

static double envd(const char* k, double d) { const char* v = getenv(k); return v ? atof(v) : d; }

struct tg { std::uint64_t id; double yaw, pitch, born; int first = -1, last = -1; bool alive = true; };

int main(int argc, char** argv)
{
    const int runs = argc > 1 ? atoi(argv[1]) : 1;
    const char* out = argc > 2 ? argv[2] : "sim.txt";
    const double fps = envd("FPS", 240), jit = envd("JIT", 0.0), goal = envd("GOAL", 1880), spread = envd("SPREAD", 0), readlag = envd("READ", 0.002);
    const double clat = envd("CLAT", 0.0), capjit = envd("CAPJIT", 0.0) / 1000.0, indef = envd("INDEF", 0.0);
    const double half = envd("HALF", 26.0), rad = envd("RAD", 0.42), drop = envd("DROP", 0.0);
    const double stall = envd("STALL", 0);
    const double latestart = envd("LATESTART", 0.0);
    const double dts = getenv("DTS") ? 1.0 / envd("DTS", 2000) : 0.0005;
    unsigned seed = (unsigned)envd("SEED", 1);
    FILE* f = fopen(out, "w");
    std::mt19937 rng(seed);
    std::uniform_real_distribution<double> U(0, 1);
    std::normal_distribution<double> N(0, 1);
    double sum = 0;
    for (int r = 0; r < runs; r++)
    {
        static flick::flicker_t fl(seed * 1000);
        double ts_ = 0, tl_ = 0; int tn_ = 0, ln_ = 0;
        flick::params_t p;
#ifdef HASLEAD
        if (getenv("LEAD")) fl.lead_ms = (float)envd("LEAD", 9);
#endif
        p.goal = (float)goal; p.spread = (float)spread; p.style = (int)envd("STYLE", 0);
        if (getenv("MISSES")) p.misses = (float)envd("MISSES", 100);
        if (getenv("PAUSES")) p.pauses = (float)envd("PAUSES", 100);
        p.cap = (float)envd("CAP", 0); p.choice_noise = (float)envd("NOISE", 100);
        std::vector<tg> T;
        static std::uint64_t nid = 1;
        const auto spawn = [&](double t) {
            const double a = std::tan(half * M_PI / 180);
            double x = (2 * U(rng) - 1) * a, y = (2 * U(rng) - 1) * a;
            tg g; g.id = nid++; g.yaw = std::atan(x) * 180 / M_PI; g.pitch = std::atan2(y, std::sqrt(1 + x * x)) * 180 / M_PI; g.born = t;
            T.push_back(g);
        };
        double cy = (U(rng) - 0.5) * 10, cp = (U(rng) - 0.5) * 10;
        stats::monitor_t mon; mon.new_run(); stats::limits_t L; L.on = true; L.margin=(float)envd("MARGIN",10); L.errors=(int)envd("ERRORS",5); const auto E = stats::expect((float)goal); std::string why; double whyat = 0, first_kill = 0;
        static double T0 = 0; double t = T0, start = T0 + 0.3; T0 += 70;
        for (int i = 0; i < 6; i++) spawn(start);
        if (getenv("FRESH")) fl.remember({});
        fl.new_run();
        if (getenv("FRESH")) fl.remember({});
        double pend_x = 0, pend_y = 0;
        double next_frame = t, next_video = t;
        int vframe = 0, kills = 0, shots = 0;
        std::vector<std::pair<double, double>> clicks;
        struct seen_t { double at; flick::v2 cam; std::vector<flick::target_t> ts; };
        std::deque<seen_t> reads;
        double fcy = cy, fcp = cp;
        std::vector<std::pair<double,double>> video;
        struct hf { double t, y, p; }; std::deque<hf> hist;
        double cap_next = t + 1.0 / 60 + std::fabs(N(rng)) * capjit;
        const double end = start + 60.0;
        double tick = t;
        while (t < end + 0.5)
        {
            t += dts;
            if (t >= next_frame)
            {
                if (U(rng) >= indef) { cy += pend_x; cp += pend_y; pend_x = pend_y = 0; }
                cp = std::clamp(cp, -89.0, 89.0);
                for (auto it = clicks.begin(); it != clicks.end();)
                {
                    if (it->first <= t && t < end)
                    {
                        shots++;
                        int best = -1; double bd = 1e9;
                        for (int k = 0; k < (int)T.size(); k++)
                        {
                            if (!T[k].alive || T[k].born > t) continue;
                            const double y1 = cy * M_PI / 180, p1 = cp * M_PI / 180, y2 = T[k].yaw * M_PI / 180, p2 = T[k].pitch * M_PI / 180;
                            const double c = std::cos(p1) * std::cos(p2) * std::cos(y1 - y2) + std::sin(p1) * std::sin(p2);
                            const double d = std::acos(std::clamp(c, -1.0, 1.0)) * 180 / M_PI;
                            if (d < bd) { bd = d; best = k; }
                        }
                        if (best >= 0 && bd < rad && U(rng) >= drop) { T[best].alive = false; if(!kills) first_kill = t - start; kills++; spawn(t + 1e-6); }
                        it = clicks.erase(it);
                    }
                    else if (t >= end) it = clicks.erase(it);
                    else ++it;
                }
                fcy = cy; fcp = cp; hist.push_back({ t, cy, cp }); if (hist.size() > 64) hist.pop_front();
                seen_t s; s.at = t + readlag; s.cam = { (float)cy, (float)cp };
                for (auto& g : T) if (g.alive && g.born <= t) s.ts.push_back({ g.id, { (float)g.yaw, (float)g.pitch }, 0.43f, g.born, true });
                reads.push_back(s);
                double dtf = 1.0 / fps * (1 + jit * N(rng));
                next_frame = getenv("DTS") ? std::max(t + 0.3 / fps, next_frame + std::max(0.4 / fps, dtf)) : t + std::max(0.4 / fps, dtf);
            }
            while (!reads.empty() && reads.front().at <= t)
            {
                if (t < end) fl.see(reads.front().cam, reads.front().ts, reads.front().at, getenv("LATE") ? envd("LATE", 0) : 1.0 / fps + readlag);
                if (t < end) { mon.see(reads.front().cam, reads.front().ts, reads.front().at); if (const char* w = mon.check(L, E, kills, shots, reads.front().at)) if (why.empty()) { why = w; whyat = t - start; } }
                reads.pop_front();
            }
            if (t >= next_video)
            {
                double vy = fcy, vp = fcp;
                if (capjit > 0)
                {
                    const double when = t - std::fabs(N(rng)) * capjit;
                    for (auto it = hist.rbegin(); it != hist.rend(); ++it) if (it->t <= when) { vy = it->y; vp = it->p; break; }
                }
                video.push_back({ vy, vp });
                for (auto& g : T) if (g.alive && g.born <= t) { if (g.first < 0) g.first = vframe; g.last = vframe; }
                vframe++;
                next_video += 1.0 / 60;
            }
            if (t >= tick)
            {
                tick += 0.001;
                if (stall > 0 && U(rng) < stall) tick += 0.004 + 0.008 * U(rng);
                if (t >= start + latestart && t < end)
                {
                    p.closing = false;
                    const auto o = fl.tick(p, t);
                    pend_x += o.move.x; pend_y += o.move.y;
                    if (o.click && getenv("SHOWR") && (shots == 15 || shots == 100 || shots == 185)) fprintf(stderr, "REP run %d shots %d real %.0f video %.0f pace %.0f%%\n", r, shots, fl.report().real * 1000, fl.report().video * 1000, 100 / fl.report().tempo);
                    if (o.click) { clicks.push_back({ t + clat, t }); ts_ += fl.report().tempo; tn_++; if (t > start + 45) { tl_ += fl.report().tempo; ln_++; } }
                }
            }
        }
        if (getenv("DBG")) fprintf(stderr, "Z %d lost %d outside %d pauses %d misses %d tempo %.3f late %.3f score %.0f\n", r, fl.report().lost, fl.report().outside, fl.report().pauses, shots-kills, ts_/tn_, tl_/ln_, shots ? 10.0*kills*kills/shots : 0.0);
        { const auto& l = mon.live(); fprintf(stderr, "MON %.1f %d %d %.3f %.0f %.2f %.0f %.0f %.0f %.0f %.0f %.2f %.1f %d | %s | %.0f %s\n", shots ? 10.0*kills*kills/shots : 0.0, kills, shots-kills, first_kill, l.gap, l.best_rate, l.quickest, l.speed, l.stop, l.click, l.exact, l.moves, l.accuracy, l.errors, l.last.c_str(), whyat, why.c_str()); }
        const double score = shots ? 10.0 * kills * kills / shots : 0;
        sum += score;
        fprintf(f, "RUN %d kills %d shots %d score %.2f start %d\n", r, kills, shots, score, 18);
        for (auto& v : video) fprintf(f, "C %.5f %.5f\n", v.first, v.second);
        for (auto& g : T) if (g.first >= 0) fprintf(f, "T %.5f %.5f %d %d\n", g.yaw, g.pitch, g.first, g.last);
        fprintf(f, "END\n");
        printf("run %d kills %d shots %d score %.1f\n", r, kills, shots, score);
    }
    printf("mean %.1f\n", sum / runs);
    fclose(f);
}
