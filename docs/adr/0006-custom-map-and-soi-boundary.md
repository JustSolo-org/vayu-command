# ADR 0006 — Custom vector map style and Survey-of-India aligned boundary

- **Status:** Accepted
- **Date:** 2026-12-27
- **Deciders:** VAYU architecture

## Context

Two forces shape the basemap. Aesthetically, stock raster tile styles (and their attribution
overlays, label fonts and colour casts) would make VAYU look like a generic dashboard skin over a
Google/Mapbox map, and would break the ink-and-paper palette. Legally and diplomatically, a
basemap that draws India's borders incorrectly is a submission-level risk noted in the roadmap.

## Decision

1. No raster tiles and no third-party style JSON. MapLibre GL renders a hand-written style: deep
   sea-teal background, paper-white India fill, ink state lines, muted neighbour outlines, and a
   subtle graticule. The style lives in `apps/web/src/components/MapScene.tsx`.
2. Geometry is pre-built by `vayu build-geo` (`engine/src/vayu/geo.py`) and served as static
   GeoJSON from `apps/web/public/geo/`:
   - `india.geojson` — DataMeet `india-soi.geojson` union, simplified at tolerance 0.025°
     (Survey of India aligned, CC-BY-SA 4.0 / ODbL).
   - `india-states.geojson` — DataMeet admin-1 boundaries clipped to the union, tolerance 0.015°.
   - `neighbors.geojson` — Natural Earth 1:110m countries, unioned except India, tolerance 0.03°
     (public domain), labelled as simplified context only.
3. Attribution appears in the map credit line ("Boundaries: Survey of India via DataMeet") and in
   the About modal; the demo snapshot's provenance lists the boundary sources and limitations.
4. Neighbour country labels and internal boundaries are not drawn, to avoid making claims with
   context-only data.

## Consequences

- **Positive:** distinctive cartography controlled end-to-end; no tile keys, no per-map-view billing,
  no foreign basemap deciding how India is drawn; works offline with the committed GeoJSON.
- **Negative:** no street-level detail or place labels from a provider; coastline/state geometry is
  simplified for the country zoom (fine at atlas scale, not for a cadastral view); the build
  depends on the DataMeet repository being reachable at `build-geo` time (cached in `data/cache`).
- **Rule:** never swap in a raster basemap for convenience. If more geographic context is needed,
  add a simplified vector layer with its licence recorded in the About modal.
