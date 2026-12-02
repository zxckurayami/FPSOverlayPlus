# Millennium catalog submission

FPS Overlay+ 0.1.0 targets Windows 10/11 x64. The official catalog packs Starlight plugins on Linux with `starlight pack -o dist --release --source-commit <commit>`; it does not run the project's native build or npm preparation scripts.

The repository therefore includes `assets/fps-native.dll`, its original PresentMon license at `assets/PresentMon-LICENSE.txt`, and `frontend/settings/style.generated.ts`. The native library is built from the public `native/` sources and the pinned PresentMon revision downloaded and verified by `tools/vendor-presentmon.mjs`. No service, driver, executable helper or library is injected into a game process. The DLL runs in Millennium's backend and uses Windows system DLLs with a statically linked MSVC runtime.

`assets/native-build.json` records the DLL and license SHA-256, the PresentMon revision and normalized source-file hashes. These detect accidental stale assets; the manifest is not an independent signature or proof of reproducible binary output. Reviewers can rebuild the native library from source on Windows with `npm run build:native`. MSVC timestamps and build paths can change the resulting binary hash.

Before submitting a source commit:

```powershell
node tools/catalog-assets.mjs --check
node tools/prepare-styles.mjs --check
node tools/vendor-fonts.mjs --check
```

After changing native sources, run `npm run build:native` and commit the DLL, license and manifest. After changing settings CSS, run `node tools/prepare-styles.mjs` and commit the generated module. Catalog packing needs no project `node_modules` or downloaded `vendor/PresentMon` directory.

## Review disclosures

Most of the plugin's code, documentation and submission preparation were produced with generative AI in response to the maintainer's instructions. The current [submission guidelines](https://docs.steambrew.app/developers/submitting-plugins#guidelines) prohibit primarily AI-generated plugins. Eligibility is unresolved; neither this document nor a submission claims an exemption or full compliance.

The settings currently use custom HTML controls and CSS. They have not been migrated to native Steam components, another requirement of the catalog guidelines. The HUD is a separate pinned surface in Steam's existing game overlay.

FPS has been checked in CS2 and reported working by the user in Dota 2. Testing on both Stable and Beta Steam channels, a second physical PC, numeric ping in an active online match, and independent catalog testing are not confirmed. See [validation.md](validation.md) for the existing checks and limits. Catalog listing requires the catalog maintainers' review and approval.
