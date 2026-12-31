import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Ref,
} from 'react';
import {
  Map as MapLibreMap,
  setWorkerUrl,
  type PaddingOptions,
  type StyleSpecification,
} from 'maplibre-gl';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import {
  AmbientLight,
  DirectionalLight,
  LightingEffect,
  type Layer,
  type PickingInfo,
} from '@deck.gl/core';
import { ColumnLayer, PathLayer, ScatterplotLayer } from '@deck.gl/layers';
import { TripsLayer, type TripsLayerProps } from '@deck.gl/geo-layers';
import { MapLibreOverlay } from '@deck.gl/maplibre';
import type { AtlasData, City, Fire, LayerState, Mode } from '../data/types';
import { bandForPm25, NO_DATA_COLOR } from '../data/aqi';
import {
  buildStreamlines,
  firesUpToHour,
  loopTime,
  WindFieldSet,
  type BackTrajectory,
  type Streamline,
} from '../lib/wind';
import { formatCoords, formatIstTime } from '../lib/format';

setWorkerUrl(maplibreWorkerUrl);

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const SEA = '#08262B';
const PAPER = '#EAE2CF';
const VELVET = '#0B1B1A';
const COPPER_PATINA: [number, number, number, number] = [118, 222, 203, 242];

const INDIA_BOUNDS: [[number, number], [number, number]] = [
  [68.0, 7.4],
  [97.4, 35.6],
];

const VIEW_PADDING_DESKTOP: PaddingOptions = { top: 84, bottom: 124, left: 340, right: 424 };

const WIND_DURATION = 13; // hours along each streamline (14 steps of 2.4 h: timestamps 0..13)
const WIND_SPEED_UNITS_PER_SEC = 1.25;
const WIND_TRAIL = 4.4;
const TRAJ_SPEED = 4.2; // hours of plume travel per second
const TRAJ_TRAIL = 10;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function hexToRgb(hex: string): [number, number, number] {
  const value = hex.replace('#', '');
  return [
    parseInt(value.slice(0, 2), 16),
    parseInt(value.slice(2, 4), 16),
    parseInt(value.slice(4, 6), 16),
  ];
}

function colorForPm25(pm25: number | null): [number, number, number, number] {
  const band = bandForPm25(pm25);
  if (!band) {
    const rgb = hexToRgb(NO_DATA_COLOR);
    return [rgb[0], rgb[1], rgb[2], 255];
  }
  const rgb = hexToRgb(band.color);
  return [rgb[0], rgb[1], rgb[2], 255];
}

/** Extruded column height in metres. Deliberately exaggerated so a city reads from orbit. */
function columnHeight(value: number, intro: number): number {
  return intro * Math.max(3400, value * 1900);
}

function satelliteName(satellite: string): string {
  switch (satellite.toUpperCase()) {
    case 'N20':
    case 'NPP-20':
      return 'NOAA-20';
    case 'N21':
    case 'NPP-21':
      return 'NOAA-21';
    case 'SNPP':
      return 'Suomi NPP';
    default:
      return satellite;
  }
}

function graticule(): { type: 'FeatureCollection'; features: object[] } {
  const features: object[] = [];
  const [west, south, east, north] = [55, 0, 102, 40];
  for (let lon = 60; lon <= 100; lon += 5) {
    features.push({
      type: 'Feature',
      properties: {},
      geometry: {
        type: 'LineString',
        coordinates: Array.from({ length: 17 }, (_, i) => [lon, south + ((north - south) * i) / 16]),
      },
    });
  }
  for (let lat = 5; lat <= 35; lat += 5) {
    features.push({
      type: 'Feature',
      properties: {},
      geometry: {
        type: 'LineString',
        coordinates: Array.from({ length: 17 }, (_, i) => [west + ((east - west) * i) / 16, lat]),
      },
    });
  }
  return { type: 'FeatureCollection', features };
}

function geoUrl(name: string): string {
  return `${import.meta.env.BASE_URL}geo/${name}`;
}

