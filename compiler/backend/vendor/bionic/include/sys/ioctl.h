#ifndef SHIM_SYS_IOCTL_H
#define SHIM_SYS_IOCTL_H
int ioctl(int, int, ...);
struct winsize { unsigned short ws_row; unsigned short ws_col; unsigned short ws_xpixel; unsigned short ws_ypixel; };
#define TIOCGWINSZ 0x5413
#endif
