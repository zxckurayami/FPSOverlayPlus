<img width="256" height="256" alt="FPS Overlay+" src="logo/fps-overlay-plus-readme.png" />

# FPS Overlay+

**Current version: 0.1.1**

[Русский](README.md)

FPS Overlay+ is a Millennium plugin that displays FPS and game ping over Steam games on Windows. The display appears without opening Shift+Tab, with separate controls for its fonts, colors, position and metrics.

## Fixed in 0.1.1

- FPS is enabled on new installations. The plugin checks access automatically, starts a one-time setup through the Windows prompt when needed, and tells you if a restart is required.
- Errors explain the next action, with technical codes in expandable details. Temporary Steam failures no longer permanently stop automatic counter startup.
- An FPS failure or delayed response no longer hides ping or the entire HUD.
- Separate FPS/ping status reporting; unavailable FPS is displayed as “— FPS”.
- The HUD fades in and out over 140 ms without sliding; its window opens at the selected position.
- Settings use consistent short transitions, stationary dropdown fades and the Windows reduced-motion preference.
- FPS and ping labels and units fade in and out smoothly; numeric updates remain immediate.
- Unavailable bundled fonts use a fallback without disabling either counter.
- The native DLL uses the current user's cache, avoiding Steam-folder write permissions.
- Fixed ETW session collisions during updates and preservation of Windows access errors.

## Capabilities

- Automatic detection of games launched through Steam, with no process name to enter.
- FPS from PresentMon and ping from Steam network diagnostics, when the game supplies it.
- Complete English and Russian interfaces. English is selected on first launch.
- Eight fonts, separate ping styling and three metric layouts.
- Fixed HUD sizing and a plugin menu anchored to its button.

See [CHANGELOG.md](CHANGELOG.md) for release notes.

## Features

- FPS and ping together or separately; place ping above FPS, below it or on the same line.
- Four screen corners, edge offsets, font size and weight, color, opacity, background and shadow.
- Segoe UI, Consolas, Arial, Cascadia Mono, JetBrains Mono, Roboto Mono, Roboto Condensed and Tektur. Four bundled families need no downloads or Windows font installation.
- 100, 250 or 500 ms refresh intervals; FPS is averaged over the last 250 ms.
- Four appearance presets, a preview and temporary hiding that stops measurements.
- Settings survive updates. Steam applications and tools are excluded from game detection.

## Download

Plugin package: **[fps-overlay-plus.star](https://github.com/zxckurayami/FPSOverlayPlus/releases/latest/download/fps-overlay-plus.star)**.

[All releases and source archives](https://github.com/zxckurayami/FPSOverlayPlus/releases)

## Installation

Requires **Windows 10/11 x64**, Steam, [Millennium](https://steambrew.app/) with `.star` package support and Steam Overlay enabled for the game.

1. Download `fps-overlay-plus.star` and place it in `<Steam folder>/millennium/plugins/`.
2. Enable FPS Overlay+ in Millennium’s plugin settings.
3. Approve the Windows prompt on first use if it appears. Restart your device if requested, then launch a game through Steam. FPS is already enabled on new installations.
4. Enable ping separately in the **Ping** tab. You can change the counter's settings at any time.

No manual setup commands are needed. Run Steam normally. A cancelled Windows prompt is not repeated on every game launch; setup can be retried from the status message when needed.

Installation, moving to another PC and troubleshooting: [docs/installation.md](docs/installation.md#english).

## How it works

The plugin pins a window inside Steam’s existing in-game overlay. Its native DLL runs in the Millennium backend to read PresentMon/ETW events; the DLL is not injected into the game process. It installs no separate application, service or driver.

Ping comes from the selected game’s main connection in Steam network diagnostics. The plugin sends no separate ICMP probes. **A value is available only for games and connections that supply these diagnostics to Steam.** In menus, without a connection, or after 10 seconds without fresh data, the display shows “—”. Numeric ping from an active online match has not yet been verified.

Window sizing accounts for both metrics, fonts, backgrounds and padding. The display stays within the game screen and scales down when the selected appearance is too large. A resolution change is detected within 5 seconds.

## Compatibility

- Built for Windows 10/11 x64. SteamOS, Linux and macOS are not supported; Steam Deck running Windows has not been tested separately.
- FPS has been verified in CS2; the user also confirmed it in Dota 2. Displaying the HUD requires a working Steam Overlay and a game launched through Steam.
- Browser checks cover 2,016 combinations of sizes, fonts, languages and layouts, including resolutions from 320×240 to 3840×2160. These do not replace testing every device, fullscreen mode or DPI setting.
- The package includes its native library and bundled fonts. Game paths and processes are discovered on the current PC. ETW permissions must be granted separately for each Windows account.
- Native library loading has been tested in paths with spaces, Cyrillic and Chinese characters. The cache distinguishes DLL contents, including updates that keep the same version number.
- Internal Steam APIs may change with client updates. Compatibility with every game or anti-cheat system is not claimed.
- The plugin uses resources. A complete in-game A/B performance benchmark has not been run.

Test results and limitations: [docs/validation.md](docs/validation.md).

## Technologies

- Millennium / Starlight
- React and TypeScript
- Lua backend
- C++ / PresentMon 2.3.0 / Windows ETW
- Vite for settings previews

## Development setup

Requires Node.js **22.12+**, Visual Studio Build Tools 2022 with C++, Windows SDK, CMake, and Python 3 for the native smoke test.

```powershell
npm ci
node tools/vendor-fonts.mjs --check
npm run build
npm run check
npm test
.\build\native\tests\fps-frame-tests.exe
py -3 tests/native-smoke.py
```

The package is written to `dist/fps-overlay-plus.star`. The build downloads a pinned PresentMon revision and verifies its Git blob hashes. Font files and their licenses are included in the repository.

Catalog builds use the DLL, its license and the stylesheet module tracked in Git. Integrity checks and submission limitations are documented in [docs/catalog-submission.md](docs/catalog-submission.md).

To preview settings:

```powershell
npm run preview -- --port 4173
```

Open `http://127.0.0.1:4173/preview/`. For browser checks, set `FPS_TEST_BROWSER` to a Chromium executable, then run `node tests/ui-check.mjs` and `node tests/hud-layout.mjs`.

## License

The code is licensed under [MIT](LICENSE). PresentMon and bundled font licenses are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
