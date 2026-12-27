# ADR 0004 — Client-side kinematic back-trajectories as a screening hint

- **Status:** Accepted
- **Date:** 2026-12-27
- **Deciders:** VAYU architecture

## Context

The roadmap asks for 48-hour back-trajectories matched with fire points. A true atmospheric
trajectory (HYSPLIT or equivalent) needs 3D gridded winds (multiple pressure levels), vertical
motion and boundary-layer mixing — data and compute that do not fit a static browser app or a
₹0 budget. The feature is also the most likely to be misread as proof that a particular fire caused
a city's pollution.

## Decision

Compute trajectories in the browser (`apps/web/src/lib/wind.ts`) and present them as a screening
hint:

- Wind field: inverse-distance weighting over the cities that report wind at the selected hour.
- Path: 48 hours, 30-minute steps, midpoint sampling, `steering = 0.6` applied to the 10 m wind to
  approximate surface drag and boundary-layer shear. 0.6 is a fixed heuristic, not a fitted constant.
- Rendering: faint static track with an origin marker plus an animated `TripsLayer` plume; available
  in Atlas (toggle) and Origins (on, camera auto-fits); disabled in Forecast because future wind is
  not available and is never fabricated.
- Matching: FIRMS detections inside a widening cone around the path, limited to the 24 h up to the
  selected hour; shown as "Upwind fire detections", not "sources".
- Language: every surface (field card, About modal, README, assistant prompt) says the path is
  simplified, a hint for screening, and never evidence of blame. The wording avoids "came from"
  as a causal claim; the panel title is "Where the air came from" followed immediately by the
  physics caveat and "Path length … from the 10 m wind field".

## Consequences

- **Positive:** zero server compute; scrubs in real time with the hour; consistent with the data
  actually available; the epistemic status is explicit.
- **Negative:** not comparable to HYSPLIT research products; only as accurate as the 40-city wind
  IDW; no vertical structure, chemistry or deposition.
- **Revisit when:** a gridded hourly wind product can be shipped as static tiles; then swap the
  sampling function behind the same trajectory contract (points + timestamps + origin).