function buildStyle(): StyleSpecification {
  const style = {
    version: 8,
    name: 'vayu-survey',
    sources: {
      graticule: { type: 'geojson', data: graticule() },
      neighbors: { type: 'geojson', data: geoUrl('neighbors.geojson') },
      india: { type: 'geojson', data: geoUrl('india.geojson') },
      states: { type: 'geojson', data: geoUrl('india-states.geojson') },
    },
    layers: [
      { id: 'sea', type: 'background', paint: { 'background-color': SEA } },
      {
        id: 'graticule',
        type: 'line',
        source: 'graticule',
        paint: { 'line-color': PAPER, 'line-opacity': 0.075, 'line-width': 0.6 },
      },
      {
        id: 'neighbors-fill',
        type: 'fill',
        source: 'neighbors',
        paint: { 'fill-color': '#1A3737', 'fill-opacity': 0.96 },
      },
      {
        id: 'neighbors-line',
        type: 'line',
        source: 'neighbors',
        paint: { 'line-color': '#3C5F5B', 'line-opacity': 0.55, 'line-width': 0.7 },
      },
      {
        id: 'india-fill',
        type: 'fill',
        source: 'india',
        paint: { 'fill-color': PAPER, 'fill-opacity': 1 },
      },
      {
        id: 'india-shade',
        type: 'line',
        source: 'india',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': '#6F6A5B',
          'line-opacity': 0.32,
          'line-width': 5,
          'line-blur': 4,
          'line-translate': [0, 2],
        },
      },
      {
        id: 'india-states',
        type: 'line',
        source: 'states',
        layout: { 'line-join': 'round' },
        paint: { 'line-color': VELVET, 'line-opacity': 0.24, 'line-width': 0.75 },
      },
      {
        id: 'india-outline',
        type: 'line',
        source: 'india',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': VELVET, 'line-opacity': 0.9, 'line-width': 1.35 },
      },
    ],
  };
  return style as unknown as StyleSpecification;
}

const LIGHTING = new LightingEffect({
  ambient: new AmbientLight({ color: [255, 248, 232], intensity: 1.25 }),
  sun: new DirectionalLight({
    color: [255, 240, 214],
    intensity: 1.7,
    direction: [-0.55, -0.75, -0.55],
  }),
});

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface MapSceneHandle {
  resetView(): void;
  flyToCity(city: City): void;
  fitTrajectory(trajectory: BackTrajectory, city: City): void;
  zoomBy(delta: number): void;
}

interface MapSceneProps {
  data: AtlasData;
  hourIdx: number;
  nowIdx: number;
  mode: Mode;
  displayValues: (number | null)[];
  selectedId: string;
  hoveredId: string | null;
  layers: LayerState;
  trajectory: BackTrajectory | null;
  originLabel: string | null;
  view3d: boolean;
  reduceMotion: boolean;
  onSelectCity(id: string): void;
  onHoverCity(id: string | null): void;
  onReady(): void;
  ref?: Ref<MapSceneHandle>;
}

interface CityDatum {
  city: City;
  value: number;
}

interface LabelItem {
  id: string;
  kind: 'city' | 'origin';
  priority: number;
  lon: number;
  lat: number;
  alt: number;
  name: string;
  value?: string;
  color?: string;
}

type HoverState =
  | { kind: 'city'; city: City; value: number | null; x: number; y: number }
  | { kind: 'fire'; fire: Fire; x: number; y: number };

