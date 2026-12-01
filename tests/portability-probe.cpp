// Development-only child process for automatic install-folder selection tests.
// No Steam API, hooks, injection, rendering or persistent state.
#include <windows.h>
#include <cstdio>

int main() {
    std::printf("ready\n");
    std::fflush(stdout);
    Sleep(30000);
    return 0;
}
