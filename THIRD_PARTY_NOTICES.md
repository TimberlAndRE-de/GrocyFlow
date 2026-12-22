# shadcn-svelte

## Food Icon Pack Classic and local catalog

GrocyFlow v0.5.0 includes selected unchanged Free Classic SVGs by **Michael
Bollin**, [Food Icon Pack](https://foodiconpack.com/),
[license](https://foodiconpack.com/license), under
[Creative Commons Attribution 4.0 International](https://creativecommons.org/licenses/by/4.0/).
Source: [michaelbollin/food-icons](https://github.com/michaelbollin/food-icons),
commit `6ac3ac63cc44fb8ed5b9fa5936a381f214092583`.
`static/icons/food/provenance.json` records original paths and SHA-256 hashes;
`static/icons/food/LICENSE.txt` retains the upstream license. SVG bytes are
unchanged; GrocyFlow displays them as single-color CSS masks to follow light/dark
themes. Related visual motifs are identified in the catalog review; they imply
no product equivalence, endorsement or quantity conversion. No paid/premium
illustrated collection is included.

Non-Food symbols and selected supplementary symbols use the installed local
Lucide Svelte package (ISC License, Lucide Contributors); no icon CDN is used.
The dependency's license accompanies its distribution.

The original OFF taxonomy snapshot, verified mappings, names and multilingual
synonyms are attributed to Open Food Facts contributors, ODbL 1.0 / DbCL 1.0.
`data/catalog-v1.json` is distributed as an ODbL 1.0 catalog with embedded source,
retrieval date and SHA-256 provenance, independently of the application's MIT
code license. All catalog source/override files are included for reproducibility.
Private household data does not contribute to this distributed catalog.

`src/lib/components/ui/button/button.svelte` adapts the [shadcn-svelte Button](https://github.com/huntabyte/shadcn-svelte/blob/main/docs/src/lib/registry/ui/button/button.svelte) for the application's button-only API, colors and minimum 44px touch targets. `components.json` preserves the manual-install component configuration. Dialog behavior uses the underlying Bits UI primitives.

MIT License

Copyright (c) 2023 Hunter Johnston <https://github.com/huntabyte>
Copyright (c) 2023 CokaKoala <https://github.com/adriangonz97>
Copyright (c) 2023 shadcn

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## Open Food Facts

Standalone M4 reads product information directly from the versioned server-side
[Open Food Facts API](https://openfoodfacts.github.io/openfoodfacts-server/api/).
Database information is attributed under ODbL 1.0 / Database Contents License 1.0;
product images carry CC-BY-SA 3.0 attribution to Open Food Facts contributors and
the retained source URL. Review these terms before reusing data outside the household.
The standalone persistent stores are PostgreSQL and immutable local image files.
Grocy-mediated lookup applies only to the historical RC3 reference build.

## Personal notification dependencies (local v1.0.0 M4 development)

- `nodemailer` 10.6.10: MIT-0, Andris Reinman and contributors; standard SMTP with verified TLS.
- `@js-temporal/polyfill` 0.5.1: ISC, ECMA International and contributors; calendar/timezone arithmetic.
- `smtp-server` 3.23.0: MIT-0, Andris Reinman and contributors; development-only local synthetic SMTP sink, never an application service.

Temporal polyfill ISC notice:

Copyright 2017, 2018, 2019, 2020 ECMA International

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY
AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM
LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR
OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR
PERFORMANCE OF THIS SOFTWARE.

## Standalone catalog dependencies

- `lossless-json` 4.3.4: MIT, Jos de Jong and contributors. Exact source numerical lexemes.
- `sharp` 0.35.6: Apache-2.0, Lovell Fuller and contributors. Actual decoded image validation/re-encoding.
  Its native packages include libvips and codec notices in the dependency distribution;
  libvips is LGPL-2.1-or-later. Retain the bundled dependency notices.
- `@zxing/library` 0.21.3: MIT, ZXing contributors; used with the existing ZXing browser adapter.
