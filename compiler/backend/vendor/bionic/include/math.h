#ifndef SHIM_MATH_H
#define SHIM_MATH_H
double fabs(double);
double floor(double);
double ceil(double);
double sqrt(double);
double pow(double, double);
double exp(double);
double log(double);
double log2(double);
double log10(double);
double sin(double);
double cos(double);
double tan(double);
double asin(double);
double acos(double);
double atan(double);
double atan2(double, double);
double sinh(double);
double cosh(double);
double tanh(double);
double fmod(double, double);
double trunc(double);
double round(double);
double ldexp(double, int);
double frexp(double, int*);
int isnan(double);
int isinf(double);
int isfinite(double);
#define HUGE_VAL (__builtin_huge_val())
#define NAN (__builtin_nanf(""))
#define INFINITY (__builtin_inff())
#endif