interface DebugWindow {
  __VAYU_DEBUG__?: Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export function MapScene({
  data,
  hourIdx,
  nowIdx,
  mode,
  displayValues,
  selectedId,
  hoveredId,
  layers,
  trajectory,
  originLabel,
  view3d,
  reduceMotion,
  onSelectCity,
  onHoverCity,
  onReady,
  ref,
}: MapSceneProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const labelLayerRef = useRef<HTMLDivElement>(null);
  const labelEls = useRef(new Map<string, HTMLDivElement>());
  const mapRef = useRef<MapLibreMap | null>(null);
  const overlayRef = useRef<MapLibreOverlay | null>(null);
  const layersRef = useRef<Layer[]>([]);
  const labelItemsRef = useRef<LabelItem[]>([]);
  const trajectoryRef = useRef<BackTrajectory | null>(null);
  const clockRef = useRef(0);
  const hoveredRef = useRef<string | null>(null);
  const view3dRef = useRef(view3d);
  const readyRef = useRef(false);
  const onReadyRef = useRef(onReady);
  const onSelectRef = useRef(onSelectCity);
  const onHoverRef = useRef(onHoverCity);

  const [ready, setReady] = useState(false);
  const [intro, setIntro] = useState(0);
  const [hover, setHover] = useState<HoverState | null>(null);
  const [cursor, setCursor] = useState({ lat: 0, lon: 0 });

  view3dRef.current = view3d;
  onReadyRef.current = onReady;

  // Stable wind-field + precomputed geometry ---------------------------------

  const fields = useMemo(() => new WindFieldSet(data.cities), [data.cities]);

  const fireData = useMemo(() => {
    const visible = layers.fires && mode !== 'forecast';
    if (!visible) return [] as Fire[];
    const validIso = data.meta.hours[hourIdx];
    const windowHours = mode === 'origins' ? 36 : 24;
    return firesUpToHour(data.fires, validIso, windowHours);
  }, [data.fires, data.meta.hours, hourIdx, layers.fires, mode]);

  const streamlines = useMemo<Streamline[]>(() => {
    if (!layers.wind) return [];
    return buildStreamlines(fields, data.windSeeds, hourIdx, {
      steps: 14,
      stepHours: 2.4,
      steering: 1.6,
    });
  }, [fields, data.windSeeds, hourIdx, layers.wind]);

  const showTrajectory = Boolean(layers.trajectory && mode !== 'forecast' && trajectory);

  useEffect(() => {
    trajectoryRef.current = trajectory;
  }, [trajectory]);

  // --- Camera -------------------------------------------------------------

  const paddingFor = useCallback((): PaddingOptions => {
    const width = rootRef.current?.clientWidth ?? 1440;
    const height = rootRef.current?.clientHeight ?? 900;
    if (width <= 1100) {
      return { top: 96, bottom: Math.round(Math.max(300, height * 0.46)), left: 22, right: 22 };
    }
    return VIEW_PADDING_DESKTOP;
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      resetView() {
        const map = mapRef.current;
        if (!map) return;
        map.fitBounds(INDIA_BOUNDS, {
          padding: paddingFor(),
          pitch: view3dRef.current ? 46 : 0,
          bearing: view3dRef.current ? -9 : 0,
          duration: 1100,
          maxZoom: 5.4,
        });
      },
      flyToCity(city: City) {
        const map = mapRef.current;
        if (!map) return;
        map.flyTo({
          center: [city.lon, city.lat],
          zoom: Math.max(map.getZoom(), 6.15),
          padding: paddingFor(),
          pitch: view3dRef.current ? 48 : 0,
          bearing: view3dRef.current ? -7 : 0,
          speed: 0.9,
          curve: 1.35,
          duration: 1100,
        });
      },
      fitTrajectory(traj: BackTrajectory, city: City) {
        const map = mapRef.current;
        if (!map) return;
        let west = city.lon;
        let east = city.lon;
        let south = city.lat;
        let north = city.lat;
        for (const [lon, lat] of traj.path) {
          west = Math.min(west, lon);
          east = Math.max(east, lon);
          south = Math.min(south, lat);
          north = Math.max(north, lat);
        }
        const midLon = (west + east) / 2;
        const midLat = (south + north) / 2;
        const halfLon = Math.max(1.6, ((east - west) * 1.22) / 2);
        const halfLat = Math.max(1.25, ((north - south) * 1.22) / 2);
        map.fitBounds(
          [
            [midLon - halfLon, midLat - halfLat],
            [midLon + halfLon, midLat + halfLat],
          ],
          {
            padding: paddingFor(),
            pitch: view3dRef.current ? 42 : 0,
            bearing: view3dRef.current ? -8 : 0,
            duration: 1200,
            maxZoom: 6.2,
          },
        );
      },
      zoomBy(delta: number) {
        const map = mapRef.current;
        if (!map) return;
        map.easeTo({ zoom: map.getZoom() + delta, duration: 320 });
      },
    }),
    [paddingFor],
  );

  // --- Map + deck lifecycle ------------------------------------------------

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let cancelled = false;

    const map = new MapLibreMap({
      container,
      style: buildStyle(),
      center: [82.2, 22.3],
      zoom: 4.45,
      pitch: view3dRef.current ? 46 : 0,
      bearing: view3dRef.current ? -9 : 0,
      minZoom: 3.2,
      maxZoom: 11,
      maxPitch: 62,
      attributionControl: false,
      fadeDuration: 0,
      renderWorldCopies: false,
    });
    mapRef.current = map;

