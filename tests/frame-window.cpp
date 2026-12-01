#include "frame-window.hpp"
#include <cmath>
#include <iostream>
#include <cstdlib>
#include <chrono>
#include <string>
void require(bool result, const char* message) { if (!result) { std::cerr << message; std::exit(1); } }
int main(int argc, char** argv) {
    constexpr uint64_t frequency = 120000;
    for (uint64_t fps : {30, 60, 120, 240, 1000}) {
        FrameWindow window;
        for (uint64_t i = 0; i <= fps * 2; ++i) window.add(1, i * frequency / fps);
        auto sample = window.sample(frequency * 2, frequency);
        require(sample.fresh && std::abs(sample.fps - fps) < 0.1, "Incorrect application FPS");
        sample = window.sample(frequency * 5, frequency);
        require(!sample.fresh, "Stale FPS remained visible");
    }
    FrameWindow window;
    window.add(1, 0);
    require(!window.sample(0, frequency).fresh, "One event cannot establish FPS");
    window.add(1, 2000); window.add(1, 2000); window.add(1, 1000);
    require(std::abs(window.sample(2000, frequency).fps - 60) < 0.01, "Duplicate/out-of-order events changed FPS");
    FrameWindow concurrent;
    for (uint64_t i = 0; i <= 120; ++i) { concurrent.add(10, i * 1000); concurrent.add(20, i * 2000); }
    require(concurrent.sample(240000, frequency).fresh, "Concurrent swapchains unavailable");
    require(!concurrent.sample(800000, frequency).fresh, "Inactive swapchains were retained");
    FrameWindow changing;
    for (uint64_t i = 0; i <= 120; ++i) changing.add(1, i * frequency / 120);
    const uint64_t changed_at = frequency;
    changing.add(1, changed_at + frequency / 30);
    auto first_change = changing.sample(changed_at + frequency / 30, frequency);
    require(first_change.fps < 120 && first_change.fps > 30, "FPS change did not affect the next sample");
    for (uint64_t i = 2; i <= 9; ++i) changing.add(1, changed_at + i * frequency / 30);
    require(std::abs(changing.sample(changed_at + frequency * 3 / 10, frequency).fps - 30) < 0.01,
        "Old FPS remained in the rolling sample after 300 ms");
    FrameWindow slow;
    slow.add(1, 0); slow.add(1, frequency / 2);
    const auto slow_sample = slow.sample(frequency / 2, frequency);
    require(slow_sample.fresh && std::abs(slow_sample.fps - 2) < 0.01, "Short averaging window lost low FPS");
    std::cout << "Frame aggregation verified: 30/60/120/240/1000 FPS, 300 ms rate change, 2 FPS, stale data, duplicates, out-of-order and concurrent swapchains.\n";
    if (argc > 1 && std::string(argv[1]) == "--benchmark") {
        // Aggregation only: this excludes ETW, IPC, Steam UI and game rendering.
        // Each batch represents 100 ms at a synthetic 1000 FPS.
        constexpr uint64_t batches = 60000, frames_per_batch = 100;
        FrameWindow benchmark;
        volatile double result_sink = 0;
        const auto started = std::chrono::steady_clock::now();
        for (uint64_t batch = 0; batch < batches; ++batch) {
            for (uint64_t frame = 1; frame <= frames_per_batch; ++frame)
                benchmark.add(1, (batch * frames_per_batch + frame) * frequency / 1000);
            result_sink = benchmark.sample((batch + 1) * frequency / 10, frequency).fps;
        }
        const double elapsed_us = std::chrono::duration<double, std::micro>(std::chrono::steady_clock::now() - started).count();
        std::cout << "Synthetic aggregation microbenchmark (1000 FPS, 10 samples/s): " << elapsed_us / batches
                  << " us per 100-frame batch; " << batches << " batches; final FPS " << result_sink
                  << ". Not a measurement of total overlay or game overhead.\n";
    }
}
