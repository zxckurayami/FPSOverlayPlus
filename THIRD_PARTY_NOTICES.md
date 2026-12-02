# Third-party components

PresentMon PresentData 2.3.0, commit `8170aab2b770556b0c4a190602c4448b0cda4a47`, copyright Intel Corporation, is used under the MIT license. The original license is downloaded unchanged to `vendor/PresentMon/LICENSE.txt`; its identical copy at `assets/PresentMon-LICENSE.txt` is tracked and included in the `.star` package, including catalog builds without vendored sources.

Source: https://github.com/GameTechDev/PresentMon/tree/8170aab2b770556b0c4a190602c4448b0cda4a47/PresentData

Millennium/Starlight supplies the runtime SDK. Production UI uses Steam's existing React, ReactDOM and JSX runtime. React and ReactDOM packages in `package.json` support the isolated browser preview. Other npm packages are development tools; their licenses remain in `node_modules`.

The optional HUD typefaces below are bundled under the SIL Open Font License 1.1. Their original copyright notices and license texts are included alongside the WOFF2 files in `assets/fonts/*-OFL.txt`.

| Typeface | Copyright holder / primary source | License file |
| --- | --- | --- |
| JetBrains Mono | [The JetBrains Mono Project Authors](https://github.com/JetBrains/JetBrainsMono) | `assets/fonts/jetbrains-mono-OFL.txt` |
| Roboto Mono | [The Roboto Mono Project Authors](https://github.com/googlefonts/RobotoMono) | `assets/fonts/roboto-mono-OFL.txt` |
| Roboto Condensed | [Google / Roboto project](https://github.com/googlefonts/roboto-classic) | `assets/fonts/roboto-condensed-OFL.txt` |
| Tektur | [The Tektur Project Authors](https://github.com/hyvyys/Tektur) | `assets/fonts/tektur-OFL.txt` |

These are upright variable WOFF2 subsets supplied by the official Google Fonts API, covering ASCII, basic Cyrillic and the additional HUD punctuation listed in `assets/fonts/sources.json`. They total 188,800 bytes. The chosen family is loaded from the plugin package; the application does not request fonts over the network or install them into Windows.

The original licenses and family metadata are pinned to Google Fonts repository revision `3be84ecb1cb6f259e6766badc72d86fcb28f5232`. Exact font URLs, byte lengths and SHA-256 hashes are recorded in `assets/fonts/sources.json`. Run `node tools/vendor-fonts.mjs --check` to verify the local files, or omit `--check` to restore missing files from those exact sources.
