/*
 * The libm QuickJS's wasm build is linked with, for scripts run on V8 (`src/v8Host.ts`): the same musl sources, built
 * by the same emscripten (5.0.1, quickjs-emscripten 0.32.0's) at the same -Oz, which links pow_small.c, log_small.c
 * and log2_small.c in place of musl's table-driven pow, log and log2. Build: ./build.sh
 */
#include <math.h>
#include <emscripten.h>
#define F1(n) EMSCRIPTEN_KEEPALIVE double m_##n(double x) { return n(x); }
#define F2(n) EMSCRIPTEN_KEEPALIVE double m_##n(double x, double y) { return n(x, y); }
F1(sin) F1(cos) F1(tan) F1(asin) F1(acos) F1(atan) F1(exp) F1(log) F1(sinh) F1(cosh) F1(tanh)
F1(asinh) F1(acosh) F1(atanh) F1(expm1) F1(log1p) F1(log2) F1(log10) F1(cbrt)
F2(atan2) F2(pow) F2(hypot)
