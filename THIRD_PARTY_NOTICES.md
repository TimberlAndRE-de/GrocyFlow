# shadcn-svelte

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

## Standalone catalog dependencies

- `lossless-json` 4.3.4: MIT, Jos de Jong and contributors. Exact source numerical lexemes.
- `sharp` 0.35.6: Apache-2.0, Lovell Fuller and contributors. Actual decoded image validation/re-encoding.
  Its native packages include libvips and codec notices in the dependency distribution;
  libvips is LGPL-2.1-or-later. Retain the bundled dependency notices.
- `@zxing/library` 0.21.3: MIT, ZXing contributors; used with the existing ZXing browser adapter.
