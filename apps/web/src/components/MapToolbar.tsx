import {
  CubeIcon,
  FlatMapIcon,
  GlobeIcon,
  MinusIcon,
  PlusIcon,
  ResetIcon,
} from './Icons';

export type AtlasView = 'globe' | 'map';

interface MapToolbarProps {
  view: AtlasView;
  onView(view: AtlasView): void;
  view3d: boolean;
  onToggle3d(): void;
  onReset(): void;
  onZoomIn(): void;
  onZoomOut(): void;
}

export function MapToolbar({
  view,
  onView,
  view3d,
  onToggle3d,
  onReset,
  onZoomIn,
  onZoomOut,
}: MapToolbarProps) {
  return (
    <div className="map-toolbar" role="toolbar" aria-label="View controls">
      <div className="map-toolbar__group">
        <button
          type="button"
          className={`tool-btn ${view === 'globe' ? 'is-active' : ''}`}
          onClick={() => onView('globe')}
          aria-pressed={view === 'globe'}
          title="Globe view"
        >
          <GlobeIcon size={16} />
          <span className="tool-btn__label">Globe</span>
        </button>
        <button
          type="button"
          className={`tool-btn ${view === 'map' ? 'is-active' : ''}`}
          onClick={() => onView('map')}
          aria-pressed={view === 'map'}
          title="Map view of India"
        >
          <FlatMapIcon size={16} />
          <span className="tool-btn__label">Map</span>
        </button>
      </div>
      {view === 'map' && (
        <>
          <span className="map-toolbar__rule" aria-hidden="true" />
          <div className="map-toolbar__group">
            <button
              type="button"
              className={`tool-btn ${view3d ? 'is-active' : ''}`}
              onClick={() => {
                if (view3d) onToggle3d();
              }}
              aria-pressed={view3d}
              title="Tilted 3D view"
            >
              <CubeIcon size={16} />
              <span className="tool-btn__label">3D</span>
            </button>
            <button
              type="button"
              className={`tool-btn ${!view3d ? 'is-active' : ''}`}
              onClick={() => {
                if (!view3d) onToggle3d();
              }}
              aria-pressed={!view3d}
              title="Flat north-up view"
            >
              <FlatMapIcon size={16} />
              <span className="tool-btn__label">Flat</span>
            </button>
          </div>
          <span className="map-toolbar__rule" aria-hidden="true" />
          <button
            type="button"
            className="tool-btn"
            onClick={onReset}
            title="Reset to the full map of India"
          >
            <ResetIcon size={16} />
            <span className="tool-btn__label tool-btn__label--wide">Reset view</span>
          </button>
          <span className="map-toolbar__rule" aria-hidden="true" />
          <button
            type="button"
            className="tool-btn tool-btn--icon"
            onClick={onZoomIn}
            aria-label="Zoom in"
            title="Zoom in"
          >
            <PlusIcon size={16} />
          </button>
          <button
            type="button"
            className="tool-btn tool-btn--icon"
            onClick={onZoomOut}
            aria-label="Zoom out"
            title="Zoom out"
          >
            <MinusIcon size={16} />
          </button>
        </>
      )}
    </div>
  );
}
