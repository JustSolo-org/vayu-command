# VAYU — Design system

The interface is a **cartographic survey instrument**, not a dashboard. It borrows from Survey of
India sheets, field gazetteers and data-journalism graphics: ink and paper, engraved lines, a
vermilion alert colour, and typography that carries hierarchy without cards inside cards.

> **Status.** The sections up to "Responsive behaviour" describe the shipped MapLibre atlas and
> the Day 4 globe shell (Three.js globe is the default view; Map view keeps the full India
> atlas). The Day 5 **Air lens** is built: pollutant selector, rising city plumes, ground halos,
> labels, hover/click picking, pollutant-aware watchlist and the field-card fingerprint strip.
> The Day 6 **fire, wind and trajectory marks** are built too: fire embers drifting on the wind,
> wind flow threads with a travelling highlight, and the 48 h trajectory smoke thread with its
> origin ring and "48 h earlier" label (forecast hides fires and trajectory; Origins auto-fits the
> globe). The Day 7 **Carbon lens** is built: the Air - Fire - Carbon lens control, country fills on the
> copper-to-vermilion ramp (total CO₂ ↔ per capita, capped at the 95th percentile), emission
> fountains, the sector fan, the Carbon CountryCard (year, totals, fuel mix, sector split,
> source) and country search. The **Fire lens** is still planned
> ([ADR 0007](adr/0007-globe-renderer-and-mit-reuse.md),
> [ADR 0008](adr/0008-carbon-and-pollutant-lenses.md)).

## Principles

1. **The map is the page.** Chrome floats on the map edge; nothing boxes the geography in.
2. **Ink frame, paper data.** Dark ink/teal chrome is the instrument; light paper surfaces hold the
   numbers a reader studies (field card, selected rows, tooltips).
3. **Evidence has a colour, not a decoration.** Vermilion means fire or alert. Copper patina means
   wind and motion. CPCB band colours are used only for AQI values — never for brand accents.
4. **Numbers are monospaced; prose is sans; the name is display.** Big values get weight and space,
   not a badge or a gradient.
5. **Say what you don't know.** Provenance, "demo band — illustrative", "modelled estimate", and
   the trajectory caveat are visible in the flow of the card, not buried in a legal footer.

## Tokens (`apps/web/src/styles/base.css`)

| Token | Value | Use |
| --- | --- | --- |
| `--ink` | `#0B1B1A` | Primary dark chrome, body text on paper |
| `--ink-2` | `#0F2A28` (derived) | Raised ink surfaces |
| `--teal-deep` | `#08262B` | Sea / map background |
| `--paper` | `#EAE2CF` | Field card, paper surfaces |
| `--paper-2` | `#F4EFE2` | Raised paper (list rows, selected) |
| `--copper` | `#0E4F4A` | Wind / patina accent, focus rings on paper |
| `--patina` | `#54C6B0`-range comets | Wind streamlines and trajectory check |
| `--vermilion` | `#E4572E` | Brand accent, fire cores, alerts |
| `--flame` | `#FF4D1F` | High-emphasis fire / live highlights |

### CPCB PM2.5 bands (24 h sub-index, simplified)

| Band | Range (µg/m³) | Colour | ID |
| --- | --- | --- | --- |
| Good | ≤ 30 | `#2F7D5B` | `good` |
| Satisfactory | 31–60 | `#8FA33A` | `satisfactory` |
| Moderate | 61–90 | `#D9A21B` | `moderate` |
| Poor | 91–120 | `#E8742A` | `poor` |
| Very poor | 121–250 | `#C63D3D` | `very-poor` |
| Severe | > 250 | `#7B1E3A` | `severe` |

The numeric "CPCB sub-index" shown in the field card is derived from this PM2.5-only table (0–500
linear breakpoints) and is labelled as a **sub-index**, never as the multi-pollutant national AQI.

## Type

