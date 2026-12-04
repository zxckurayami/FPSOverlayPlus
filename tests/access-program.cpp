#include <windows.h>
#include <algorithm>
#include <memory>
#include <mutex>
#include <string>
#include <vector>
#include <iostream>
#include "../native/etw-access.hpp"

int main() {
    // Exercise the exact compiled command builder without querying identity,
    // creating the automatic-attempt marker or requesting an elevated process.
    const std::wstring sid = L"S-1-5-21-111111111-222222222-333333333-1001";
    const auto encoded = fps_access::base64(fps_access::setup_program(sid));
    std::wcout << encoded << L'\n';
    return 0;
}
