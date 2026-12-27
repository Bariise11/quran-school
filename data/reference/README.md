# Quran reference data

Numbers only: where surahs, mushaf pages and juz start. **No Quran text.**

| File | What it is | In git? |
|---|---|---|
| `quran-data.xml` | Tanzil's metadata, downloaded from <https://tanzil.net/res/text/metadata/quran-data.xml> on 27 December 2026. SHA-256 `8867c1d88191472adec9db694b3cd9f135b1a2ef580574d32cf888dcb22c5c7a`. Licence: CC BY (the file says `license="cc-by"`, copyright Tanzil.info). The credit is shown in the app. The file is unchanged, with its copyright header. | yes |
| `quran-com-pages.json` | Page and juz of each ayah from a second source (api.quran.com), used only to cross-check Tanzil. Create it with `npm run quran:fetch-second`. | no (git-ignored) |

Import: `npm run quran:import`. It stops, and saves nothing, if Tanzil's file is malformed, a known boundary is
wrong, or the second source differs on any ayah. It prints the differences and does not choose between sources.