| Role | Family | Behaviour |
| --- | --- | --- |
| Display | Bricolage Grotesque Variable | Brand wordmark, city names, hero numbers; tight tracking, heavy weights |
| Body | IBM Plex Sans | Labels, prose, buttons; 13–15 px |
| Numerics | IBM Plex Mono | PM2.5 values, coordinates, timestamps, table-like rankings |
| Devanagari | Noto Sans Devanagari 600 | वायु logotype beside VAYU |

All fonts are bundled through `@fontsource*` packages — no network font requests, no layout shift
from third-party font CSS.

## What is deliberately absent

- Purple/indigo gradients, glassmorphism, glow shadows.
- KPI card grids, pill-shaped buttons for primary navigation, oversized rounded corners (radius is
  used sparingly: 2–8 px for controls; paper panels are square-cornered like sheets).
- Tracked ALL-CAPS eyebrows as decoration; small caps are reserved for real labels in tables
  (e.g. column headers) and kept short.
- Numbered markers (01, 02…) except the ranked watchlist, where order is the data.
- Cream + serif editorial pastiche: paper is paired with a grotesque, not a serif.
- Icon-only mystery buttons: every icon button carries an accessible name and tooltip/title.

## Component notes

- **Top bar (ink):** brand mark + VAYU + वायु + descriptor; segmented mode control with a sub-label
  showing the time window of each mode; search trigger styled as a field with shortcut chips;
  provenance badge (amber dot for demo snapshot, patina dot for live); Method button.
- **Left rail (ink):** "National pulse" hero with median value, band chip, delta vs 24 h ago, 72 h
  sparkline, stacked band-distribution bar with legend and counts; "City watchlist" ranked rows
  showing value, delta arrow and 24 h ago; "Map layers" switches (PM2.5 columns, Fire detections,
  Wind streamlines, 48 h plume) with hint text.
- **Field card (paper):** state and coordinates, city name, IST timestamp + NOW/OBSERVED/FORECAST
  chip, band chip, large value with unit and CPCB sub-index / 24 h delta, trend chart (observed
  line, dashed forecast, hatched q10–q90-style band, now rule, hover/scrub crosshair), the
  explicit forecast provenance sentence, "Where the air came from" compass + plain-language
  trajectory summary + action buttons (Show/Hide smoke plume, Zoom to origin), upwind fire
  detection count and totals, current conditions grid.
- **Timeline (ink, bottom-centre):** play/pause, IST timestamp, context chip, window label,
  "CURRENT HOUR / OBSERVED HOUR / FORECAST HOUR" state, range input with tick labels, Now button.
- **Map chrome:** toolbar (3D/Flat, Reset view, zoom ±) top-left; credit line and pointer
  coordinates bottom-right; tooltip on hover; DOM city labels with priority + collision avoidance.
- **Overlays:** search palette (ink sheet with input, results list, keyboard hints); About/Method
  modal (paper sheet with provenance, sources, limitations, shortcut list).

## Motion

Purposeful only: column intro rise (1,250 ms, ease-out cubic), 420 ms height tweens when the clock
changes, wind/trajectory comets looping at constant speed, map `flyTo`/`fitBounds` eased by MapLibre.
Every one of these is disabled or shortened under `prefers-reduced-motion`.

## Responsive behaviour

| Breakpoint | Change |
| --- | --- |
| ≥ 1320 px | Full desktop composition |
| 1101–1319 px | Tighter paddings, narrower rails |
| ≤ 1100 px | Left rail becomes a drawer ("Cities" button); field card becomes a bottom sheet with a collapsed peek; timeline sits above the sheet; map toolbar stays top-left |
| ≤ 560 px | Compact top bar (menu, mark, mode switch, search icon, short badge); timeline and sheet use compact spacing |

Reference screenshots from QA live in `scripts/qa.mjs` output (`desktop-*`, `mobile-*`), generated
with headless Chromium at 1440×900 and 390×844 (DPR 2).

