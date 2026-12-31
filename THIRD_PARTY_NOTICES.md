# Third-party notices

VAYU's own code is MIT-licensed (see `README.md`). This file records third-party source code that
VAYU **reuses, copies or adapts**, with the licence and copyright notice each one requires.

> **Status (31 Dec 2026):** `three-globe` and the vendored `cobe` subset are now in use (Day 4
> globe shell, boot glyph and About panel). `github-globe` is cleared but **no code from it has
> been copied yet** — the current rim-glow, night-side and fire layers are original shaders. If
> any `github-globe` code is adapted later, add the header below in the same commit.

## Cleared for reuse

| Repo | Licence | Copyright | Use | Where it lives |
| --- | --- | --- | --- | --- |
| [`vasturiano/three-globe`](https://github.com/vasturiano/three-globe) | MIT | © 2019 Vasco Asturiano | Globe sphere, India polygon, country dot-grain hexes, graticule, atmosphere and city points | npm dependency `three-globe@2.45.7`, configured in `apps/web/src/globe/GlobeScene.tsx` |
| [`shuding/cobe`](https://github.com/shuding/cobe) | MIT | © 2021 Shu Ding | Dotted-continent boot glyph and About-panel emblem | Vendored under `apps/web/src/vendor/cobe/` (`index.js` + `LICENSE`), used by `apps/web/src/components/CobeGlyph.tsx` |
| [`janarosmonaliev/github-globe`](https://github.com/janarosmonaliev/github-globe) | MIT | © 2021 Zhanarbek Osmonaliev | Glow-mesh shader, light rig, arc arrival easing and landing ring pulse, adapted to VAYU's palette — **not copied yet** | Future adapted components under `apps/web/src/globe/` with a header on each file |

Reference only — **no code is copied** from
[`vasturiano/globe.gl`](https://github.com/vasturiano/globe.gl) (MIT, © 2019 Vasco Asturiano); it
is read for layer API design.

## Not cleared — do not copy until verified

No licence file was read for these repositories during research, so no code may be taken from them
(and none has been):

- `shehzadres/Webgl-Data-Globe`
- `Sunil56224972/SkyPulse`
- Aceternity UI's GitHub Globe component
- The GitHub homepage globe itself (the [engineering blog post](https://github.blog/engineering/engineering-principles/how-we-built-the-github-globe/)
  describes technique; article text is not a code licence)

Techniques from this second list (draw-range trail reveal with travelling head, day/night shading)
are small and are written in-house if used at all.

## npm dependencies

Packages installed from npm (`three`, `@react-three/fiber`, `three-globe`, `maplibre-gl`, `deck.gl`,
`react`, …) ship their own licence files in `node_modules/`; `package-lock.json` pins the exact
version. Installed for the globe shell: `three@0.188.0`, `@react-three/fiber@9.8.2`,
`three-globe@2.45.7` and dev types `@types/three@0.188.0` (in `apps/web/package.json`).

## Rules for adapted files

1. Every file that copies or adapts third-party code carries a header directly below its imports or
   at the top of the vendored file:

   ```text
   Adapted from <owner>/<repo> (https://github.com/<owner>/<repo>)
   Copyright (c) <year> <holder> — MIT License, see THIRD_PARTY_NOTICES.md
   ```

2. A vendored folder keeps the upstream `LICENSE` file beside the code, unmodified.
3. Scope changes to the "Where used" column here in the same commit as the code.
4. The About / Method modal carries a short "Third-party code" credit line (added Day 4 with the globe shell).
5. An outbound link or visible credit also satisfies the attribution spirit of the MIT licence for
   the adapted UI components.

## Full licence texts

### vasturiano/three-globe

```text
MIT License

Copyright (c) 2019 Vasco Asturiano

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
```

### shuding/cobe

```text
MIT License

Copyright (c) 2021 Shu Ding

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
```

### janarosmonaliev/github-globe

```text
MIT License

Copyright (c) 2021 Zhanarbek Osmonaliev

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
```