    map.on('mousemove', (event) => {
      const { lat, lng } = event.lngLat;
      setCursor((prev) =>
        Math.abs(prev.lat - lat) < 0.01 && Math.abs(prev.lon - lng) < 0.01
          ? prev
          : { lat, lon: lng },
      );
    });

    map.on('load', () => {
      if (cancelled) return;
      map.fitBounds(INDIA_BOUNDS, {
        padding: paddingFor(),
        pitch: view3dRef.current ? 46 : 0,
        bearing: view3dRef.current ? -9 : 0,
        duration: 0,
        maxZoom: 5.4,
      });

      const handleHover = (info: PickingInfo) => {
        const id = info.layer?.id;
        if (id === 'city-columns' && info.object) {
          const datum = info.object as CityDatum;
          setHover({ kind: 'city', city: datum.city, value: datum.value, x: info.x, y: info.y });
          if (hoveredRef.current !== datum.city.id) {
            hoveredRef.current = datum.city.id;
            onHoverRef.current(datum.city.id);
          }
          return;
        }
        if (id === 'fire-cores' && info.object) {
          setHover({ kind: 'fire', fire: info.object as Fire, x: info.x, y: info.y });
        } else {
          setHover(null);
        }
        if (hoveredRef.current !== null) {
          hoveredRef.current = null;
          onHoverRef.current(null);
        }
      };

      const handleClick = (info: PickingInfo) => {
        if (info.layer?.id === 'city-columns' && info.object) {
          onSelectRef.current((info.object as CityDatum).city.id);
        }
      };

      const overlay = new MapLibreOverlay({
        interleaved: false,
        layers: layersRef.current,
        effects: [LIGHTING],
        onHover: handleHover,
        onClick: handleClick,
        getCursor: ({ isDragging, isHovering }) =>
          isDragging ? 'grabbing' : isHovering ? 'pointer' : 'grab',
      });
      map.addControl(overlay);
      overlayRef.current = overlay;
      readyRef.current = true;
      clockRef.current = performance.now();
      setReady(true);
      onReadyRef.current();
    });

    map.on('error', (event) => {
      // Asset failures are surfaced in the console but should not crash the atlas.
      console.warn('[vayu] map warning', event.error?.message ?? event);
    });

    return () => {
      cancelled = true;
      readyRef.current = false;
      const overlay = overlayRef.current;
      overlayRef.current = null;
      mapRef.current = null;
      setReady(false);
      try {
        overlay?.finalize();
      } catch {
        /* the map owns cleanup */
      }
      map.remove();
    };
    // Map is created once; refs mirror changing callbacks and camera settings.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep overlay callbacks fresh without rebuilding the map.
  useEffect(() => {
    onSelectRef.current = onSelectCity;
    onHoverRef.current = onHoverCity;
  }, [onSelectCity, onHoverCity]);

  // Pitch / bearing ease when the 3D toggle changes (skip the initial mount).
  const firstView = useRef(true);
  useEffect(() => {
    if (firstView.current) {
      firstView.current = false;
      return;
    }
    const map = mapRef.current;
    if (!map) return;
    map.easeTo({
      pitch: view3d ? 46 : 0,
      bearing: view3d ? -9 : 0,
      duration: reduceMotion ? 0 : 850,
    });
  }, [view3d, reduceMotion]);

  // --- Column intro sweep ---------------------------------------------------