---

## Globe and lenses (globe shell Day 4; Air lens Day 5; fire, wind and trajectory marks Day 6; Carbon lens Day 7; Fire lens still planned)

The next phase makes the world the canvas and gives each phenomenon the mark it deserves. The rules
below extend the principles above; they do not replace them.

### Controls

- **View switch — Globe · Map.** A plain two-option control in the map toolbar, styled like the
  existing 3D / Flat switch: Globe is the default; Map opens the existing MapLibre view (where the
  3D / Flat toggle still applies). The switch never lives in the top bar, which keeps brand, modes,
  search, provenance, Method.
- **Lens — Air · Fire · Carbon.** A compact ink list in the left rail, styled like the ranked
  watchlist rather than marketing pills. The lens changes what the rail hero, the watchlist and the
  right-hand card read; Atlas / Forecast / Origins keep their time meaning.
- **Pollutant selector (Air lens).** A vertical list of the nine pollutants (PM2.5, PM10, NO₂, SO₂,
  O₃, CO, CO₂, CH₄, AOD) — each row shows name, current national median, unit and, where relevant,
  "× guideline" or "vs background". Selecting a row re-encodes the globe, the rail and the card. It
  is a list, not a dropdown of pills: all nine options stay readable.
- **Carbon toggle.** Total CO₂ ↔ per capita, a single two-state control in the Carbon rail; the
  active measure is written into the legend title.

### Globe visual language

- **Sphere:** ink/deep-sea body with soft copper rim light and a faint outer halo; thin patina
  graticule; sparse, low-alpha stars behind it. Nothing photoreal, no satellite textures.
- **Land:** India is the paper polygon (Survey-of-India aligned boundary, same as the Map view).
  Other countries are dot-grain land in muted paper-ink tones; the dot matrix is reused from `cobe`
  (MIT). Disputed or context-only outlines are never labelled as anything more than context.
- **Light and time:** a soft day/night terminator is oriented by solar position for the selected
  hour so the globe visibly belongs to that moment. It shifts when the hour scrubs — no other
  element animates "just because".
- **One motion vocabulary per data type.** Currency comes from value and time, never from idle
  decoration.

| Mark | Looks like | Motion | Does **not** do |
| --- | --- | --- | --- |
| City pollution plume | A tight column of motes rising from a ground halo, taller and denser with the value | Continuous rise; swell on first appearance; height tweens on hour change | Never bends toward neighbours, never looks like a factory icon |
| Fire ember | A warm speck with a soft halo, brighter for higher FRP | Flicker; slight drift along the wind field | Never leaves a permanent trail or connects to cities |
| Wind flow thread | A thin patina filament following the wind field | A highlight travels along it; the tail fades | Never spins or forms closed loops for effect |
| Trajectory smoke thread | A faint copper-vermilion thread from an origin ring to the selected city | A head travels toward the city with a fading trail | Never thickens into an arrow or "hits" a fire |
| Carbon fill | Country polygons shaded on the carbon ramp | Cross-fade on lens or measure change | Never pulses |
| Emission fountain | A soft fountain of motes from a country's centroid, a few per second at low values | Continuous rise, spreading slowly | Never drawn from a city or implied as city emissions |
| Sector fan | Thin wedges rising from the selected country, ink outlines on paper fills | Opens on selection | Never floats unattached to the country |
| Selection ring | A thin ring at the base of a selected mark | One ease-out pulse that settles | Never repeats forever |

- **Idle rotation** is slow (roughly one revolution per two minutes), begins only after the intro
  settles, and stops as soon as the visitor touches the globe, searches or selects. It is off under
  `prefers-reduced-motion`.

### Encoding for the new pollutants

