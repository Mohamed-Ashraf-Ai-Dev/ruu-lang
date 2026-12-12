/* The smallest program that proves the archive is real: it prints the video drivers compiled into
 * libSDL3-host.a, then initialises one and prints which one it got.
 *
 *   zig cc -target x86_64-linux-gnu -O2 -Iinclude example/drivers.c libSDL3-host.a \
 *     -o /tmp/drivers -lm -lpthread -ldl
 *   /tmp/drivers                       # no DISPLAY here: "No available video device", by design
 *   SDL_VIDEODRIVER=offscreen /tmp/drivers
 *
 * The second form is the run proof: four drivers compiled in, SDL_Init succeeds, and
 * SDL_GetCurrentVideoDriver() answers "offscreen". The link line carries no -lX11 on purpose: X11
 * arrives through SDL_x11dyn.c's dlopen, so a static archive that needed libX11 at link time would
 * fail here rather than quietly linking it.
 */
#include <stdio.h>
#include <SDL3/SDL.h>

int main(void)
{
    int n = SDL_GetNumVideoDrivers();
    printf("video drivers compiled in: %d\n", n);
    for (int i = 0; i < n; i++) {
        printf("  %s\n", SDL_GetVideoDriver(i));
    }
    if (!SDL_Init(SDL_INIT_VIDEO)) {
        printf("SDL_Init failed: %s\n", SDL_GetError());
        return 1;
    }
    printf("current video driver: %s\n", SDL_GetCurrentVideoDriver());
    int v = SDL_GetVersion();
    printf("version: %d.%d.%d\n", SDL_VERSIONNUM_MAJOR(v), SDL_VERSIONNUM_MINOR(v), SDL_VERSIONNUM_MICRO(v));
    SDL_Quit();
    return 0;
}
