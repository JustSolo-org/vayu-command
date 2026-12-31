import { useEffect, useRef } from 'react';
import type { AtlasData, DataOrigin } from '../data/types';
import { AQI_BANDS } from '../data/aqi';
import { formatValidTime } from '../lib/format';
import { CloseIcon, ExternalLinkIcon } from './Icons';
import { CobeGlyph } from './CobeGlyph';

interface AboutModalProps {
  open: boolean;
  data: AtlasData;
  origin: DataOrigin;
  warning?: string;
  onClose(): void;
}

const BAND_ROWS = [
  { id: 'good', range: '0–30', aqi: '0–50' },
  { id: 'satisfactory', range: '31–60', aqi: '51–100' },
  { id: 'moderate', range: '61–90', aqi: '101–200' },
  { id: 'poor', range: '91–120', aqi: '201–300' },
  { id: 'very-poor', range: '121–250', aqi: '301–400' },
  { id: 'severe', range: 'above 250', aqi: '401–500' },
];

export function AboutModal({ open, data, origin, warning, onClose }: AboutModalProps) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
      if (event.key !== 'Tab' || !panelRef.current) return;
      const focusable = panelRef.current.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input, [tabindex]:not([tabindex="-1"])',
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  const { meta } = data;
  const prov = meta.provenance;

  return (
    <div className="modal-backdrop" onMouseDown={onClose} role="presentation">
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="about-title"
        ref={panelRef}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="modal__head">
          <div className="modal__brand">
            <CobeGlyph size={42} />
            <div>
              <p className="modal__eyebrow">VAYU · वायु</p>
              <h2 id="about-title" className="modal__title">
                How this atlas works
              </h2>
            </div>
          </div>
          <button type="button" className="modal__close" onClick={onClose} aria-label="Close" ref={closeRef}>
            <CloseIcon size={20} />
          </button>
        </header>

        <div className="modal__body">
          <p className="modal__lede">
            VAYU is an open atlas that reads India&rsquo;s air the way a survey map reads terrain: satellite fire
            detections, hourly modelled PM2.5 for 40 cities, wind, and a clearly labelled forecast band.
            Every number is traceable to a public source, and every estimate says what it cannot do.
          </p>

          <div className={`modal__notice modal__notice--${origin}`}>
            {origin === 'demo' && (
              <>
                <strong>You are viewing a demo snapshot.</strong> Built {formatValidTime(meta.generatedAt)} from
                live Open-Meteo/CAMS and NASA FIRMS feeds. Forecast hours and bands are CAMS guidance with an
                illustrative widening envelope, not VAYU-LightGBM output.
              </>
            )}
            {origin === 'supabase' && (
              <>
                <strong>Live data.</strong> Observations, latest forecasts and fire detections are served
                read-only from Supabase and refreshed by the hourly ingestion job.
              </>
            )}
            {origin === 'demo-fallback' && (
              <>
                <strong>Showing the packaged snapshot.</strong> The live Supabase read failed, so the atlas
                fell back to a bundled snapshot built {formatValidTime(meta.generatedAt)}.
                {warning ? ` Detail: ${warning}` : ''}
              </>
            )}
          </div>

          <section className="modal__section">
            <h3>Three ways to read the map</h3>
            <div className="modal__modes">
              <div>
                <h4>Atlas</h4>
                <p>
                  The present hour, with 24 hours either side. Columns are city PM2.5, coloured by CPCB band and
                  exaggerated vertically so a bad-air city reads from orbit. Fires are the previous 24 hours of
                  NASA FIRMS detections.
                </p>
              </div>
              <div>
                <h4>Forecast</h4>
                <p>
                  Now through +72 hours. Columns follow the forecast series; fire layers pause because
                  satellite detections do not exist for future hours. Bands show the model&rsquo;s uncertainty
                  — wide bands mean the city&rsquo;s outlook is less certain, not that the air is safer.
                </p>
              </div>
              <div>
                <h4>Origins</h4>
                <p>
                  The past 48 hours. An animated plume traces arriving air backwards through the city wind
                  field to a rough source region. It is a kinematic screening estimate, not a chemistry
                  model, and upwind fires are consistent with transport — never proof of blame.
                </p>
              </div>
            </div>
          </section>

          <section className="modal__section">
            <h3>What each layer means</h3>
            <ul className="modal__defs">
              <li><strong>{prov.airQuality}</strong></li>
              <li><strong>{prov.weather}</strong></li>
              <li><strong>{prov.fires}</strong></li>
              <li><strong>{prov.forecastBand}</strong></li>
              <li><strong>{prov.boundaries}</strong></li>
            </ul>
          </section>

          <div className="modal__cols">
            <section className="modal__section">
              <h3>Limits worth remembering</h3>
              <ul className="modal__limits">
                {meta.limitations.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </section>

            <section className="modal__section">
              <h3>CPCB PM2.5 bands</h3>
              <table className="band-table">
                <thead>
                  <tr>
                    <th scope="col">Band</th>
                    <th scope="col">PM2.5 24h (µg/m³)</th>
                    <th scope="col">Sub-index</th>
                  </tr>
                </thead>
                <tbody>
                  {AQI_BANDS.map((band) => {
                    const row = BAND_ROWS.find((r) => r.id === band.id);
                    return (
                      <tr key={band.id}>
                        <td>
                          <span className="dot" style={{ background: band.color }} />
                          {band.label}
                        </td>
                        <td>{row?.range}</td>
                        <td>{row?.aqi}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <p className="modal__fine">
                {meta.aqiNote} This atlas uses PM2.5 alone and does not compute India&rsquo;s full multi-pollutant
                NAQI.
              </p>
            </section>
          </div>

          <section className="modal__section">
            <h3>Sources &amp; licences</h3>
            <ul className="modal__sources">
              {meta.sources.map((source) => (
                <li key={source.name}>
                  <a href={source.url} target="_blank" rel="noreferrer noopener">
                    {source.name} <ExternalLinkIcon size={13} />
                  </a>
                  <span>{source.attribution}</span>
                </li>
              ))}
            </ul>
            <p className="modal__fine">
              Boundaries: Survey of India-aligned DataMeet GeoJSON (CC-BY-SA 4.0 / ODbL) and Natural Earth
              (public domain). State lines are simplified for web display and are not a legal reference.
            </p>
            <p className="modal__fine">
              Third-party code: three-globe (MIT, © 2019 Vasco Asturiano) and a vendored cobe
              (MIT, © 2021 Shu Ding). See <code>THIRD_PARTY_NOTICES.md</code> in the repository.
            </p>
          </section>

          <section className="modal__section">
            <h3>Built to stay free</h3>
            <p>
              GitHub Actions runs hourly ingestion, validation and model inference, then writes to Supabase
              Postgres with row-level security. The public browser key can only read. React, MapLibre and
              deck.gl render the atlas as static files on Vercel. The optional prototype assistant runs only
              on a local laptop with Ollama and may call fixed read-only query functions — never raw SQL.
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
