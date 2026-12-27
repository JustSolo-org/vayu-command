# ADR 0008 — Pollutant and carbon lenses: what VAYU shows, and what it refuses to claim

- **Status:** Accepted — implementation pending (Day 3, 5, 7 of the 15-day plan)
- **Date:** 2026-12-27
- **Deciders:** VAYU architecture

## Context

VAYU shipped as a PM2.5 atlas. The scope has expanded in three directions asked for by the product
owner: **carbon and its emissions**, **the other major pollutants and their causes**, and **a globe
that can grow into global monitoring**. Each addition has an easy version that lies and a harder
version that holds.

The data was probed live on 27 Dec 2026 before this decision:

- **Open-Meteo Air Quality (CAMS, 10 m)** returns hourly `carbon_dioxide` (ppm), `methane` (µg/m³),
  `aerosol_optical_depth` and `dust` alongside the six pollutants already used, for historical and
  forecast days. `ammonia` is returned as null everywhere outside Europe (tested Delhi, Lagos, New
  York, São Paulo), so it cannot be a global field.
- **OWID CO₂ dataset** (34 MB, 79 columns, CC BY 4.0) has annual country totals, per-capita, fuel
  splits, cumulative totals, population, share of world and total GHG. A separate
  `ghg-emissions-by-sector` CSV has **total greenhouse gases in CO₂e by sector**, not CO₂ by sector.
- There is **no open, defensible city-level CO₂ emissions inventory** for 40+ cities that we can
  ship.
- Concentrations and emissions are different quantities: a city's modelled CO₂ in ppm is mostly the
  well-mixed global background; a country's annual emissions tell you nothing about the air a person
  breathes today.

## Decision

### 1. Lenses instead of one crowded map

The left rail gains a **lens**: `Air` (default), `Fire`, `Carbon`. A lens picks which layers, legend
and card the rail and field card read. The top bar keeps Atlas / Forecast / Origins; the two controls
are independent. A **Globe / Map** view switch sits with the lens controls (ADR 0007).

### 2. Pollutant lens — city, hourly, modelled

- Pollutant selector: **PM2.5, PM10, NO₂, SO₂, O₃, CO, CO₂, CH₄, AOD**, each reading the matching
  CAMS hourly series. Every hourly city value in VAYU (current and new) is modelled; it is never
  labelled a measurement and never mixed with `station_readings`.
- **Encoding.** PM2.5 keeps the CPCB bands. Other criteria pollutants are coloured by their multiple
  of a **health reference** printed on the legend (WHO 2021 guideline values: PM10 45, NO₂ 25, SO₂ 40,
  O₃ 100, CO 4,000 µg/m³, 24-hour except O₃ 8-hour; the constants are frozen in one module when
  built). CO₂ (ppm) and CH₄ (µg/m³) use a neutral copper→paper ramp versus a stated background
  reference (the CAMS world-city background for that hour) and are **not** put on a CPCB band. AOD is
  shown as a unitless column/particle opacity and labelled "column optical depth, not surface
  concentration".
- **City mark.** On the globe, each city is a **rising particle plume**: particle count, rise height
  and speed scale with the selected pollutant's multiple; colour follows the band/reference; a
  ground halo anchors it. Counts are capped and scaled on mobile. The flat Map view keeps columns.

### 3. Carbon lens — country, annual, territorial

- Data is the OWID CO₂ dataset, latest non-null year per country, **served as a static
  `carbon.json`** built by the engine. It is not put in Postgres: it is annual, small, public, and
  has no hourly refresh or RLS need.
- Mark: countries filled by total CO₂ (toggle: per capita) on a copper→vermilion ramp; country
  capitals/cities carry **emission fountains** (particle emission rate ∝ total); the selected country
  gets a **sector fan** or stacked arcs showing the split. The **CountryCard** shows: year, total CO₂
  (Mt), per-capita (t), share of world (%), cumulative CO₂ since 1750, change since 1990, fuel mix
  (coal / oil / gas / cement / flaring / land-use change — CO₂ only), and sector split (electricity
  and heat, transport, industry, agriculture, buildings, land use and forestry, waste, fugitive,
  manufacturing and construction, aviation and shipping, other fuel — **total GHG in CO₂e**, labelled
  as such). The two splits come from different datasets and are never added or conflated.
- The year is always printed next to the number; "emissions" is always described as **territorial
  annual emissions**, never as the CO₂ in the air at a place today.
- No city-level CO₂ emissions are invented or interpolated from national totals.

### 4. "Causes": composition and signature, not attribution

- **National (carbon lens):** sector and fuel composition are facts about the economy, labelled as
  such. They explain where a country's greenhouse gases come from, not why a given city is hazy.
- **City (air lens):** a **pollutant signature** strip on the field card lists which gases are
  elevated (above their reference) relative to the others, with plain-language notes such as
  "NO₂ and CO elevated together — consistent with combustion-heavy sources nearby". Wording is
  **"consistent with"**, never "caused by", "source of", or a percentage apportionment. VAYU does no
  source apportionment (it needs receptor modelling, speciation and local inventories).
- AOD and dust are offered as context only; dust is shown as a desert-dust flag, not as pollution.

### 5. Scope ladder

1. **India, 40 cities** — the primary atlas, national pulse and all fields.
2. **World context** — ~40–60 additional world cities on the globe with the same CAMS variables
   (batched multi-location requests), plus global VIIRS fires (deduped and downsampled) and
   country carbon for every country with data.
3. **Global monitoring** — a scale path: the globe already projects any lat/lon; adding a region is
   adding cities to the config. The India-first national aggregates and assistant RPCs stay
   India-scoped until a separate decision expands them.

### 6. Wording contract

| Quantity | Allowed | Refused |
| --- | --- | --- |
| City pollutant value | "modelled hourly value, CAMS" | "measured", "monitor reading" |
| Country CO₂ | "India emitted 2.8 Gt CO₂ in 2023 (territorial, annual)" | "India's air contains …", anything implying local exposure |
| City CO₂ ppm | "local modelled CO₂ against the background for this hour" | "this city's emissions" |
| City composition | "NO₂ and CO elevated — consistent with combustion" | "caused by traffic", "X% from industry" |
| Trajectory | "screening hint" | "source", "came from that fire" |
| Other pollutants | "multiple of the WHO 2021 guideline value" | "CPCB AQI" |

## Consequences

- **Positive:** the product answers "what else is in the air, and where do emissions come from?"
  without inventing city inventories or causal claims; the globe gains a meaningful second data
  domain; the carbon asset is cheap to build and refresh once a year; the honesty rules are explicit
  enough to test in review.
- **Negative:** more vocabulary and legend states to design; the field card and left rail grow a
  lens control; OWID's latest year lags the present and the UI must always show it; two sector
  vocabularies (CO₂ fuel mix vs CO₂e by sector) risk being conflated by a careless implementation —
  the labels and card layout must keep them apart.
- **Revisit when:** a vetted city-level emission inventory or national CO₂ monitoring network is
  available, or the Indian CPCB publishes a full multi-pollutant sub-index table we can adopt whole.
