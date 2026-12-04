cmake_minimum_required(VERSION 3.20)
project(FPSOverlayNative LANGUAGES CXX)
if(NOT WIN32 OR NOT MSVC OR NOT CMAKE_SIZEOF_VOID_P EQUAL 8)
  message(FATAL_ERROR "FPS Overlay+ native collector requires Windows x64 and MSVC")
endif()
set(CMAKE_CXX_STANDARD 17)
# Bundle the C/C++ runtime: end users need only Windows system DLLs.
set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")
set(PRESENT_DATA "${CMAKE_CURRENT_SOURCE_DIR}/../vendor/PresentMon/PresentData")
add_library(fps-native SHARED
  collector.cpp
  ${PRESENT_DATA}/Debug.cpp
  ${PRESENT_DATA}/GpuTrace.cpp
  ${PRESENT_DATA}/PresentMonTraceConsumer.cpp
  ${PRESENT_DATA}/PresentMonTraceSession.cpp
  ${PRESENT_DATA}/TraceConsumer.cpp)
target_include_directories(fps-native PRIVATE ${PRESENT_DATA})
target_compile_definitions(fps-native PRIVATE UNICODE _UNICODE NOMINMAX WIN32_LEAN_AND_MEAN _WIN32_WINNT=0x0601 NTDDI_VERSION=0x06010000)
target_compile_options(fps-native PRIVATE /W3 /EHsc /utf-8 /O2)
target_link_libraries(fps-native PRIVATE advapi32 tdh user32 netapi32 shell32 ole32)
set_target_properties(fps-native PROPERTIES RUNTIME_OUTPUT_DIRECTORY_RELEASE "${CMAKE_CURRENT_SOURCE_DIR}/../assets")
add_executable(mep-transport ../tools/mep-transport.cpp)
target_link_libraries(mep-transport PRIVATE ws2_32)
set_target_properties(mep-transport PROPERTIES RUNTIME_OUTPUT_DIRECTORY_RELEASE "${CMAKE_CURRENT_BINARY_DIR}/tools")
add_executable(fps-frame-tests ../tests/frame-window.cpp)
target_include_directories(fps-frame-tests PRIVATE ${CMAKE_CURRENT_SOURCE_DIR})
set_target_properties(fps-frame-tests PROPERTIES RUNTIME_OUTPUT_DIRECTORY_RELEASE "${CMAKE_CURRENT_BINARY_DIR}/tests")
add_executable(fps-portability-probe ../tests/portability-probe.cpp)
set_target_properties(fps-portability-probe PROPERTIES RUNTIME_OUTPUT_DIRECTORY_RELEASE "${CMAKE_CURRENT_BINARY_DIR}/tests")
add_executable(fps-access-program-tests ../tests/access-program.cpp)
target_compile_definitions(fps-access-program-tests PRIVATE UNICODE _UNICODE NOMINMAX WIN32_LEAN_AND_MEAN)
target_link_libraries(fps-access-program-tests PRIVATE advapi32 netapi32 shell32 ole32 user32)
set_target_properties(fps-access-program-tests PROPERTIES RUNTIME_OUTPUT_DIRECTORY_RELEASE "${CMAKE_CURRENT_BINARY_DIR}/tests")
