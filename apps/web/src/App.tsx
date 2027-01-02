import {
  Component,
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { loadAtlasData, type LoadedData } from './data/loadData';
import type { AtlasData, LayerState, Mode } from './data/types';
import {
  POLLUTANT_BY_KEY,
  backgroundAtHour,
  bandForPollutant,
  formatPollutantValue,
  medianOf,
  type PollutantKey,
} from './data/pollutants';
import {
  carbonCap,
  findCountry,
  formatCarbon,
  loadCarbon,
  type CarbonData,
  type CarbonMeasure,
} from './data/carbon';
import { clamp, compass16, compassName, isEditableTarget } from './lib/format';
import { useInterpolatedValues, useMediaQuery, usePrefersReducedMotion } from './lib/hooks';
import {
  backTrajectory,
  buildStreamlines,
  firesUpToHour,
  summariseTrajectory,
  upwindFires,
  WindFieldSet,
  type TrajectorySummary,
  type UpwindFire,
} from './lib/wind';
import { MapScene, type MapSceneHandle } from './components/MapScene';
import { TopBar, VayuMark } from './components/TopBar';
import { LeftPanel, type LensKey } from './components/LeftPanel';
import { FieldCard } from './components/FieldCard';
import { CountryCard } from './components/CountryCard';
import { Timeline } from './components/Timeline';
import { SearchPalette } from './components/SearchPalette';
import { AboutModal } from './components/AboutModal';
import { MapToolbar, type AtlasView } from './components/MapToolbar';
import { CobeGlyph } from './components/CobeGlyph';

const GlobeScene = lazy(() => import('./globe/GlobeScene'));

class GlobeBoundary extends Component<
  { children: ReactNode; onError(): void },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch() {
    this.props.onError();
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

type LoadState =
  | { status: 'loading' }
  | { status: 'ready'; loaded: LoadedData }
  | { status: 'error'; message: string };

type CameraKind = 'none' | 'reset' | 'city' | 'trajectory';

interface CameraRequest {
  seq: number;
  kind: CameraKind;
  cityId?: string;
  hour?: number;
}

const MODE_NAMES: Record<Mode, string> = {
  atlas: 'Atlas',
  forecast: 'Forecast',
  origins: 'Origins',
};

function useModeRanges(data: AtlasData) {
  const nowIdx = data.meta.nowIndex;
  const last = data.meta.hours.length - 1;
  return useMemo(
    () => ({
      atlas: [Math.max(0, nowIdx - 24), Math.min(last, nowIdx + 24)] as [number, number],
      forecast: [Math.max(0, nowIdx), Math.min(last, nowIdx + 72)] as [number, number],
      origins: [Math.max(0, nowIdx - 48), Math.min(last, nowIdx)] as [number, number],
    }),
    [nowIdx, last],
  );
}

export default function App() {
  const [state, setState] = useState<LoadState>({ status: 'loading' });

  useEffect(() => {
    const controller = new AbortController();
    let alive = true;
    loadAtlasData(controller.signal)
      .then((loaded) => {
        if (alive) setState({ status: 'ready', loaded });
      })
      .catch((error: unknown) => {
        if (!alive || controller.signal.aborted) return;
        setState({
          status: 'error',
          message: error instanceof Error ? error.message : 'The atlas could not be loaded.',
        });
      });
    return () => {
      alive = false;
      controller.abort();
    };
  }, []);

  if (state.status === 'loading') return <BootScreen />;
  if (state.status === 'error') return <ErrorScreen message={state.message} />;
  return <AtlasView loaded={state.loaded} />;
}

function BootScreen() {
  return (
    <div className="boot" role="status" aria-live="polite">
      <div className="boot__grid" aria-hidden="true" />
      <div className="boot__inner">
        <CobeGlyph size={64} />
        <p className="boot__word">VAYU</p>
        <p className="boot__deva" lang="hi">वायु</p>
        <p className="boot__copy">Reading the wind, the smoke and the air over India and the world…</p>
        <div className="boot__bar" aria-hidden="true">
          <span />
        </div>
      </div>
    </div>
  );
}

function ErrorScreen({ message }: { message: string }) {
  return (
    <div className="boot boot--error" role="alert">
      <div className="boot__grid" aria-hidden="true" />
      <div className="boot__inner">
        <VayuMark size={46} />
        <p className="boot__word">VAYU</p>
        <h1 className="boot__error-title">The atlas could not read its data</h1>
        <p className="boot__copy">{message}</p>
        <button type="button" className="btn btn--light" onClick={() => window.location.reload()}>
          Try again
        </button>
      </div>
    </div>
  );
}

function AtlasView({ loaded }: { loaded: LoadedData }) {
  const { data, origin, warning } = loaded;
  const { meta, fires } = data;
  const { hours, nowIndex: nowIdx } = meta;
  const ranges = useModeRanges(data);
  const reduceMotion = usePrefersReducedMotion();
  const isMobile = useMediaQuery('(max-width: 1100px)');

  const indiaCities = useMemo(
    () => data.cities.filter((city) => (city.scope ?? 'india') === 'india'),
    [data.cities],
  );
  const indiaData = useMemo(() => ({ ...data, cities: indiaCities }), [data, indiaCities]);
  const cities = indiaCities;

  const [view, setView] = useState<AtlasView>('globe');
  const [globeFailed, setGlobeFailed] = useState(false);
  const [globeReady, setGlobeReady] = useState(false);
  const [globeKey, setGlobeKey] = useState(0);
  const effectiveView: AtlasView = globeFailed ? 'map' : view;

  const [mode, setMode] = useState<Mode>('atlas');
  const [pollutant, setPollutant] = useState<PollutantKey>('pm25');
  const [lens, setLens] = useState<LensKey>('air');
  const [carbon, setCarbon] = useState<CarbonData | null>(null);
  const [carbonFailed, setCarbonFailed] = useState(false);
  const [carbonCountry, setCarbonCountry] = useState<string>('IND');
  const [carbonMeasure, setCarbonMeasure] = useState<CarbonMeasure>('total');
  const [hourIdx, setHourIdx] = useState(nowIdx);
  const [selectedId, setSelectedId] = useState<string>(() => {
    const worst = data.national.worstCityId;
    return worst && cities.some((city) => city.id === worst) ? worst : cities[0].id;
  });
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [layers, setLayers] = useState<LayerState>({
    columns: true,
    fires: true,
    wind: true,
    trajectory: false,
  });
  const [playing, setPlaying] = useState(false);
  const [view3d, setView3d] = useState(true);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [citiesOpen, setCitiesOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [mapReady, setMapReady] = useState(false);
  const [camera, setCamera] = useState<CameraRequest>({ seq: 0, kind: 'none' });
  const [announcement, setAnnouncement] = useState('');
  const mapHandle = useRef<MapSceneHandle>(null);

  const [rangeStart, rangeEnd] = ranges[mode];
  const validIso = hours[clamp(hourIdx, 0, hours.length - 1)];

  // --- Carbon lens data (loaded on first mount, static OWID export) ---------

  useEffect(() => {
    let alive = true;
    const controller = new AbortController();
    loadCarbon(controller.signal)
      .then((payload) => {
        if (alive) setCarbon(payload);
      })
      .catch((error: unknown) => {
        if (!alive) return;
        if (error instanceof DOMException && error.name === 'AbortError') return;
        setCarbonFailed(true);
      });
    return () => {
      alive = false;
      controller.abort();
    };
  }, []);

  // --- Derived data ---------------------------------------------------------

  const selectedCity = useMemo(
    () => cities.find((city) => city.id === selectedId) ?? cities[0],
    [cities, selectedId],
  );

  const fields = useMemo(() => new WindFieldSet(cities), [cities]);

  const pollutantDef = POLLUTANT_BY_KEY[pollutant];
  const background = useMemo(
    () =>
      pollutantDef.encoding === 'background'
        ? backgroundAtHour(data.cities, pollutant, hourIdx)
        : null,
    [data.cities, pollutantDef.encoding, pollutant, hourIdx],
  );
  const pm25AtHour = useMemo(
    () => cities.map((city) => city.series.pm25[hourIdx] ?? null),
    [cities, hourIdx],
  );
  const displayValues = useInterpolatedValues(pm25AtHour, 420, !reduceMotion);

  const showTrajectory = layers.trajectory && mode !== 'forecast';
  const trajectory = useMemo(() => {
    if (mode === 'forecast') return null;
    return backTrajectory(fields, selectedCity.lat, selectedCity.lon, hourIdx, {
      hours: 48,
      stepMinutes: 30,
      steering: 0.6,
    });
  }, [fields, selectedCity, hourIdx, mode]);

  const trajectorySummary = useMemo<TrajectorySummary | null>(
    () =>
      trajectory
        ? summariseTrajectory(selectedCity.lat, selectedCity.lon, trajectory, compassName)
        : null,
    [trajectory, selectedCity],
  );

  const originLabel = useMemo(() => {
    if (!trajectory || !trajectorySummary) return null;
    return `48 h earlier · ≈${Math.round(trajectorySummary.netKm)} km ${compass16(trajectorySummary.compassDeg)}`;
  }, [trajectory, trajectorySummary]);

  const firesRecent = useMemo(
    () => (mode === 'forecast' ? [] : firesUpToHour(fires, validIso, 24)),
    [fires, validIso, mode],
  );
  const windSpeedNow = selectedCity.series.windSpeed[hourIdx] ?? null;
  const windDirNow = selectedCity.series.windDir[hourIdx] ?? null;
  const windCalm = windSpeedNow == null || windSpeedNow < 0.5;
  const upwind = useMemo<UpwindFire[]>(() => {
    if (mode === 'forecast' || windCalm || windDirNow == null) return [];
    return upwindFires(selectedCity.lat, selectedCity.lon, windDirNow, firesRecent, {
      maxKm: 600,
      coneDeg: 50,
    }).slice(0, 4);
  }, [mode, windCalm, windDirNow, selectedCity, firesRecent]);

  const mapLayers = useMemo<LayerState>(
    () => ({
      columns: layers.columns,
      fires: layers.fires && mode !== 'forecast',
      wind: layers.wind,
      trajectory: showTrajectory && trajectory != null,
    }),
    [layers.columns, layers.fires, layers.wind, mode, showTrajectory, trajectory],
  );

  // --- Globe marks (Day 6) --------------------------------------------------
  // The globe mirrors the MapLibre layer semantics: forecast hides fires and
  // trajectory; layer toggles show/hide the matching marks.
  const globeFires = useMemo(() => {
    if (!mapLayers.fires) return [] as typeof fires;
    return firesUpToHour(fires, validIso, mode === 'origins' ? 36 : 24);
  }, [fires, validIso, mapLayers.fires, mode]);
  const globeStreamlines = useMemo(() => {
    if (!mapLayers.wind) return [];
    return buildStreamlines(fields, data.windSeeds, hourIdx, {
      steps: 14,
      stepHours: 2.4,
      steering: 1.6,
    });
  }, [fields, data.windSeeds, hourIdx, mapLayers.wind]);
  const globeTrajectory = showTrajectory && trajectory != null ? trajectory : null;

  // --- Camera requests ------------------------------------------------------

  const requestCamera = useCallback((kind: CameraKind, cityId?: string, hour?: number) => {
    setCamera((prev) => ({ seq: prev.seq + 1, kind, cityId, hour }));
  }, []);

  useEffect(() => {
    if (!mapReady || camera.kind === 'none') return;
    const handle = mapHandle.current;
    if (!handle) return;
    if (camera.kind === 'reset') {
      handle.resetView();
      return;
    }
    const city = cities.find((item) => item.id === camera.cityId);
    if (!city) return;
    if (camera.kind === 'city') {
      handle.flyToCity(city);
    } else {
      const traj = backTrajectory(fields, city.lat, city.lon, camera.hour ?? nowIdx, {
        hours: 48,
        stepMinutes: 30,
        steering: 0.6,
      });
      handle.fitTrajectory(traj, city);
    }
    // Camera requests are intentionally one-shot, keyed by the request object.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [camera, mapReady]);

  // --- Selection & controls -------------------------------------------------

  const selectCity = useCallback(
    (id: string, fly: boolean) => {
      const city = cities.find((item) => item.id === id);
      if (!city) return;
      setSelectedId(id);
      setCitiesOpen(false);
      if (fly) requestCamera('city', id);
      const value = city.series[pollutantDef.series][hourIdx] ?? null;
      const band = bandForPollutant(pollutantDef, value, background);
      setAnnouncement(
        `${city.name}, ${city.state} selected. ${pollutantDef.label} ${value == null ? 'no reading' : `${formatPollutantValue(pollutantDef, value)} ${pollutantDef.unit}`}, ${band?.label ?? 'no band'}.`,
      );
    },
    [cities, hourIdx, requestCamera, pollutantDef, background],
  );

  const selectPollutant = useCallback(
    (key: PollutantKey) => {
      const def = POLLUTANT_BY_KEY[key];
      setPollutant(key);
      const median = medianOf(data.cities.map((city) => city.series[def.series][hourIdx] ?? null));
      setAnnouncement(
        `Air lens: ${def.label}. National median ${median == null ? 'unavailable' : `${formatPollutantValue(def, median)} ${def.unit}`}.`,
      );
    },
    [data.cities, hourIdx],
  );

  const selectLens = useCallback(
    (next: LensKey) => {
      setLens(next);
      setCitiesOpen(false);
      if (next === 'carbon') {
        const country = carbon ? findCountry(carbon.countries, carbonCountry) : null;
        setAnnouncement(
          `Carbon lens. Territorial annual emissions${country ? `, ${country.name} selected` : ''}.`,
        );
      } else {
        setAnnouncement('Air lens.');
      }
    },
    [carbon, carbonCountry],
  );

  const selectCountry = useCallback(
    (iso3: string) => {
      setCarbonCountry(iso3);
      setLens('carbon');
      setPaletteOpen(false);
      const country = carbon ? findCountry(carbon.countries, iso3) : null;
      if (country) {
        setAnnouncement(
          `${country.name} emitted ${formatCarbon(country.co2, 'total')} of CO₂ in ${country.year ?? 'the latest year'} (territorial, annual).`,
        );
      }
    },
    [carbon],
  );

  const handleMapSelect = useCallback(
    (id: string) => {
      selectCity(id, false);
    },
    [selectCity],
  );

  const handleHoverCity = useCallback((id: string | null) => {
    setHoveredId(id);
  }, []);

  const handleMapReady = useCallback(() => {
    setMapReady(true);
  }, []);

  const handleGlobeReady = useCallback(() => {
    setGlobeReady(true);
  }, []);

  const handleGlobeError = useCallback(() => {
    setGlobeFailed(true);
    setGlobeReady(false);
    setView('map');
    setMapReady(false);
    setAnnouncement('The globe view is unavailable. Showing the map view instead.');
  }, []);

  const switchView = useCallback(
    (next: AtlasView) => {
      if (next === view && !(next === 'globe' && globeFailed)) return;
      setView(next);
      setCitiesOpen(false);
      setSheetOpen(false);
      setPaletteOpen(false);
      const w = window as unknown as { __VAYU_DEBUG__?: Record<string, unknown> };
      w.__VAYU_DEBUG__ = { ...(w.__VAYU_DEBUG__ ?? {}), ready: false, view: next };
      if (next === 'map') {
        setGlobeReady(false);
        setMapReady(false);
        setAnnouncement('Map view. The India atlas is open.');
      } else {
        setGlobeFailed(false);
        setGlobeKey((key) => key + 1);
        setAnnouncement('Globe view. Drag to turn the earth.');
      }
    },
    [view, globeFailed],
  );

  useEffect(() => {
    const w = window as unknown as { __VAYU_DEBUG__?: Record<string, unknown> };
    w.__VAYU_DEBUG__ = {
      ...(w.__VAYU_DEBUG__ ?? {}),
      view: effectiveView,
      globeReady: effectiveView === 'globe' && globeReady,
      lens,
      pollutant,
      worldCities: data.cities.length - indiaCities.length,
      globeFallback: globeFailed,
      carbonLoaded: carbon != null,
      carbonError: carbonFailed,
      carbonCountry: lens === 'carbon' ? carbonCountry : null,
      carbonMeasure,
      carbonYear: carbon?.world.year ?? null,
      carbonCountries: carbon?.countries.length ?? 0,
      carbonCap: carbon ? carbonCap(carbon.countries, carbonMeasure) : null,
      carbonWorldCo2: carbon?.world.co2 ?? null,
      selectedId: selectedCity.id,
      pollutantValue: selectedCity.series[pollutantDef.series][hourIdx] ?? null,
      mode,
      globeFiresVisible: globeFires.length,
      globeWindThreads: globeStreamlines.length,
      globeTrajectory: globeTrajectory != null,
      globeOriginLabel: globeTrajectory ? originLabel : null,
      globeColumns: mapLayers.columns,
    };
  }, [
    effectiveView,
    globeReady,
    pollutant,
    data.cities.length,
    indiaCities.length,
    globeFailed,
    selectedCity,
    pollutantDef.series,
    hourIdx,
    mode,
    globeFires,
    globeStreamlines,
    globeTrajectory,
    originLabel,
    mapLayers.columns,
    lens,
    carbon,
    carbonFailed,
    carbonCountry,
    carbonMeasure,
  ]);

  const switchMode = useCallback(
    (next: Mode) => {
      if (next === mode) return;
      setMode(next);
      setPlaying(false);
      setCitiesOpen(false);
      setSheetOpen(false);
      const [start, end] = ranges[next];
      setHourIdx((prev) => {
        if (next === 'origins' || next === 'forecast') return clamp(nowIdx, start, end);
        return prev >= start && prev <= end ? prev : clamp(nowIdx, start, end);
      });
      if (next === 'origins') {
        setLayers((prev) => ({ ...prev, fires: true, trajectory: true }));
        requestCamera('trajectory', selectedId, nowIdx);
        setAnnouncement(
          `Origins view. A 48 hour back-trajectory is shown for ${selectedCity.name}.`,
        );
      } else if (next === 'forecast') {
        if (mode === 'origins') requestCamera('reset');
        setAnnouncement('Forecast view. Moving through the next 72 hours.');
      } else {
        if (mode === 'origins') requestCamera('reset');
        setAnnouncement('Atlas view. Showing 24 hours either side of now.');
      }
    },
    [mode, ranges, nowIdx, selectedId, selectedCity.name, requestCamera],
  );

  const handleScrub = useCallback(
    (index: number) => {
      setPlaying(false);
      setHourIdx(clamp(index, rangeStart, rangeEnd));
    },
    [rangeStart, rangeEnd],
  );

  const togglePlay = useCallback(() => {
    if (!playing && hourIdx >= rangeEnd) setHourIdx(rangeStart);
    setPlaying((value) => !value);
  }, [playing, hourIdx, rangeEnd, rangeStart]);

  const jumpToNow = useCallback(() => {
    setPlaying(false);
    setHourIdx(clamp(nowIdx, rangeStart, rangeEnd));
  }, [nowIdx, rangeStart, rangeEnd]);

  useEffect(() => {
    if (!playing) return;
    const stepMs = reduceMotion ? 700 : 540;
    const timer = window.setInterval(() => {
      setHourIdx((prev) => (prev >= rangeEnd ? rangeStart : prev + 1));
    }, stepMs);
    return () => window.clearInterval(timer);
  }, [playing, rangeStart, rangeEnd, reduceMotion]);

  useEffect(() => {
    if (!isMobile) setCitiesOpen(false);
  }, [isMobile]);

  const toggleLayer = useCallback((key: keyof LayerState) => {
    setLayers((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);

  const toggleTrajectory = useCallback(() => {
    if (mode === 'forecast') return;
    setLayers((prev) => ({ ...prev, trajectory: !prev.trajectory }));
  }, [mode]);

  const fitTrajectory = useCallback(() => {
    if (mode === 'forecast') return;
    setLayers((prev) => (prev.trajectory ? prev : { ...prev, trajectory: true }));
    requestCamera('trajectory', selectedCity.id, hourIdx);
    setSheetOpen(false);
  }, [mode, selectedCity.id, hourIdx, requestCamera]);

  const handleToggle3d = useCallback(() => setView3d((value) => !value), []);
  const handleReset = useCallback(() => requestCamera('reset'), [requestCamera]);
  const handleZoomIn = useCallback(() => mapHandle.current?.zoomBy(0.8), []);
  const handleZoomOut = useCallback(() => mapHandle.current?.zoomBy(-0.8), []);

  const openSearch = useCallback(() => {
    setAboutOpen(false);
    setPaletteOpen(true);
  }, []);
  const openAbout = useCallback(() => {
    setPaletteOpen(false);
    setCitiesOpen(false);
    setAboutOpen(true);
  }, []);
  const closeAbout = useCallback(() => setAboutOpen(false), []);
  const closePalette = useCallback(() => setPaletteOpen(false), []);
  const handlePaletteSelect = useCallback(
    (id: string) => {
      setPaletteOpen(false);
      selectCity(id, true);
    },
    [selectCity],
  );

  // --- Global shortcuts -----------------------------------------------------

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setAboutOpen(false);
        setPaletteOpen((open) => !open);
        return;
      }
      if (event.key === '/' && !isEditableTarget(event.target)) {
        if (paletteOpen || aboutOpen) return;
        event.preventDefault();
        setPaletteOpen(true);
        return;
      }
      if (event.key === 'Escape') {
        if (paletteOpen || aboutOpen) return;
        if (citiesOpen) setCitiesOpen(false);
        return;
      }
      if (event.key === ' ' && !isEditableTarget(event.target)) {
        const target = event.target as HTMLElement | null;
        if (target?.closest('button, a, [role="switch"], [role="option"], [role="dialog"]')) return;
        if (paletteOpen || aboutOpen) return;
        event.preventDefault();
        togglePlay();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [paletteOpen, aboutOpen, citiesOpen, togglePlay]);

  return (
    <div className={`app ${sheetOpen ? 'app--sheet-open' : ''}`}>
      {effectiveView === 'globe' && (
        <GlobeBoundary key={globeKey} onError={handleGlobeError}>
          <Suspense
            fallback={
              <div className="globe-scene is-loading" aria-hidden="true">
                <div className="globe-scene__loading" role="status">
                  Drawing the globe…
                </div>
              </div>
            }
          >
            <GlobeScene
              data={data}
              hourIdx={hourIdx}
              selectedId={selectedCity.id}
              pollutant={pollutant}
              background={background}
              reduceMotion={reduceMotion}
              mode={mode}
              showColumns={mapLayers.columns}
              firesVisible={globeFires}
              streamlines={globeStreamlines}
              trajectory={globeTrajectory}
              originLabel={globeTrajectory ? originLabel : null}
              windFields={fields}
              lens={lens}
              carbon={carbon}
              carbonMeasure={carbonMeasure}
              carbonCountry={carbonCountry}
              onSelectCity={handleMapSelect}
              onSelectCountry={selectCountry}
              onReady={handleGlobeReady}
            />
          </Suspense>
        </GlobeBoundary>
      )}

      {effectiveView === 'map' && (
        <MapScene
          ref={mapHandle}
          data={indiaData}
          hourIdx={hourIdx}
          nowIdx={nowIdx}
          mode={mode}
          displayValues={displayValues}
          selectedId={selectedCity.id}
          hoveredId={hoveredId}
          layers={mapLayers}
          trajectory={showTrajectory ? trajectory : null}
          originLabel={originLabel}
          view3d={view3d}
          reduceMotion={reduceMotion}
          onSelectCity={handleMapSelect}
          onHoverCity={handleHoverCity}
          onReady={handleMapReady}
        />
      )}

      <TopBar
        mode={mode}
        origin={origin}
        citiesOpen={citiesOpen}
        onMode={switchMode}
        onOpenSearch={openSearch}
        onOpenAbout={openAbout}
        onToggleCities={() => setCitiesOpen((open) => !open)}
      />

      {citiesOpen && (
        <button
          type="button"
          className="drawer-backdrop"
          aria-label="Close cities panel"
          onClick={() => setCitiesOpen(false)}
        />
      )}

      <LeftPanel
        data={indiaData}
        hourIdx={hourIdx}
        mode={mode}
        selectedId={selectedCity.id}
        hoveredId={hoveredId}
        layers={layers}
        trajectoryOn={showTrajectory}
        pollutant={pollutant}
        background={background}
        mobileOpen={citiesOpen}
        onCloseMobile={() => setCitiesOpen(false)}
        onSelectCity={(id) => selectCity(id, true)}
        onHoverCity={handleHoverCity}
        onToggleLayer={toggleLayer}
        onPollutant={selectPollutant}
        lens={lens}
        onLens={selectLens}
        carbon={carbon}
        carbonMeasure={carbonMeasure}
        carbonCountry={carbonCountry}
        onCarbonMeasure={setCarbonMeasure}
        onSelectCountry={selectCountry}
      />

      <MapToolbar
        view={effectiveView}
        onView={switchView}
        view3d={view3d}
        onToggle3d={handleToggle3d}
        onReset={handleReset}
        onZoomIn={handleZoomIn}
        onZoomOut={handleZoomOut}
      />

      <Timeline
        hours={hours}
        hourIdx={hourIdx}
        nowIdx={nowIdx}
        rangeStart={rangeStart}
        rangeEnd={rangeEnd}
        mode={mode}
        playing={playing}
        onScrub={handleScrub}
        onTogglePlay={togglePlay}
        onJumpNow={jumpToNow}
      />

      {lens === 'carbon' ? (
        <CountryCard
          country={carbon ? findCountry(carbon.countries, carbonCountry) : null}
          carbon={carbon}
          measure={carbonMeasure}
          sheetOpen={sheetOpen}
          onToggleSheet={() => setSheetOpen((open) => !open)}
        />
      ) : (
        <FieldCard
          data={indiaData}
          city={selectedCity}
          hourIdx={hourIdx}
          nowIdx={nowIdx}
          mode={mode}
          origin={origin}
          trajectory={trajectory}
          trajectorySummary={trajectorySummary}
          trajectoryShown={showTrajectory}
          upwind={upwind}
          windCalm={windCalm}
          upwindAvailable={mode !== 'forecast'}
          pollutant={pollutant}
          background={background}
          sheetOpen={sheetOpen}
          onToggleSheet={() => setSheetOpen((open) => !open)}
          onToggleTrajectory={toggleTrajectory}
          onFitTrajectory={fitTrajectory}
          onPollutant={selectPollutant}
        />
      )}

      <SearchPalette
        open={paletteOpen}
        cities={indiaCities}
        hourIdx={hourIdx}
        nowIdx={nowIdx}
        selectedId={selectedCity.id}
        onSelect={handlePaletteSelect}
        onClose={closePalette}
        countries={lens === 'carbon' && carbon ? carbon.countries : undefined}
        countryMeasure={carbonMeasure}
        countryIso={lens === 'carbon' ? carbonCountry : null}
        onSelectCountry={selectCountry}
      />

      <AboutModal open={aboutOpen} data={data} origin={origin} warning={warning} onClose={closeAbout} />

      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>
      <span className="sr-only">Viewing mode: {MODE_NAMES[mode]}</span>
      <span className="sr-only">View: {effectiveView === 'globe' ? 'Globe' : 'Map'}</span>
    </div>
  );
}