- **PM2.5** keeps the CPCB bands from the table above.
- **PM10, NO₂, SO₂, O₃, CO** reuse the same six-step sequence (green → lime → amber → orange → red →
  maroon) applied to the **multiple of the health reference** printed in the legend: ≤ 1×, 1–2×,
  2–3×, 3–5×, 5–8×, > 8×. The band labels say "within guideline", "2× guideline" and so on — they are
  never called a CPCB band. Reference values are frozen in one module when built (WHO 2021: PM10 45,
  NO₂ 25, SO₂ 40, O₃ 100, CO 4,000 µg/m³, 24-hour; O₃ 8-hour).
- **CO₂ (ppm) and CH₄ (µg/m³)** use a neutral ramp from paper-copper to warm amber relative to a
  stated background reference for that hour (the CAMS world-city background). No red alert colour:
  a greenhouse gas above background is not an acute health band.
- **AOD** is drawn as paler, more transparent motes (particle opacity follows optical depth) and is
  labelled "column optical depth — not surface concentration".
- **Carbon ramp (proposed tokens, to be finalised when built):** `#15514C` (low) → `#3E8F7B` →
  `#D9A21B` → `#E8742A` → `#FF4D1F` (high). Sequence only; no red/green semantics.

### Carbon card (paper, like the field card)

Same typography and hierarchy as the field card: country name in Bricolage, the total in Plex Mono
with its unit, **the year in a chip beside the number** ("2023 · annual"), then per-capita, share of
world, cumulative and change since 1990. Two separate compositions follow, never visually merged:

1. **Fuel mix (CO₂ only)** — coal, oil, gas, cement, flaring, land-use change.
2. **Sector split (total GHG, CO₂e)** — electricity and heat, transport, industry, agriculture,
   buildings, land use and forestry, waste, fugitive, manufacturing and construction, aviation and
   shipping, other fuel. Heading includes "CO₂e".

The footnote names the dataset and licence (Our World in Data CO₂ dataset, CC BY 4.0) and repeats
that emissions are territorial and annual, not the CO₂ in the air at a place today.

### Pollutant fingerprint

Under the hero value on the field card, a compact strip of the nine pollutants as horizontal ticks
on a shared "× guideline" (or "vs background") rail. Elevated gases are filled and listed in one
sentence with "consistent with" wording — e.g. *"NO₂ and CO elevated together — consistent with
combustion-heavy sources nearby."* No percentages, no "caused by", no source names. Missing
pollutants are shown as absent ticks, not zeros.

### Labels, tooltips, picking

- Labels stay ink chips with a vermilion/copper rule (city name in display, value in mono), positioned
  in screen space with collision rejection. On the globe only the top values, the selected mark and
  the hovered mark are labelled.
- Hover tooltips name the quantity, the value, the unit, the hour and the source ("modelled, CAMS");
  carbon tooltips add the year.
- Picking targets are the mark's base, not its tallest particle — a plume's halo is its hit target.

### Deliberately absent

- Neon arc networks, blinking dots, random glowing connections between cities — the GitHub Globe
  look is not copied (only its glow, lighting and ring-pulse technique, under MIT).
- Photoreal Earth textures, 3D pie charts, smoke-stack clip-art, emoji.
- Constant fast spin, bouncy spring physics, particles that fire on every click.
- Any mark whose size or motion is not tied to a value and a timestamp.

### Responsive behaviour on the globe

| Breakpoint | Change |
| --- | --- |
| ≥ 1101 px | Full globe; rail on the left, card on the right; camera target offset so the selected city clears both panels |
| ≤ 1100 px | Globe fills the screen behind the toolbar; timeline floats above the sheet; bottom sheet holds the lens selector and card; particle counts halved |
| ≤ 560 px | DPR ≤ 1.5, fewer plume particles again, labels reduced to the selected city + one top value |

Under `prefers-reduced-motion`: static globe, no auto-rotation, no particles in motion (halo dots
sized by value, embers as static specks, fountains as static stacks, flow threads as plain lines),
no ring pulse, no cross-fades.