  useEffect(() => {
    if (!ready) return;
    if (reduceMotion) {
      setIntro(1);
      return;
    }
    let raf = 0;
    const start = performance.now();
    const DURATION = 1250;
    const step = (nowMs: number) => {
      const t = Math.min(1, (nowMs - start) / DURATION);
      setIntro(1 - Math.pow(1 - t, 3));
      if (t < 1) raf = requestAnimationFrame(step);
    };
    setIntro(0);
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [ready, reduceMotion]);

  // --- Layer construction ---------------------------------------------------

  const cityData = useMemo<CityDatum[]>(() => {
    const rows: CityDatum[] = [];
    data.cities.forEach((city, index) => {
      const value = displayValues[index];
      if (value !== null && value !== undefined && Number.isFinite(value)) {
        rows.push({ city, value });
      }
    });
    return rows;
  }, [data.cities, displayValues]);

  const selected = useMemo(
    () => data.cities.find((city) => city.id === selectedId) ?? null,
    [data.cities, selectedId],
  );
  const hovered = useMemo(
    () => (hoveredId ? (data.cities.find((city) => city.id === hoveredId) ?? null) : null),
    [data.cities, hoveredId],
  );

  const staticWindLayers = useMemo<Layer[]>(() => {
    if (streamlines.length === 0) return [];
    if (reduceMotion) {
      return [
        new PathLayer<Streamline>({
          id: 'wind-streamlines',
          data: streamlines,
          getPath: (d) => d.path,
          getColor: COPPER_PATINA,
          getWidth: 1.9,
          widthUnits: 'pixels',
          capRounded: true,
          jointRounded: true,
          pickable: false,
        }),
      ];
    }
    return [
      new TripsLayer<Streamline>({
        id: 'wind-streamlines',
        data: streamlines,
        getPath: (d) => d.path,
        getTimestamps: (d) => d.timestamps,
        getColor: COPPER_PATINA,
        getWidth: 2.2,
        widthUnits: 'pixels',
        capRounded: true,
        jointRounded: true,
        fadeTrail: true,
        trailLength: WIND_TRAIL,
        currentTime: 0,
        pickable: false,
      }),
    ];
  }, [streamlines, reduceMotion]);

  const fireLayers = useMemo<Layer[]>(() => {
    if (fireData.length === 0) return [];
    return [
      new ScatterplotLayer<Fire>({
        id: 'fire-halos',
        data: fireData,
        getPosition: (d) => [d.lon, d.lat],
        radiusUnits: 'meters',
        getRadius: (d) => 12000 + d.frp * 300,
        radiusMinPixels: 2.2,
        radiusMaxPixels: 15,
        getFillColor: [255, 82, 34, 32],
        pickable: false,
        stroked: false,
      }),
      new ScatterplotLayer<Fire>({
        id: 'fire-cores',
        data: fireData,
        getPosition: (d) => [d.lon, d.lat],
        radiusUnits: 'meters',
        getRadius: (d) => 3600 + d.frp * 72,
        radiusMinPixels: 1.6,
        radiusMaxPixels: 5.2,
        getFillColor: [255, 86, 38, 255],
        pickable: true,
        stroked: false,
      }),
    ];
  }, [fireData]);

  const trajectoryLayers = useMemo<Layer[]>(() => {
    if (!showTrajectory || !trajectory) return [];
    const item = trajectory;
    const layersOut: Layer[] = [
      new PathLayer<BackTrajectory>({
        id: 'trajectory-track',
        data: [item],
        getPath: (d) => d.path,
        getColor: [255, 138, 92, 110],
        getWidth: 1.7,
        widthUnits: 'pixels',
        capRounded: true,
        jointRounded: true,
        pickable: false,
      }),
      new ScatterplotLayer<{ lng: number; lat: number }>({
        id: 'trajectory-origin',
        data: [{ lng: item.origin[1], lat: item.origin[0] }],
        getPosition: (d) => [d.lng, d.lat],
        radiusUnits: 'meters',
        getRadius: 25000,
        radiusMinPixels: 5,
        radiusMaxPixels: 9,
        getFillColor: [255, 77, 31, 255],
        stroked: true,
        filled: true,
        getLineColor: [255, 236, 214, 230],
        lineWidthUnits: 'pixels',
        getLineWidth: 1.5,
        pickable: false,
      }),
    ];
    if (!reduceMotion) {
      layersOut.push(
        new TripsLayer<BackTrajectory>({
          id: 'trajectory-plume',
          data: [item],
          getPath: (d) => d.path,
          getTimestamps: (d) => d.timestamps,
          getColor: [255, 86, 36, 255],
          getWidth: 3.4,
          widthUnits: 'pixels',
          capRounded: true,
          jointRounded: true,
          fadeTrail: true,
          trailLength: TRAJ_TRAIL,
          currentTime: 0,
          pickable: false,
        }),
      );
    }
    return layersOut;
  }, [showTrajectory, trajectory, reduceMotion]);

  const showColumns = layers.columns;

  const builtLayers = useMemo<Layer[]>(() => {
    const out: Layer[] = [];

    if (showColumns) {
      // Ground plinths keep columns anchored on the paper map.
      out.push(
        new ScatterplotLayer<CityDatum>({
          id: 'city-plinths',
          data: cityData,
          getPosition: (d) => [d.city.lon, d.city.lat],
          radiusUnits: 'meters',
          getRadius: 17500,
          radiusMinPixels: 3.5,
          radiusMaxPixels: 11,
          getFillColor: [11, 27, 26, 58],
          pickable: false,
          stroked: false,
        }),
      );
    }

    out.push(...staticWindLayers);
    out.push(...fireLayers);

    if (showColumns) {
      out.push(
        new ColumnLayer<CityDatum>({
          id: 'city-columns',
          data: cityData,
          diskResolution: 22,
          radius: 16000,
          extruded: true,
          pickable: true,
          autoHighlight: true,
          highlightColor: [255, 247, 228, 70],
          getPosition: (d) => [d.city.lon, d.city.lat],
          getElevation: (d) => columnHeight(d.value, intro),
          getFillColor: (d) => colorForPm25(d.value),
          material: {
            ambient: 0.55,
            diffuse: 0.72,
            shininess: 22,
            specularColor: [64, 54, 38],
          },
          updateTriggers: {
            getElevation: [intro],
          },
        }),
      );
    }

    if (showColumns && selected) {
      out.push(
        new ScatterplotLayer<City>({
          id: 'city-selected-ring',
          data: [selected],
          getPosition: (d) => [d.lon, d.lat],
          radiusUnits: 'meters',
          getRadius: 32000,
          stroked: true,
          filled: false,
          getLineColor: [255, 84, 40, 255],
          lineWidthUnits: 'pixels',
          getLineWidth: 2.2,
          lineWidthMinPixels: 2,
          pickable: false,
        }),
      );
    }
    if (showColumns && hovered && hovered.id !== selectedId) {
      out.push(
        new ScatterplotLayer<City>({
          id: 'city-hover-ring',
          data: [hovered],
          getPosition: (d) => [d.lon, d.lat],
          radiusUnits: 'meters',
          getRadius: 26000,
          stroked: true,
          filled: false,
          getLineColor: [11, 27, 26, 210],
          lineWidthUnits: 'pixels',
          getLineWidth: 1.5,
          lineWidthMinPixels: 1.5,
          pickable: false,
        }),
      );
    }

    out.push(...trajectoryLayers);
    return out;
  }, [
    cityData,
    staticWindLayers,
    fireLayers,
    trajectoryLayers,
    intro,
    selected,
    hovered,
    selectedId,
    showColumns,
  ]);

  // Push layers to deck.
  useEffect(() => {
    layersRef.current = builtLayers;
    if (!ready || !overlayRef.current) return;
    overlayRef.current.setProps({ layers: builtLayers });
  }, [builtLayers, ready]);

  const hasTrips = useMemo(
    () =>
      builtLayers.some(
        (layer) => layer.id === 'wind-streamlines' || layer.id === 'trajectory-plume',
      ) && !reduceMotion,
    [builtLayers, reduceMotion],
  );

  // Comet animation clock.
  useEffect(() => {
    if (!ready || !hasTrips) return;
    let raf = 0;
    const tick = (nowMs: number) => {
      raf = requestAnimationFrame(tick);
      const overlay = overlayRef.current;
      if (!overlay) return;
      const elapsed = Math.max(0, (nowMs - clockRef.current) / 1000);
      const windTime = loopTime(elapsed, WIND_DURATION, WIND_SPEED_UNITS_PER_SEC, WIND_TRAIL);
      const trajHours = trajectoryRef.current?.hours ?? 48;
      const trajTime = loopTime(elapsed, trajHours, TRAJ_SPEED, TRAJ_TRAIL);
      const next = layersRef.current.map((layer) => {
        if (layer.id === 'wind-streamlines') {
          const props: Partial<TripsLayerProps<Streamline>> = {
            currentTime: windTime,
            trailLength: WIND_TRAIL,
          };
          return layer.clone(props as Parameters<Layer['clone']>[0]);
        }
        if (layer.id === 'trajectory-plume') {
          const props: Partial<TripsLayerProps<BackTrajectory>> = {
            currentTime: trajTime,
            trailLength: TRAJ_TRAIL,
          };
          return layer.clone(props as Parameters<Layer['clone']>[0]);
        }
        return layer;
      });
      overlay.setProps({ layers: next });
      const debug = (window as unknown as DebugWindow).__VAYU_DEBUG__;
      if (debug) {
        debug.windTime = windTime;
        debug.trajTime = trajTime;
        debug.frames = ((debug.frames as number) ?? 0) + 1;
        debug.windCtor = next.find((layer) => layer.id === 'wind-streamlines')?.constructor?.name ?? null;
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [ready, hasTrips]);

  // --- Label data -----------------------------------------------------------

  const labelItems = useMemo<LabelItem[]>(() => {
    const items: LabelItem[] = [];
    const seen = new Set<string>();

    if (showTrajectory && trajectory) {
      items.push({
        id: '__origin',
        kind: 'origin',
        priority: 3,
        lon: trajectory.origin[1],
        lat: trajectory.origin[0],
        alt: 0,
        name: originLabel ?? 'Earlier position',
      });
    }

    const valid = showColumns
      ? cityData
          .filter((d) => d.value > 0)
          .slice()
          .sort((a, b) => b.value - a.value)
      : [];
    const add = (datum: CityDatum, priority: number) => {
      if (seen.has(datum.city.id)) return;
      seen.add(datum.city.id);
      const band = bandForPm25(datum.value);
      items.push({
        id: datum.city.id,
        kind: 'city',
        priority,
        lon: datum.city.lon,
        lat: datum.city.lat,
        alt: columnHeight(datum.value, intro) + 30,
        name: datum.city.name,
        value: String(Math.round(datum.value)),
        color: band?.color ?? NO_DATA_COLOR,
      });
    };

    if (showColumns && selected) {
      const datum = cityData.find((d) => d.city.id === selected.id);
      if (datum) add(datum, 2);
    }
    if (showColumns && hovered) {
      const datum = cityData.find((d) => d.city.id === hovered.id);
      if (datum) add(datum, 1);
    }
    valid.slice(0, 6).forEach((datum) => add(datum, 0));

    return items.sort((a, b) => b.priority - a.priority);
  }, [cityData, showColumns, showTrajectory, trajectory, originLabel, intro, selected, hovered]);

  labelItemsRef.current = labelItems;

  // --- Label projection ------------------------------------------------------

  const positionLabels = useCallback(() => {
    const overlay = overlayRef.current;
    const viewport = overlay?.getViewports()[0];
    const layerEl = labelLayerRef.current;
    if (!viewport || !layerEl) return;
    const width = layerEl.clientWidth;
    const height = layerEl.clientHeight;
    const placed: Array<[number, number, number, number]> = [];

    for (const item of labelItemsRef.current) {
      const el = labelEls.current.get(item.id);
      if (!el) continue;
      const [x, y] = viewport.project([item.lon, item.lat, item.alt]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        el.style.display = 'none';
        continue;
      }
      const isOrigin = item.kind === 'origin';
      const boxW = isOrigin ? Math.max(140, item.name.length * 6.4 + 28) : 122;
      const boxH = isOrigin ? 22 : 25;
      const left = x - boxW / 2;
      const top = isOrigin ? y + 10 : y - boxH - 6;
      if (x < -40 || x > width + 40 || y < -40 || y > height + 40) {
        el.style.display = 'none';
        continue;
      }
      const rect: [number, number, number, number] = [left - 3, top - 2, boxW + 6, boxH + 4];
      const collides = placed.some(
        (p) =>
          rect[0] < p[0] + p[2] &&
          rect[0] + rect[2] > p[0] &&
          rect[1] < p[1] + p[3] &&
          rect[1] + rect[3] > p[1],
      );
      if (collides && item.priority < 2) {
        el.style.display = 'none';
        continue;
      }
      placed.push(rect);
      el.style.display = '';
      el.style.transform = isOrigin
        ? `translate3d(${x.toFixed(1)}px, ${(y + 12).toFixed(1)}px, 0) translate(-50%, 0)`
        : `translate3d(${x.toFixed(1)}px, ${(y - 8).toFixed(1)}px, 0) translate(-50%, -100%)`;
    }
  }, []);

  useLayoutEffect(() => {
    positionLabels();
  }, [labelItems, ready, mode, positionLabels]);

  // Re-project on camera movement and container resize, batched per frame.
  useEffect(() => {
    const map = mapRef.current;
    const root = rootRef.current;
    if (!ready || !map || !root) return;
    let raf = 0;
    const schedule = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        positionLabels();
      });
    };
    map.on('move', schedule);
    map.on('resize', schedule);
    const observer = new ResizeObserver(schedule);
    observer.observe(root);
    schedule();
    return () => {
      if (raf) cancelAnimationFrame(raf);
      map.off('move', schedule);
      map.off('resize', schedule);
      observer.disconnect();
    };
  }, [ready, positionLabels]);

  // Debug surface for automated checks.
  useEffect(() => {
    const w = window as unknown as DebugWindow;
    w.__VAYU_DEBUG__ = {
      ...(w.__VAYU_DEBUG__ ?? {}),
      ready,
      view: 'map',
      layerIds: builtLayers.map((layer) => layer.id),
      hourIdx,
      nowIdx,
      mode,
      selectedId,
      streamlines: streamlines.length,
      windSpanDeg: streamlines[0]
        ? Math.hypot(
            streamlines[0].path[streamlines[0].path.length - 1][1] - streamlines[0].path[0][1],
            (streamlines[0].path[streamlines[0].path.length - 1][0] - streamlines[0].path[0][0]) * 0.92,
          )
        : 0,
      windTs: streamlines[0]?.timestamps.join(','),
      fires: fireData.length,
      trajectoryVisible: showTrajectory,
    };
  }, [ready, builtLayers, hourIdx, nowIdx, mode, selectedId, streamlines.length, fireData.length, showTrajectory]);

  const setLabelRef = useCallback((id: string) => {
    return (el: HTMLDivElement | null) => {
      if (el) labelEls.current.set(id, el);
      else labelEls.current.delete(id);
    };
  }, []);

  const rootWidth = rootRef.current?.clientWidth ?? 1440;
  const tooltipLeft = hover ? Math.min(hover.x + 18, Math.max(12, rootWidth - 260)) : 0;

  return (
    <div
      className="map-scene"
      ref={rootRef}
      role="region"
      aria-label="Interactive 3D map of India showing city PM2.5 columns, satellite fire detections and wind"
    >
      <div className="map-canvas" ref={containerRef} />
      <div className="map-vignette" aria-hidden="true" />

      <div className="map-label-layer" ref={labelLayerRef} aria-hidden="true">
        {labelItems.map((item) =>
          item.kind === 'origin' ? (
            <div
              key={item.id}
              className="map-label map-label--origin"
              ref={setLabelRef(item.id)}
            >
              <span className="map-label__dot" />
              <span>{item.name}</span>
            </div>
          ) : (
            <div key={item.id} className="map-label" ref={setLabelRef(item.id)}>
              <span className="map-label__bar" style={{ background: item.color }} />
              <span className="map-label__name">{item.name}</span>
              <span className="map-label__value">{item.value}</span>
            </div>
          ),
        )}
      </div>

      {hover && (
        <div
          className="map-tooltip"
          style={{ left: tooltipLeft, top: Math.max(64, hover.y + 18) }}
          role="status"
        >
          {hover.kind === 'city' ? (
            <>
              <p className="map-tooltip__title">{hover.city.name}</p>
              <p className="map-tooltip__value">
                {hover.value === null ? 'No reading' : Math.round(hover.value)}
                <span> µg/m³ PM2.5</span>
              </p>
              <p className="map-tooltip__meta">
                {bandForPm25(hover.value)?.label ?? 'No data'} · {hover.city.state}
              </p>
            </>
          ) : (
            <>
              <p className="map-tooltip__title">Fire detection</p>
              <p className="map-tooltip__value">
                {Math.round(hover.fire.frp)}
                <span> MW fire radiative power</span>
              </p>
              <p className="map-tooltip__meta">
                {satelliteName(hover.fire.satellite)} · {hover.fire.confidence} confidence
              </p>
              <p className="map-tooltip__meta">
                {formatIstTime(hover.fire.acquiredAt)} IST · {formatCoords(hover.fire.lat, hover.fire.lon)}
              </p>
            </>
          )}
        </div>
      )}

      <div className="map-readout" aria-hidden="true">
        <span className="map-readout__label">Pointer</span>
        <span className="map-readout__value">{formatCoords(cursor.lat, cursor.lon)}</span>
      </div>

      <p className="map-credit">
        Boundaries: Survey of India via DataMeet · Air &amp; weather: Open-Meteo / CAMS · Fires: NASA FIRMS ·
        Trajectories are kinematic screening estimates
      </p>
    </div>
  );
}

