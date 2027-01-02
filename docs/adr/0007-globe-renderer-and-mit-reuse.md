# ADR 0007 — Three.js globe renderer and reuse of MIT-licensed code

- **Status:** Accepted - globe shell (Day 4), Air lens (Day 5: pollutant selector, plumes, halos, picking, fingerprint), fire embers, wind flow threads and the 48 h trajectory smoke thread (Day 6), and the Carbon lens (Day 7: country fills, total/per-capita toggle, emission fountains, sector fan, CountryCard, country search) implemented; the Fire lens is still planned (Day 8). Fallback decisions: end of Day 5 and Day 6, globe continues.

- **Date:** 2026-12-27
- **Deciders:** VAYU architecture

## Context

The first release drew data marks with deck.gl over a MapLibre flat map: extruded columns for city
PM2.5, dots for fires, comet trails for wind. The product direction has moved to a **3D globe**: the
world is the canvas, India is the primary focus, and the mark for each phenomenon should look like
what it represents (a rising plume, an ember, a flow, an emission fountain) rather than a cylinder or
an arrow. The work has to land inside a 15-day internship window with one developer, no budget, an
existing React 19 app, and a visual language that must stay VAYU's (ink, paper, copper, vermilion, no
templates).

Two facts make this tractable:

1. Projection, country tessellation, label occlusion and orbit behaviour on a WebGL sphere are solved
   problems. `three-globe` (MIT) exposes them as layers inside a three.js scene.
2. MIT permits reuse, modification, redistribution and commercial use provided the copyright and
   permission notice are kept. Several globe projects on GitHub are MIT-licensed, so parts can be
   taken rather than re-implemented.

## Decision

1. **Globe is the default view; the flat map stays.** A lazy-loaded React Three Fiber scene
   (`GlobeScene`, its own Vite chunk) renders the globe; the existing MapLibre + deck.gl scene remains
   as a secondary **Map** view behind a Globe / Map switch. Globe is fetched only when shown, so the
   map's first paint is not made heavier.
2. **Stack.** `three@0.188.0`, `@react-three/fiber@9.8.2` (React 19 compatible),
   `three-globe@2.45.7`, `@types/three@0.188.0`. `three-globe` provides the sphere, country polygon
   tessellation, paths, rings, labels and HTML markers. The data marks — particle plumes, embers,
   flow threads, carbon fountains and sector fans — are written in-house as instanced/particle
   systems because `three-globe` has no such layers and they are the part that expresses VAYU.
3. **Reuse set (all MIT, licence files read 27 Dec 2026).**

   | Repo | What is reused | How | Where |
   | --- | --- | --- | --- |
   | `vasturiano/three-globe` © 2019 Vasco Asturiano | Globe surface, polygon/ring/path/label layers | npm dependency inside the R3F scene, custom materials | `apps/web/src/globe/` |
   | `shuding/cobe` © 2021 Shu Ding | Dotted-land dot matrix, drag momentum | Vendored subset with its `LICENSE` beside it | `apps/web/src/vendor/cobe/` — boot glyph and About panel |
   | `janarosmonaliev/github-globe` © 2021 Zhanarbek Osmonaliev | Glow-mesh shader, light rig, arc arrival easing and landing ring pulse | Adapted components with a notice header | `apps/web/src/globe/` |

   `vasturiano/globe.gl` is read for layer API ideas only; no code is taken from it.
4. **Licence obligations.** `THIRD_PARTY_NOTICES.md` at the repository root holds the full MIT texts
   and a "Where used" table. Every adapted file carries the header
   `Adapted from <repo> — Copyright (c) <year> <holder> — MIT License, see THIRD_PARTY_NOTICES.md`.
   A vendored folder keeps the upstream `LICENSE` unmodified. The Method modal gains a short
   "Third-party code" credit line.
5. **Not reused.** The GitHub homepage globe itself is not open source (its engineering blog
   describes technique, not a licence). `shehzadres/Webgl-Data-Globe`, `Sunil56224972/SkyPulse` and
   Aceternity UI's globe had no verified licence file at research time, so no code is taken from
   them; the two techniques one might want from them (draw-range trail reveal, day/night shading)
   are small and, if needed, are written in-house. GitHub's palette (neon green/pink arcs) is
   explicitly not copied.
6. **Visual constraints on the globe.** No raster or photographic Earth textures — the globe is ink
   and copper with paper continents (India drawn from the Survey-of-India aligned boundary) and dot-
   grain land elsewhere. No decorative arcs between unrelated cities; every animated mark is bound
   to a measured or modelled value and carries a timestamp. One motion vocabulary per data type
   (§9.9 of `ARCHITECTURE.md`, `docs/DESIGN.md`). Idle auto-rotation is slow and stops on
   interaction; `prefers-reduced-motion` renders static marks and no auto-rotation; mobile gets a
   reduced particle budget.
7. **Performance.** Globe chunk is lazy (`React.lazy` + `Suspense`), DPR is clamped (≤ 1.75 desktop,
   ≤ 1.5 mobile), rendering pauses when the tab is hidden or the Map view is active, and particle
   counts are tiered by viewport. Budget: globe chunk ≤ 700 kB gzip (three ≈ 170 kB gzip + three-globe
   + R3F). The QA script gains globe screenshots and a debug flag.

## Consequences

- **Positive:** the hardest geometry (sphere projection, country tessellation, label placement) is
  proven code under a permissive licence; the 15-day schedule keeps its buffer; the flat map remains
  for precise India work and as a fallback if the globe chunk fails to load (the error boundary
  falls back to Map view).
- **Negative:** the initial download grows by one lazy chunk; `three-globe` is a third-party layer
  library whose three.js compatibility must be checked when upgrading; adapted shaders are a
  maintenance surface and must keep their notices; the globe is a second renderer whose picking,
  label collision and camera logic must be tested separately from the deck.gl scene.
- **Rule:** do not paste code from a repository whose licence is unverified. Add the notice first,
  then the code.
- **Revisit when:** three-globe lags a three.js major release, or particle counts exceed the mobile
  frame budget — then move the mark systems to a single custom layer and keep three-globe only for
  the base globe.
