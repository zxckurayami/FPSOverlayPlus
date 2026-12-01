// Developer-only transport for Millennium's documented-in-source local MEP socket.
// Not included in or launched by the plugin.
#include <winsock2.h>
#include <afunix.h>
#include <windows.h>
#include <io.h>
#include <fcntl.h>
#include <vector>
#include <iostream>
#include <iterator>
#include <cstdint>
#include <string>
bool transfer(SOCKET socket, char* data, int length, bool sending) {
    int done = 0;
    while (done < length) { int n = sending ? send(socket, data + done, length - done, 0) : recv(socket, data + done, length - done, 0); if (n <= 0) return false; done += n; }
    return true;
}
int main(int argc, char** argv) {
    if (argc != 2 || strlen(argv[1]) >= sizeof(sockaddr_un::sun_path)) return 2;
    _setmode(_fileno(stdin), _O_BINARY); _setmode(_fileno(stdout), _O_BINARY);
    WSADATA data; if (WSAStartup(MAKEWORD(2, 2), &data)) return 3;
    SOCKET socket = ::socket(AF_UNIX, SOCK_STREAM, 0);
    DWORD timeout = 10000;
    setsockopt(socket, SOL_SOCKET, SO_RCVTIMEO, reinterpret_cast<char*>(&timeout), sizeof(timeout));
    sockaddr_un address{}; address.sun_family = AF_UNIX; strcpy_s(address.sun_path, argv[1]);
    if (connect(socket, reinterpret_cast<sockaddr*>(&address), sizeof(address))) { std::cerr << "MEP connect: " << WSAGetLastError(); closesocket(socket); WSACleanup(); return 4; }
    std::vector<char> body((std::istreambuf_iterator<char>(std::cin)), {});
    uint32_t size = static_cast<uint32_t>(body.size());
    bool ok = size > 0 && size < 4194304 && transfer(socket, reinterpret_cast<char*>(&size), 4, true) && transfer(socket, body.data(), size, true) && transfer(socket, reinterpret_cast<char*>(&size), 4, false);
    if (ok && size > 0 && size < 4194304) { body.resize(size); ok = transfer(socket, body.data(), size, false); if (ok) std::cout.write(body.data(), body.size()); }
    closesocket(socket); WSACleanup(); return ok ? 0 : 5;
}
