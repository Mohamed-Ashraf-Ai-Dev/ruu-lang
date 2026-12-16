#ifndef SHIM_MATH_H
#define SHIM_MATH_H
// frexp is what stb_image_write's HDR writer uses to find a float's exponent. The encoder never calls
// that writer (STBI_WRITE_NO_STDIO and a buffer-only API), but the header compiles whole, so the symbol
// has to be declared for the freestanding unit to parse at all.
double frexp(double, int*);
double ldexp(double, int);
double pow(double, double);
float ldexpf(float, int);
float powf(float, float);
#endif
