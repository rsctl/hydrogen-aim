#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>

#define W 1920
#define H 1080

static unsigned char img[W * H];
static unsigned char seen[W * H];
static int stk[W * H];

int main(int argc, char **argv)
{
    int thr = 90;
    int hx = 0, hy = 0, hw = 0, hh = 0;
    FILE *hud = NULL;
    int nm = 0, mr[16][4];
    for (int i = 1; i < argc; i++) {
        if (!strcmp(argv[i], "-t")) thr = atoi(argv[++i]);
        else if (!strcmp(argv[i], "-hud")) { hx = atoi(argv[++i]); hy = atoi(argv[++i]); hw = atoi(argv[++i]); hh = atoi(argv[++i]); hud = fopen(argv[++i], "wb"); }
        else if (!strcmp(argv[i], "-m")) { for (int k = 0; k < 4; k++) mr[nm][k] = atoi(argv[++i]); nm++; }
    }
    long f = 0;
    while (fread(img, 1, W * H, stdin) == W * H) {
        if (hud) for (int y = 0; y < hh; y++) fwrite(img + (hy + y) * W + hx, 1, hw, hud);
        for (int k = 0; k < nm; k++)
            for (int y = mr[k][1]; y < mr[k][1] + mr[k][3] && y < H; y++)
                memset(img + y * W + mr[k][0], 255, mr[k][2]);
        memset(seen, 0, sizeof seen);
        printf("%ld", f);
        for (int p = 0; p < W * H; p++) {
            if (img[p] >= thr || seen[p]) continue;
            int sp = 0; stk[sp++] = p; seen[p] = 1;
            double sw = 0, sx = 0, sy = 0; int n = 0, x0 = W, x1 = 0, y0 = H, y1 = 0; int minv = 255;
            while (sp) {
                int q = stk[--sp]; int x = q % W, y = q / W;
                double w = thr - img[q]; if (w < 1) w = 1;
                sw += w; sx += w * x; sy += w * y; n++;
                if (img[q] < minv) minv = img[q];
                if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
                if (n > 6000) continue;
                int nb[4] = { q - 1, q + 1, q - W, q + W };
                for (int k = 0; k < 4; k++) {
                    int r = nb[k];
                    if (r < 0 || r >= W * H) continue;
                    if ((k == 0 && x == 0) || (k == 1 && x == W - 1)) continue;
                    if (!seen[r] && img[r] < thr) { seen[r] = 1; stk[sp++] = r; }
                }
            }
            int bw = x1 - x0 + 1, bh = y1 - y0 + 1;
            if (n < 4 || n > 2500) continue;
            double ar = bw > bh ? (double)bw / bh : (double)bh / bw;
            double fill = (double)n / (bw * bh);
            if (ar > 2.6 || fill < 0.45) continue;
            if (minv > thr - 25) continue;
            printf(" %.2f %.2f %d", sx / sw, sy / sw, n);
        }
        printf("\n");
        f++;
    }
    if (hud) fclose(hud);
    return 0;
}
