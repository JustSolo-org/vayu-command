"""Prepare simplified, web-ready boundary layers from authoritative public sources.

Sources
- India country boundary: DataMeet ``india-soi.geojson`` (Survey of India aligned).
- States/UTs: DataMeet ``States/Admin2`` shapefile (ST_NM field).
- Neighbouring countries and world countries: Natural Earth 1:110m admin-0 (public domain),
  context only.

The frontend never calls a tile server: these four small GeoJSON files are the entire base map,
which keeps the demo free-tier friendly and makes the Survey-of-India alignment explicit.
"""

from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Any

import httpx
from shapely.geometry import box, mapping, shape
from shapely.ops import unary_union

log = logging.getLogger(__name__)

DATAMEET_BASE = "https://raw.githubusercontent.com/datameet/maps/master"
DATAMEET_INDIA_URL = f"{DATAMEET_BASE}/Country/india-soi.geojson"
DATAMEET_STATES_BASE = f"{DATAMEET_BASE}/States/Admin2"
STATES_EXTENSIONS = ("shp", "dbf", "shx", "prj")
NATURAL_EARTH_URL = (
    "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/"
    "geojson/ne_110m_admin_0_countries.geojson"
)
# Context window around India, in lon/lat.
CONTEXT_BBOX = (58.0, 2.0, 104.0, 40.0)


def _download(url: str, dest: Path, *, client: httpx.Client | None = None) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.exists() and dest.stat().st_size > 0:
        return
    owned = client is None
    client = client or httpx.Client(
        timeout=120.0, follow_redirects=True, headers={"User-Agent": "vayu-command/0.1"}
    )
    try:
        response = client.get(url)
        response.raise_for_status()
        dest.write_bytes(response.content)
        log.info("Downloaded %s -> %s (%d bytes)", url, dest, len(response.content))
    finally:
        if owned:
            client.close()


def _round_coords(obj: Any, digits: int = 4) -> Any:
    if isinstance(obj, (list, tuple)):
        if obj and isinstance(obj[0], (int, float)):
            return [round(float(value), digits) for value in obj]
        return [_round_coords(item, digits) for item in obj]
    return obj


def _feature(geometry: Any, properties: dict[str, Any], *, tolerance: float) -> dict[str, Any]:
    simplified = geometry.simplify(tolerance, preserve_topology=True)
    if simplified.is_empty:
        simplified = geometry
    return {
        "type": "Feature",
        "properties": properties,
        "geometry": _round_coords(mapping(simplified), 4),
    }


