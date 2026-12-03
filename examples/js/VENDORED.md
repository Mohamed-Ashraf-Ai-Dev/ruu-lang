Vendored browser libraries (fetched with curl from jsdelivr, official npm builds):
- chart.umd.js  Chart.js 4.4.1  https://cdn.jsdelivr.net/npm/chart.js@4.4.1/dist/chart.umd.js  sha256 74401d73...fd8f3
- math.min.js   math.js 12.4.0  https://cdn.jsdelivr.net/npm/mathjs@12.4.0/lib/browser/math.js  sha256 92611a2d...5ce5
- marked.min.js marked 12.0.0   https://cdn.jsdelivr.net/npm/marked@12.0.0/marked.min.js  sha256 eb1f6b19...9f99
- nanoid/  nanoid 5.0.4 ES module (index.browser.js, url-alphabet/index.js, LICENSE), fetched from https://cdn.jsdelivr.net/npm/nanoid@5.0.4/ and kept byte for byte. The interop test imports it from here (`./nanoid/index.browser.js`), so no example or test needs the network.

Licenses (third-party code, not covered by the Ruu MIT license; the notices below stay with the files):
- Chart.js 4.4.1: MIT, Copyright (c) 2014-2022 Chart.js Contributors. https://github.com/chartjs/Chart.js/blob/v4.4.1/LICENSE.md
  The same file is also copied to examples/site/lab/assets/chart.umd.js.
- math.js 12.4.0: Apache License 2.0, Copyright (c) Jos de Jong and contributors. https://github.com/josdejong/mathjs/blob/v12.4.0/LICENSE
  The bundled file points to its math.js.LICENSE.txt, which is not shipped; use the link above.
- marked 12.0.0: MIT, Copyright (c) 2011-2024, Christopher Jeffrey (see the header of marked.min.js). https://github.com/markedjs/marked/blob/v12.0.0/LICENSE.md
- nanoid 5.0.4: MIT, Copyright 2017 Andrey Sitnik. The unmodified upstream license is shipped at examples/js/nanoid/LICENSE. https://github.com/ai/nanoid/blob/5.0.4/LICENSE
