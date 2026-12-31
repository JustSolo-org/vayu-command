import { useEffect, useRef } from 'react';
import createGlobe from '../vendor/cobe/index.js';

interface CobeGlyphProps {
  size?: number;
  className?: string;
}

interface CobeState {
  phi: number;
  theta: number;
}

/**
 * Small dot-matrix globe used on the boot screen and in the Method panel.
 * Vendor: cobe 2.2.1, MIT, © 2021 Shu Ding — see apps/web/src/vendor/cobe/LICENSE.
 */
export function CobeGlyph({ size = 56, className = '' }: CobeGlyphProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const scale = 2;
    let phi = 4.2;
    const globe = createGlobe(canvas, {
      devicePixelRatio: scale,
      width: size * scale,
      height: size * scale,
      phi,
      theta: 0.18,
      dark: 1,
      diffuse: 1.1,
      mapSamples: 9000,
      mapBrightness: 4.2,
      scale: 1,
      opacity: 0.95,
      baseColor: [0.03, 0.12, 0.12],
      markerColor: [0.62, 0.88, 0.8],
      glowColor: [0.12, 0.27, 0.25],
      markers: [
        { location: [28.61, 77.21], size: 0.08 },
        { location: [19.08, 72.88], size: 0.055 },
        { location: [22.57, 88.36], size: 0.055 },
      ],
      onRender: (state: CobeState) => {
        if (!reduced) phi += 0.004;
        state.phi = phi;
        state.theta = 0.18;
      },
    });
    return () => {
      globe.destroy();
    };
  }, [size]);

  return (
    <canvas
      ref={canvasRef}
      className={`cobe-glyph ${className}`}
      style={{ width: size, height: size }}
      width={size * 2}
      height={size * 2}
      aria-hidden="true"
    />
  );
}
