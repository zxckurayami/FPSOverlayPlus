#pragma once
#include <algorithm>
#include <cstdint>
#include <deque>
#include <unordered_map>

struct FrameStats { double fps = 0; double age_ms = 0; unsigned int count = 0; bool fresh = false; bool has_frames = false; };
class FrameWindow {
    std::unordered_map<uint64_t, std::deque<uint64_t>> chains;
    uint64_t primary_key = 0;
    bool selected = false;
public:
    void add(uint64_t chain, uint64_t timestamp) {
        if (chains.size() >= 16 && !chains.count(chain)) return;
        auto& frames = chains[chain];
        if (frames.empty() || timestamp > frames.back()) frames.push_back(timestamp);
        while (frames.size() > 4096) frames.pop_front();
    }
    FrameStats sample(uint64_t now, uint64_t frequency) {
        FrameStats result;
        if (!frequency) return result;
        const uint64_t cutoff = now > frequency * 3 ? now - frequency * 3 : 0;
        uint64_t best_key = 0; size_t best_count = 0;
        for (auto it = chains.begin(); it != chains.end();) {
            auto& frames = it->second;
            while (!frames.empty() && frames.front() < cutoff) frames.pop_front();
            if (frames.empty()) { it = chains.erase(it); continue; }
            if (frames.size() > best_count) { best_key = it->first; best_count = frames.size(); }
            ++it;
        }
        if (!best_count) { selected = false; return result; }
        auto previous = selected ? chains.find(primary_key) : chains.end();
        if (previous == chains.end() || now > previous->second.back() + frequency * 2 || best_count > previous->second.size() * 1.25) {
            primary_key = best_key; selected = true;
        }
        const auto& frames = chains.at(primary_key);
        const uint64_t last = frames.back();
        // A short rolling average follows FPS changes without displaying noisy
        // reciprocal frame times. Keep two frames even below four FPS.
        const uint64_t duration = (std::max)(uint64_t{1}, frequency / 4);
        const uint64_t start = last > duration ? last - duration : 0;
        auto first = std::lower_bound(frames.begin(), frames.end(), start);
        if (first != frames.begin() && std::distance(first, frames.end()) < 2) --first;
        result.has_frames = true;
        result.age_ms = now >= last ? (now - last) * 1000.0 / frequency : 0;
        result.count = static_cast<unsigned int>(std::distance(first, frames.end()));
        if (result.count > 1 && last > *first && result.age_ms < 2500) {
            result.fps = (result.count - 1) * static_cast<double>(frequency) / (last - *first);
            result.fresh = true;
        }
        return result;
    }
};