def build_geo(
    cache_dir: str | Path,
    out_dir: str | Path,
    *,
    client: httpx.Client | None = None,
) -> dict[str, dict[str, Any]]:
    """Download (if needed) sources and write the four frontend GeoJSON layers."""
    cache = Path(cache_dir)
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    owned = client is None
    client = client or httpx.Client(
        timeout=120.0, follow_redirects=True, headers={"User-Agent": "vayu-command/0.1"}
    )
    try:
        india_path = cache / "india-soi.geojson"
        _download(DATAMEET_INDIA_URL, india_path, client=client)
        for ext in STATES_EXTENSIONS:
            _download(f"{DATAMEET_STATES_BASE}.{ext}", cache / f"Admin2.{ext}", client=client)
        neighbors_path = cache / "ne_110m_admin_0_countries.geojson"
        _download(NATURAL_EARTH_URL, neighbors_path, client=client)

        # 1. India country outline, merged into a single MultiPolygon.
        india_payload = json.loads(india_path.read_text(encoding="utf-8"))
        india_geoms = [
            shape(feature["geometry"])
            for feature in india_payload.get("features", [])
            if feature.get("geometry")
        ]
        india_union = unary_union(india_geoms)
        india_fc = {
            "type": "FeatureCollection",
            "features": [_feature(india_union, {"name": "India"}, tolerance=0.025)],
        }
        india_out = out / "india.geojson"
        india_out.write_text(json.dumps(india_fc, separators=(",", ":")), encoding="utf-8")

        # 2. States and Union Territories.
        import shapefile  # pyshp; imported lazily so non-geo commands do not need it

        reader = shapefile.Reader(str(cache / "Admin2"))
        field_names = [field[0] for field in reader.fields[1:]]
        state_features: list[dict[str, Any]] = []
        for index, sr in enumerate(reader.iterShapes()):
            record = reader.record(index)
            props = {name: record[name] for name in field_names}
            props["name"] = props.get("ST_NM") or props.get("st_nm") or f"State {index + 1}"
            geometry = shape(sr)
            if geometry.is_empty:
                continue
            state_features.append(_feature(geometry, props, tolerance=0.015))
        states_fc = {
            "type": "FeatureCollection",
            "features": sorted(state_features, key=lambda f: f["properties"]["name"]),
        }
        states_out = out / "india-states.geojson"
        states_out.write_text(json.dumps(states_fc, separators=(",", ":")), encoding="utf-8")

        # 3. Neighbouring countries for context (India itself excluded; the SoI layer is drawn).
        world = json.loads(neighbors_path.read_text(encoding="utf-8"))
        window = box(*CONTEXT_BBOX)
        neighbor_features: list[dict[str, Any]] = []
        for feature in world.get("features", []):
            if not feature.get("geometry"):
                continue
            props = feature.get("properties", {})
            admin = str(props.get("ADMIN") or props.get("NAME") or "")
            if admin.lower() == "india":
                continue
            geometry = shape(feature["geometry"])
            if not geometry.intersects(window):
                continue
            context = geometry.intersection(window)
            # Exclude Indian territory from Natural Earth neighbours to avoid double-coastline.
            try:
                context = context.difference(india_union)
            except Exception:  # pragma: no cover - defensive topology guard
                pass
            if context.is_empty:
                continue
            neighbor_features.append(
                _feature(
                    context,
                    {"name": admin, "iso": str(props.get("ISO_A3") or "")},
                    tolerance=0.03,
                )
            )
        neighbors_fc = {
            "type": "FeatureCollection",
            "features": sorted(neighbor_features, key=lambda f: f["properties"]["name"]),
        }
        neighbors_out = out / "neighbors.geojson"
        neighbors_out.write_text(json.dumps(neighbors_fc, separators=(",", ":")), encoding="utf-8")

        # 4. All countries at 1:110m for the globe and the carbon view. ISO_A3 is "-99" for a
        #    few Natural Earth entities (e.g. France, Norway); fall back to ADM0_A3 there.
        world_features: list[dict[str, Any]] = []
        for feature in world.get("features", []):
            if not feature.get("geometry"):
                continue
            props = feature.get("properties", {})
            geometry = shape(feature["geometry"])
            if geometry.is_empty or not geometry.is_valid:
                geometry = geometry.buffer(0)
            if geometry.is_empty:
                continue
            iso3 = str(props.get("ISO_A3") or "").strip()
            if not iso3 or iso3 == "-99":
                iso3 = str(props.get("ADM0_A3") or "").strip()
            iso2 = str(props.get("ISO_A2") or "").strip()
            world_features.append(
                _feature(
                    geometry,
                    {
                        "name": str(props.get("ADMIN") or props.get("NAME") or ""),
                        "iso3": iso3,
                        "iso2": "" if iso2 == "-99" else iso2,
                        "continent": str(props.get("CONTINENT") or ""),
                    },
                    tolerance=0.04,
                )
            )
        world_fc = {
            "type": "FeatureCollection",
            "features": sorted(
                world_features,
                key=lambda f: (f["properties"]["iso3"], f["properties"]["name"]),
            ),
        }
        world_out = out / "world-countries.geojson"
        world_out.write_text(json.dumps(world_fc, separators=(",", ":")), encoding="utf-8")

        summary = {
            "india": {"path": str(india_out), "bytes": india_out.stat().st_size, "features": 1},
            "states": {
                "path": str(states_out),
                "bytes": states_out.stat().st_size,
                "features": len(state_features),
            },
            "neighbors": {
                "path": str(neighbors_out),
                "bytes": neighbors_out.stat().st_size,
                "features": len(neighbor_features),
            },
            "world": {
                "path": str(world_out),
                "bytes": world_out.stat().st_size,
                "features": len(world_features),
            },
        }
        return summary
    finally:
        if owned:
            client.close()
