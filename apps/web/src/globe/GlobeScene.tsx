// VAYU globe shell. Uses three-globe (MIT) as an npm dependency; the night-side,
// rim-glow, plume, fire ember, wind thread and trajectory layers below are
// original shaders. No github-globe code is copied. See THIRD_PARTY_NOTICES.md.
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import ThreeGlobe from 'three-globe';
import * as THREE from 'three';
import type { AtlasData, City, Fire, Mode } from '../data/types';
import {
  POLLUTANT_BY_KEY,
  bandForPollutant,
  formatPollutantValue,
  plumeStrength,
  type PollutantKey,
} from '../data/pollutants';
import { WindFieldSet, type BackTrajectory, type Streamline } from '../lib/wind';
import {
  SECTORS,
  carbonCap,
  carbonColor,
  carbonMeasureValue,
  findCountry,
  type CarbonCountry,
  type CarbonData,
  type CarbonMeasure,
} from '../data/carbon';
import { clamp } from '../lib/format';

export type GlobeLens = 'air' | 'carbon';

interface GlobeSceneProps {
  data: AtlasData;
  hourIdx: number;
  selectedId: string;
  pollutant: PollutantKey;
  background: number | null;
  reduceMotion: boolean;
  mode: Mode;
  showColumns: boolean;
  firesVisible: Fire[];
  streamlines: Streamline[];
  trajectory: BackTrajectory | null;
  originLabel: string | null;
  windFields: WindFieldSet;
  lens: GlobeLens;
  carbon: CarbonData | null;
  carbonMeasure: CarbonMeasure;
  carbonCountry: string | null;
  onSelectCity(id: string): void;
  onSelectCountry(iso3: string): void;
  onReady?(): void;
}

interface DragState {
  yaw: number;
  pitch: number;
  vy: number;
  vx: number;
  dragging: boolean;
  lastX: number;
  lastY: number;
  interacted: boolean;
  intro: number;
  moved: boolean;
}

type GeoFeature = {
  type: string;
  geometry: unknown;
  properties?: Record<string, unknown>;
};

interface GeoCollection {
  type: string;
  features: GeoFeature[];
}

const INITIAL_YAW = (-78 * Math.PI) / 180;
const INITIAL_PITCH = -0.24;
const IDLE_SPEED = (Math.PI * 2) / 120;
const GLOBE_RADIUS = 100;

function clampPitch(value: number) {
  return clamp(value, -0.95, 0.95);
}

/** Approximate sub-solar point for an ISO UTC timestamp. Good enough for a soft terminator. */
function subsolarDirection(hours: string[], hourIdx: number): THREE.Vector3 {
  const iso = hours[clamp(hourIdx, 0, hours.length - 1)] ?? new Date().toISOString();
  const date = new Date(iso);
  const start = Date.UTC(date.getUTCFullYear(), 0, 0);
  const day = (date.getTime() - start) / 86_400_000;
  const declination = 23.44 * Math.sin(((2 * Math.PI) / 365.24) * (day - 81));
  const utcHours = date.getUTCHours() + date.getUTCMinutes() / 60;
  const lon = -15 * (utcHours - 12);
  const latRad = (declination * Math.PI) / 180;
  const lonRad = (lon * Math.PI) / 180;
  return new THREE.Vector3(
    Math.cos(latRad) * Math.cos(lonRad),
    Math.sin(latRad),
    Math.cos(latRad) * Math.sin(lonRad),
  ).normalize();
}

const TERMINATOR_VERTEX = /* glsl */ `
  varying vec3 vNormal;
  void main() {
    vNormal = normalize(normal);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const TERMINATOR_FRAGMENT = /* glsl */ `
  uniform vec3 uSun;
  varying vec3 vNormal;
  void main() {
    float d = dot(normalize(vNormal), normalize(uSun));
    float night = smoothstep(0.18, -0.30, d);
    gl_FragColor = vec4(0.012, 0.038, 0.044, night * 0.62);
  }
`;

const RIM_VERTEX = /* glsl */ `
  varying vec3 vNormal;
  void main() {
    vNormal = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const RIM_FRAGMENT = /* glsl */ `
  varying vec3 vNormal;
  void main() {
    float rim = pow(1.0 - abs(dot(vNormal, vec3(0.0, 0.0, 1.0))), 2.4);
    vec3 copper = vec3(0.80, 0.50, 0.31);
    vec3 patina = vec3(0.43, 0.78, 0.69);
    vec3 tint = mix(copper, patina, 0.28);
    gl_FragColor = vec4(tint, rim * 0.72);
  }
`;

function NightOverlay({ direction }: { direction: THREE.Vector3 }) {
  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms: { uSun: { value: direction.clone() } },
        vertexShader: TERMINATOR_VERTEX,
        fragmentShader: TERMINATOR_FRAGMENT,
        transparent: true,
        depthWrite: false,
      }),
    // The uniform is updated below; material identity should stay stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  useEffect(() => {
    material.uniforms.uSun.value.copy(direction);
  }, [direction, material]);

  useEffect(() => () => material.dispose(), [material]);

  return (
    <mesh renderOrder={2}>
      <sphereGeometry args={[GLOBE_RADIUS * 1.026, 64, 64]} />
      <primitive object={material} attach="material" />
    </mesh>
  );
}

function RimGlow() {
  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: RIM_VERTEX,
        fragmentShader: RIM_FRAGMENT,
        side: THREE.BackSide,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    [],
  );
  useEffect(() => () => material.dispose(), [material]);
  return (
    <mesh renderOrder={-1}>
      <sphereGeometry args={[GLOBE_RADIUS * 1.12, 48, 48]} />
      <primitive object={material} attach="material" />
    </mesh>
  );
}

function Stars() {
  const object = useMemo(() => {
    const count = 180;
    const positions = new Float32Array(count * 3);
    let seed = 20261231;
    const random = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (let i = 0; i < count; i += 1) {
      const theta = random() * Math.PI * 2;
      const phi = Math.acos(2 * random() - 1);
      const radius = 620 + random() * 240;
      positions[i * 3] = radius * Math.sin(phi) * Math.cos(theta);
      positions[i * 3 + 1] = radius * Math.cos(phi);
      positions[i * 3 + 2] = radius * Math.sin(phi) * Math.sin(theta);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const material = new THREE.PointsMaterial({
      color: new THREE.Color('#d9e9e2'),
      size: 1.7,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0.32,
      depthWrite: false,
    });
    return new THREE.Points(geometry, material);
  }, []);

  useEffect(
    () => () => {
      object.geometry.dispose();
      (object.material as THREE.Material).dispose();
    },
    [object],
  );

  return <primitive object={object} />;
}

function cityPointColor(city: City, selected: boolean): string {
  if (selected) return '#ff6a3d';
  if ((city.scope ?? 'india') === 'india') return 'rgba(243,236,220,0.92)';
  return 'rgba(127,214,194,0.55)';
}

function cityPointRadius(city: City, selected: boolean): number {
  if (selected) return 0.42;
  if ((city.scope ?? 'india') === 'india') return 0.24;
  return 0.16;
}

function surfacePoint(lat: number, lon: number, altitude: number): [number, number, number] {
  const radius = GLOBE_RADIUS * (1 + altitude);
  const phi = ((90 - lat) * Math.PI) / 180;
  const theta = ((90 - lon) * Math.PI) / 180;
  return [
    radius * Math.sin(phi) * Math.cos(theta),
    radius * Math.cos(phi),
    radius * Math.sin(phi) * Math.sin(theta),
  ];
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function seededRandom(state: { value: number }): number {
  state.value = (state.value * 1664525 + 1013904223) >>> 0;
  return state.value / 4294967296;
}

function rgbOf(hex: string): [number, number, number] {
  const color = new THREE.Color(hex);
  return [color.r, color.g, color.b];
}

function tangentBasis(lat: number, lon: number): [THREE.Vector3, THREE.Vector3] {
  const radial = new THREE.Vector3(...surfacePoint(lat, lon, 0)).normalize();
  const tangentA = new THREE.Vector3(0, 1, 0).cross(radial);
  if (tangentA.lengthSq() < 1e-4) tangentA.set(1, 0, 0);
  tangentA.normalize();
  const tangentB = new THREE.Vector3().crossVectors(radial, tangentA).normalize();
  return [tangentA, tangentB];
}

const PLUME_VERTEX = /* glsl */ `
  uniform float uTime;
  attribute vec3 aBase;
  attribute vec3 aColor;
  attribute vec3 aJitter;
  attribute float aSeed;
  attribute float aSpeed;
  attribute float aHeight;
  attribute float aSize;
  attribute float aAlpha;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    float t = fract(aSeed + uTime * aSpeed);
    vec3 radial = normalize(aBase);
    vec3 pos = aBase + radial * (t * aHeight) + aJitter * (0.2 + t * 1.15);
    pos.x += sin(uTime * 0.7 + aSeed * 41.0) * 0.45 * t;
    pos.z += cos(uTime * 0.6 + aSeed * 33.0) * 0.45 * t;
    vec4 mv = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = aSize * (520.0 / max(1.0, -mv.z));
    vColor = aColor;
    vAlpha = smoothstep(0.0, 0.1, t) * (1.0 - smoothstep(0.55, 1.0, t)) * aAlpha;
  }
`;

const PLUME_FRAGMENT = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vec2 c = gl_PointCoord - vec2(0.5);
    float d = length(c);
    if (d > 0.5) discard;
    float a = (1.0 - smoothstep(0.04, 0.5, d)) * vAlpha;
    if (a < 0.01) discard;
    gl_FragColor = vec4(vColor, a);
  }
`;

interface PlumeLayerProps {
  cities: City[];
  pollutant: PollutantKey;
  hourIdx: number;
  background: number | null;
  selectedId: string;
  hoveredId: string | null;
  reduceMotion: boolean;
  mobile: boolean;
}

/**
 * Rising motes for every city, one point cloud with a per-particle shader.
 * Height, particle count and rise speed scale with the pollutant value; the
 * colour is the active pollutant's band. Under reduced motion the cloud is
 * static (the time uniform never advances).
 */
function PlumeLayer({
  cities,
  pollutant,
  hourIdx,
  background,
  selectedId,
  hoveredId,
  reduceMotion,
  mobile,
}: PlumeLayerProps) {
  const def = POLLUTANT_BY_KEY[pollutant];

  const geometry = useMemo(() => {
    const bases: number[] = [];
    const colors: number[] = [];
    const jitters: number[] = [];
    const seeds: number[] = [];
    const speeds: number[] = [];
    const heights: number[] = [];
    const sizes: number[] = [];
    const alphas: number[] = [];
    const rand = { value: 20270101 };

    for (const city of cities) {
      const value = city.series[def.series][hourIdx] ?? null;
      if (value == null || !Number.isFinite(value)) continue;
      const strength = plumeStrength(def, value, background);
      const band = bandForPollutant(def, value, background);
      const [r, g, b] = rgbOf(band?.color ?? '#8A8F86');
      const base = surfacePoint(city.lat, city.lon, 0.014);
      const [tangentA, tangentB] = tangentBasis(city.lat, city.lon);
      const selected = city.id === selectedId;
      const hovered = city.id === hoveredId;
      const count =
        Math.round((mobile ? 4 : 7) + (mobile ? 7 : 14) * strength) + (selected ? 4 : 0);

      for (let i = 0; i < count; i += 1) {
        const angle = seededRandom(rand) * Math.PI * 2;
        const radius =
          Math.pow(seededRandom(rand), 0.7) * (0.35 + 1.3 * strength) * (selected ? 1.15 : 1);
        const jitterX =
          tangentA.x * Math.cos(angle) * radius + tangentB.x * Math.sin(angle) * radius;
        const jitterY =
          tangentA.y * Math.cos(angle) * radius + tangentB.y * Math.sin(angle) * radius;
        const jitterZ =
          tangentA.z * Math.cos(angle) * radius + tangentB.z * Math.sin(angle) * radius;
        bases.push(base[0], base[1], base[2]);
        colors.push(r, g, b);
        jitters.push(jitterX, jitterY, jitterZ);
        seeds.push(seededRandom(rand));
        speeds.push(0.12 + seededRandom(rand) * 0.08 + strength * 0.26);
        heights.push(1.6 + 15 * strength + (selected ? 2.5 : 0));
        sizes.push(
          (mobile ? 3.2 : 3.8) +
            strength * 1.8 +
            seededRandom(rand) * 0.9 +
            (selected ? 0.9 : 0),
        );
        alphas.push(
          def.encoding === 'opacity'
            ? clamp01(0.28 + value * 0.55)
            : selected || hovered
              ? 1
              : 0.82,
        );
      }
    }

    const geo = new THREE.BufferGeometry();
    const position = new THREE.Float32BufferAttribute(bases, 3);
    geo.setAttribute('position', position);
    geo.setAttribute('aBase', position);
    geo.setAttribute('aColor', new THREE.Float32BufferAttribute(colors, 3));
    geo.setAttribute('aJitter', new THREE.Float32BufferAttribute(jitters, 3));
    geo.setAttribute('aSeed', new THREE.Float32BufferAttribute(seeds, 1));
    geo.setAttribute('aSpeed', new THREE.Float32BufferAttribute(speeds, 1));
    geo.setAttribute('aHeight', new THREE.Float32BufferAttribute(heights, 1));
    geo.setAttribute('aSize', new THREE.Float32BufferAttribute(sizes, 1));
    geo.setAttribute('aAlpha', new THREE.Float32BufferAttribute(alphas, 1));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 140);
    return geo;
  }, [cities, def, hourIdx, background, selectedId, hoveredId, mobile]);

  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms: { uTime: { value: 0 } },
        vertexShader: PLUME_VERTEX,
        fragmentShader: PLUME_FRAGMENT,
        transparent: true,
        depthWrite: false,
      }),
    [],
  );

  useEffect(() => () => geometry.dispose(), [geometry]);
  useEffect(() => () => material.dispose(), [material]);

  useFrame((_state, delta) => {
    if (reduceMotion) return;
    material.uniforms.uTime.value += Math.min(delta, 0.05);
  });

  return <points geometry={geometry} material={material} frustumCulled={false} renderOrder={3} />;
}

const HALO_VERTEX = /* glsl */ `
  attribute vec3 aBase;
  attribute vec3 aColor;
  attribute float aSize;
  attribute float aAlpha;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vec4 mv = modelViewMatrix * vec4(aBase, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = aSize * (520.0 / max(1.0, -mv.z));
    vColor = aColor;
    vAlpha = aAlpha;
  }
`;

const HALO_FRAGMENT = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    float d = length(gl_PointCoord - vec2(0.5)) * 2.0;
    if (d > 1.0) discard;
    float ring = smoothstep(0.5, 0.66, d) * (1.0 - smoothstep(0.8, 0.96, d));
    float core = (1.0 - smoothstep(0.0, 0.32, d)) * 0.32;
    float a = (ring + core) * vAlpha;
    if (a < 0.01) discard;
    gl_FragColor = vec4(vColor, a);
  }
`;

interface HaloLayerProps {
  cities: City[];
  pollutant: PollutantKey;
  hourIdx: number;
  background: number | null;
  selectedId: string;
  hoveredId: string | null;
  mobile: boolean;
}

/** Ground halos sized by value; the selected city gets the larger selection ring. */
function HaloLayer({
  cities,
  pollutant,
  hourIdx,
  background,
  selectedId,
  hoveredId,
  mobile,
}: HaloLayerProps) {
  const def = POLLUTANT_BY_KEY[pollutant];

  const geometry = useMemo(() => {
    const bases: number[] = [];
    const colors: number[] = [];
    const sizes: number[] = [];
    const alphas: number[] = [];
    for (const city of cities) {
      const value = city.series[def.series][hourIdx] ?? null;
      if (value == null || !Number.isFinite(value)) continue;
      const strength = plumeStrength(def, value, background);
      const band = bandForPollutant(def, value, background);
      const [r, g, b] = rgbOf(band?.color ?? '#8A8F86');
      const base = surfacePoint(city.lat, city.lon, 0.012);
      const selected = city.id === selectedId;
      const hovered = city.id === hoveredId;
      bases.push(base[0], base[1], base[2]);
      colors.push(r, g, b);
      sizes.push(
        (mobile ? 7 : 9) +
          strength * (mobile ? 13 : 18) +
          (selected ? 16 : 0) +
          (hovered ? 6 : 0),
      );
      alphas.push(
        selected
          ? 1
          : hovered
            ? 0.95
            : def.encoding === 'opacity'
              ? clamp01(0.3 + value * 0.5)
              : 0.6,
      );
    }
    const geo = new THREE.BufferGeometry();
    const position = new THREE.Float32BufferAttribute(bases, 3);
    geo.setAttribute('position', position);
    geo.setAttribute('aBase', position);
    geo.setAttribute('aColor', new THREE.Float32BufferAttribute(colors, 3));
    geo.setAttribute('aSize', new THREE.Float32BufferAttribute(sizes, 1));
    geo.setAttribute('aAlpha', new THREE.Float32BufferAttribute(alphas, 1));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 140);
    return geo;
  }, [cities, def, hourIdx, background, selectedId, hoveredId, mobile]);

  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: HALO_VERTEX,
        fragmentShader: HALO_FRAGMENT,
        transparent: true,
        depthWrite: false,
      }),
    [],
  );

  useEffect(() => () => geometry.dispose(), [geometry]);
  useEffect(() => () => material.dispose(), [material]);

  return <points geometry={geometry} material={material} frustumCulled={false} renderOrder={2} />;
}

interface GlobePickerProps {
  cities: City[];
  group: RefObject<THREE.Group | null>;
  drag: RefObject<DragState>;
  onHover(id: string | null, x: number, y: number): void;
  onSelect(id: string): void;
}

/**
 * Screen-space picking against the globe surface: the pointer ray is turned
 * into a lat/lon, then matched to the nearest city within ~4° (about the
 * halo's hit target). A pointer-up without dragging selects the city.
 */
function GlobePicker({ cities, group, drag, onHover, onSelect }: GlobePickerProps) {
  const { gl, camera } = useThree();

  useEffect(() => {
    const element = gl.domElement;
    const raycaster = new THREE.Raycaster();
    const sphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), GLOBE_RADIUS * 1.02);
    const inverse = new THREE.Matrix4();
    const hit = new THREE.Vector3();
    const pointer = new THREE.Vector2();

    const pick = (event: PointerEvent): string | null => {
      const current = group.current;
      if (!current) return null;
      const rect = element.getBoundingClientRect();
      if (!rect.width || !rect.height) return null;
      pointer.set(
        ((event.clientX - rect.left) / rect.width) * 2 - 1,
        -((event.clientY - rect.top) / rect.height) * 2 + 1,
      );
      raycaster.setFromCamera(pointer, camera);
      inverse.copy(current.matrixWorld).invert();
      const ray = raycaster.ray.clone().applyMatrix4(inverse);
      if (!ray.intersectSphere(sphere, hit)) return null;
      const radius = Math.hypot(hit.x, hit.y, hit.z) || 1;
      const lat = 90 - (Math.acos(clamp(hit.y / radius, -1, 1)) * 180) / Math.PI;
      const lon = 90 - (Math.atan2(hit.z, hit.x) * 180) / Math.PI;
      const delta = surfacePoint(lat, lon, 0);
      const deltaRadius = Math.hypot(delta[0], delta[1], delta[2]) || 1;
      let best: string | null = null;
      let bestDot = Math.cos((4.2 * Math.PI) / 180);
      for (const city of cities) {
        const point = surfacePoint(city.lat, city.lon, 0);
        const pointRadius = Math.hypot(point[0], point[1], point[2]) || 1;
        const dot =
          (delta[0] * point[0] + delta[1] * point[1] + delta[2] * point[2]) /
          (deltaRadius * pointRadius);
        if (dot > bestDot) {
          bestDot = dot;
          best = city.id;
        }
      }
      return best;
    };

    const onMove = (event: PointerEvent) => {
      if (drag.current?.dragging) return;
      onHover(pick(event), event.clientX, event.clientY);
    };
    const onLeave = () => onHover(null, 0, 0);
    const onUp = (event: PointerEvent) => {
      if (event.button !== 0 || drag.current?.moved) return;
      const id = pick(event);
      if (id) onSelect(id);
    };

    element.addEventListener('pointermove', onMove);
    element.addEventListener('pointerleave', onLeave);
    element.addEventListener('pointerup', onUp);
    return () => {
      element.removeEventListener('pointermove', onMove);
      element.removeEventListener('pointerleave', onLeave);
      element.removeEventListener('pointerup', onUp);
    };
  }, [gl, camera, cities, group, drag, onHover, onSelect]);

  return null;
}

const EMBER_VERTEX = /* glsl */ `
  uniform float uTime;
  attribute vec3 aBase;
  attribute vec3 aColor;
  attribute vec3 aDrift;
  attribute float aSize;
  attribute float aSeed;
  attribute float aAlpha;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    float phase = uTime * (0.35 + 0.4 * aSeed);
    float sway = 0.5 - 0.5 * cos(phase);
    vec3 radial = normalize(aBase);
    vec3 pos = aBase + aDrift * sway + radial * (0.22 * (0.5 - 0.5 * cos(phase * 0.7)));
    float flicker = 0.72 + 0.28 * sin(uTime * (2.2 + 3.4 * aSeed) + aSeed * 40.0);
    vec4 mv = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = aSize * flicker * (520.0 / max(1.0, -mv.z));
    vColor = aColor;
    vAlpha = aAlpha * flicker;
  }
`;

const EMBER_FRAGMENT = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    float d = length(gl_PointCoord - vec2(0.5)) * 2.0;
    if (d > 1.0) discard;
    float halo = 1.0 - smoothstep(0.12, 1.0, d);
    float core = 1.0 - smoothstep(0.0, 0.36, d);
    float a = (core * 0.95 + halo * 0.38) * vAlpha;
    if (a < 0.015) discard;
    gl_FragColor = vec4(vColor * (0.72 + 0.5 * core), a);
  }
`;

interface EmberLayerProps {
  fires: Fire[];
  fields: WindFieldSet;
  hourIdx: number;
  reduceMotion: boolean;
  mobile: boolean;
}

/**
 * Fire embers: one point cloud with a per-ember shader. FRP sets size and
 * brightness (high-confidence detections are warmer and larger), each ember
 * flickers and sways a little along the sampled wind field. No trails. Under
 * reduced motion the cloud is static (uTime never advances).
 */
function EmberLayer({ fires, fields, hourIdx, reduceMotion, mobile }: EmberLayerProps) {
  const geometry = useMemo(() => {
    const bases: number[] = [];
    const colors: number[] = [];
    const drifts: number[] = [];
    const sizes: number[] = [];
    const seeds: number[] = [];
    const alphas: number[] = [];
    const rand = { value: 20270106 };

    for (let i = 0; i < fires.length; i += 1) {
      const fire = fires[i];
      if (mobile && fire.confidence !== 'high' && i % 2 === 1) continue;
      const high = fire.confidence === 'high';
      const frp = Math.max(0, Number.isFinite(fire.frp) ? fire.frp : 0);
      const level = clamp01(Math.log1p(frp) / Math.log1p(150));
      const base = surfacePoint(fire.lat, fire.lon, 0.008);
      const wind = fields.sample(fire.lat, fire.lon, hourIdx);
      const [east, north] = tangentBasis(fire.lat, fire.lon);
      let dx = east.x * wind.u + north.x * wind.v;
      let dy = east.y * wind.u + north.y * wind.v;
      let dz = east.z * wind.u + north.z * wind.v;
      const length = Math.hypot(dx, dy, dz);
      if (length > 1e-4) {
        dx /= length;
        dy /= length;
        dz /= length;
      } else {
        dx = 0;
        dy = 0;
        dz = 0;
      }
      const drift = Math.min(1.9, 0.25 + wind.speed * 0.16);
      const [r, g, b] = rgbOf(high ? '#ff7a45' : '#f0b451');
      const bright = 0.82 + 0.28 * level;
      bases.push(base[0], base[1], base[2]);
      colors.push(Math.min(1, r * bright), Math.min(1, g * bright), Math.min(1, b * bright));
      drifts.push(dx * drift, dy * drift, dz * drift);
      sizes.push(
        (high ? 3.1 + 5.0 * level : 1.9 + 2.5 * level) * (mobile ? 0.85 : 1),
      );
      seeds.push(seededRandom(rand));
      alphas.push(high ? 0.94 : 0.62);
    }

    const geo = new THREE.BufferGeometry();
    const position = new THREE.Float32BufferAttribute(bases, 3);
    geo.setAttribute('position', position);
    geo.setAttribute('aBase', position);
    geo.setAttribute('aColor', new THREE.Float32BufferAttribute(colors, 3));
    geo.setAttribute('aDrift', new THREE.Float32BufferAttribute(drifts, 3));
    geo.setAttribute('aSize', new THREE.Float32BufferAttribute(sizes, 1));
    geo.setAttribute('aSeed', new THREE.Float32BufferAttribute(seeds, 1));
    geo.setAttribute('aAlpha', new THREE.Float32BufferAttribute(alphas, 1));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 140);
    return geo;
  }, [fires, fields, hourIdx, mobile]);

  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms: { uTime: { value: 0 } },
        vertexShader: EMBER_VERTEX,
        fragmentShader: EMBER_FRAGMENT,
        transparent: true,
        depthWrite: false,
      }),
    [],
  );

  useEffect(() => () => geometry.dispose(), [geometry]);
  useEffect(() => () => material.dispose(), [material]);

  useFrame((_state, delta) => {
    if (reduceMotion) return;
    material.uniforms.uTime.value += Math.min(delta, 0.05);
  });

  return <points geometry={geometry} material={material} frustumCulled={false} renderOrder={1} />;
}

const THREAD_VERTEX = /* glsl */ `
  uniform float uTime;
  uniform float uSpeed;
  uniform float uTrail;
  uniform float uBase;
  uniform float uHighlight;
  attribute float aProgress;
  attribute float aSeed;
  varying float vAlpha;
  void main() {
    float head = fract(aSeed + uTime * uSpeed);
    float behind = fract(head - aProgress + 1.0);
    float pulse = 1.0 - smoothstep(0.0, uTrail, behind);
    vAlpha = min(1.0, uBase + pulse * uHighlight);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const THREAD_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  varying float vAlpha;
  void main() {
    if (vAlpha < 0.012) discard;
    gl_FragColor = vec4(uColor, vAlpha);
  }
`;

interface ThreadLine {
  points: [number, number][];
  progress: number[];
  seed: number;
}

/** Builds GL_LINES segments above the sphere from [lon, lat] paths. */
function buildThreadGeometry(lines: ThreadLine[], altitude: number): THREE.BufferGeometry {
  const positions: number[] = [];
  const progresses: number[] = [];
  const seeds: number[] = [];
  for (const line of lines) {
    for (let i = 1; i < line.points.length; i += 1) {
      const [lonA, latA] = line.points[i - 1];
      const [lonB, latB] = line.points[i];
      const a = surfacePoint(latA, lonA, altitude);
      const b = surfacePoint(latB, lonB, altitude);
      positions.push(a[0], a[1], a[2], b[0], b[1], b[2]);
      progresses.push(line.progress[i - 1] ?? 0, line.progress[i] ?? 1);
      seeds.push(line.seed, line.seed);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('aProgress', new THREE.Float32BufferAttribute(progresses, 1));
  geo.setAttribute('aSeed', new THREE.Float32BufferAttribute(seeds, 1));
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 140);
  return geo;
}

interface WindThreadLayerProps {
  streamlines: Streamline[];
  reduceMotion: boolean;
}

/**
 * Wind flow threads: thin patina filaments above the surface with a highlight
 * travelling along each line and fading behind it. Reduced motion draws the
 * same threads statically.
 */
function WindThreadLayer({ streamlines, reduceMotion }: WindThreadLayerProps) {
  const geometry = useMemo(() => {
    const lines: ThreadLine[] = streamlines.map((line, index) => {
      const last = Math.max(1, line.path.length - 1);
      return {
        points: line.path,
        progress: line.path.map((_, i) => i / last),
        seed: (index * 0.61803398875) % 1,
      };
    });
    return buildThreadGeometry(lines, 0.011);
  }, [streamlines]);

  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uSpeed: { value: 0.11 },
          uTrail: { value: 0.22 },
          uBase: { value: 0.14 },
          uHighlight: { value: 0.82 },
          uColor: { value: new THREE.Color('#54C6B0') },
        },
        vertexShader: THREAD_VERTEX,
        fragmentShader: THREAD_FRAGMENT,
        transparent: true,
        depthWrite: false,
      }),
    [],
  );

  useEffect(() => () => geometry.dispose(), [geometry]);
  useEffect(() => () => material.dispose(), [material]);

  useFrame((_state, delta) => {
    if (reduceMotion) return;
    material.uniforms.uTime.value += Math.min(delta, 0.05);
  });

  if (streamlines.length === 0) return null;
  return <lineSegments geometry={geometry} material={material} frustumCulled={false} renderOrder={4} />;
}

interface TrajectoryLayerProps {
  trajectory: BackTrajectory;
  reduceMotion: boolean;
}

/**
 * 48 h back-trajectory: a faint copper-vermilion thread from the origin ring
 * to the selected city, with a head travelling toward the city and a fading
 * trail behind it. The origin ring pulses once and settles.
 */
function TrajectoryLayer({ trajectory, reduceMotion }: TrajectoryLayerProps) {
  const geometry = useMemo(() => {
    const progress = trajectory.timestamps.map((stamp) =>
      clamp01(stamp / Math.max(1, trajectory.hours)),
    );
    return buildThreadGeometry(
      [{ points: trajectory.path, progress, seed: 0 }],
      0.02,
    );
  }, [trajectory]);

  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uSpeed: { value: 0.16 },
          uTrail: { value: 0.4 },
          uBase: { value: 0.26 },
          uHighlight: { value: 0.95 },
          uColor: { value: new THREE.Color('#ff8a5c') },
        },
        vertexShader: THREAD_VERTEX,
        fragmentShader: THREAD_FRAGMENT,
        transparent: true,
        depthWrite: false,
      }),
    [],
  );

  const ringGeo = useMemo(() => new THREE.RingGeometry(1.5, 2.3, 44), []);
  const ringMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: new THREE.Color('#ff6a3d'),
        transparent: true,
        opacity: 0.95,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    [],
  );
  const ring = useRef<THREE.Mesh | null>(null);
  const pulse = useRef(0);

  const ringTransform = useMemo(() => {
    const [lat, lon] = trajectory.origin;
    const position = new THREE.Vector3(...surfacePoint(lat, lon, 0.014));
    const quaternion = new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 0, 1),
      position.clone().normalize(),
    );
    return { position, quaternion };
  }, [trajectory]);

  const key = `${trajectory.endHour}:${trajectory.origin[0].toFixed(2)}:${trajectory.origin[1].toFixed(2)}`;
  useEffect(() => {
    pulse.current = 0;
  }, [key]);

  useEffect(
    () => () => {
      geometry.dispose();
      material.dispose();
      ringGeo.dispose();
      ringMat.dispose();
    },
    [geometry, material, ringGeo, ringMat],
  );

  useFrame((_state, delta) => {
    const dt = Math.min(delta, 0.05);
    if (!reduceMotion) material.uniforms.uTime.value += dt;
    pulse.current = Math.min(1.2, pulse.current + dt);
    if (ring.current) {
      const p = Math.min(1, pulse.current / 1.1);
      ring.current.scale.setScalar(reduceMotion ? 1 : 1 + 0.55 * Math.pow(1 - p, 3));
      ringMat.opacity = reduceMotion ? 0.9 : 0.35 + 0.6 * p;
    }
  });

  return (
    <group>
      <lineSegments geometry={geometry} material={material} frustumCulled={false} renderOrder={5} />
      <mesh
        ref={ring}
        geometry={ringGeo}
        material={ringMat}
        position={ringTransform.position}
        quaternion={ringTransform.quaternion}
        renderOrder={6}
      />
    </group>
  );
}

// --- Carbon lens layers -----------------------------------------------------

type Ring = number[][];

function featureOuterRings(feature: GeoFeature): Ring[] {
  const geometry = feature.geometry as { type?: string; coordinates?: unknown } | null;
  if (!geometry || !geometry.coordinates) return [];
  if (geometry.type === 'Polygon') {
    const rings = geometry.coordinates as Ring[];
    return rings.length && Array.isArray(rings[0]) ? [rings[0]] : [];
  }
  if (geometry.type === 'MultiPolygon') {
    const polygons = geometry.coordinates as Ring[][];
    return polygons.map((polygon) => polygon[0]).filter((ring) => Array.isArray(ring));
  }
  return [];
}

function ringArea(ring: Ring): number {
  let area = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i += 1) {
    area += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
  }
  return Math.abs(area) / 2;
}

function ringCentroid(ring: Ring): [number, number] {
  let a = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i += 1) {
    const cross = ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
    a += cross;
    cx += (ring[j][0] + ring[i][0]) * cross;
    cy += (ring[j][1] + ring[i][1]) * cross;
  }
  if (Math.abs(a) < 1e-9) {
    const mid = ring[Math.floor(ring.length / 2)] ?? [0, 0];
    return [mid[1], mid[0]];
  }
  return [cy / (3 * a), cx / (3 * a)];
}

/** Centroid [lat, lon] of the largest ring of a country polygon. */
function featureCentroid(feature: GeoFeature): [number, number] | null {
  const rings = featureOuterRings(feature);
  if (!rings.length) return null;
  let best = rings[0];
  let bestArea = -1;
  for (const ring of rings) {
    const area = ringArea(ring);
    if (area > bestArea) {
      bestArea = area;
      best = ring;
    }
  }
  return ringCentroid(best);
}

function pointInRing(ring: Ring, lon: number, lat: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i += 1) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    if ((yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function pointInFeature(feature: GeoFeature, lon: number, lat: number): boolean {
  return featureOuterRings(feature).some((ring) => pointInRing(ring, lon, lat));
}

const FOUNTAIN_VERTEX = /* glsl */ `
  uniform float uTime;
  attribute vec3 aBase;
  attribute vec3 aColor;
  attribute vec3 aDrift;
  attribute float aSeed;
  attribute float aSpeed;
  attribute float aHeight;
  attribute float aSize;
  attribute float aAlpha;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    float t = fract(aSeed + uTime * aSpeed);
    vec3 radial = normalize(aBase);
    vec3 pos = aBase + radial * (0.4 + t * aHeight) + aDrift * (t * t);
    vec4 mv = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = aSize * (520.0 / max(1.0, -mv.z));
    vColor = aColor;
    vAlpha = smoothstep(0.0, 0.08, t) * (1.0 - smoothstep(0.4, 1.0, t)) * aAlpha;
  }
`;

interface FountainMark {
  iso3: string;
  lat: number;
  lon: number;
  value: number;
  color: string;
}

interface FountainLayerProps {
  marks: FountainMark[];
  cap: number;
  reduceMotion: boolean;
  mobile: boolean;
}

/**
 * Emission fountains: a soft column of motes from each country's centroid.
 * The particle count scales with the country's share of the ramp cap; it is
 * drawn from the country, never from a city.
 */
function FountainLayer({ marks, cap, reduceMotion, mobile }: FountainLayerProps) {
  const geometry = useMemo(() => {
    const bases: number[] = [];
    const colors: number[] = [];
    const drifts: number[] = [];
    const seeds: number[] = [];
    const speeds: number[] = [];
    const heights: number[] = [];
    const sizes: number[] = [];
    const alphas: number[] = [];
    const rand = { value: 20270107 };
    for (const mark of marks) {
      const strength = Math.sqrt(clamp01(mark.value / (cap || 1)));
      const [r, g, b] = rgbOf(mark.color);
      const base = surfacePoint(mark.lat, mark.lon, 0.016);
      const [tangentA, tangentB] = tangentBasis(mark.lat, mark.lon);
      const count = Math.round((mobile ? 1 : 2) + (mobile ? 4 : 9) * strength);
      for (let i = 0; i < count; i += 1) {
        const angle = seededRandom(rand) * Math.PI * 2;
        const radius = (0.25 + 0.9 * strength) * (0.4 + seededRandom(rand));
        const dx = tangentA.x * Math.cos(angle) + tangentB.x * Math.sin(angle);
        const dy = tangentA.y * Math.cos(angle) + tangentB.y * Math.sin(angle);
        const dz = tangentA.z * Math.cos(angle) + tangentB.z * Math.sin(angle);
        bases.push(base[0], base[1], base[2]);
        colors.push(r, g, b);
        drifts.push(dx * radius, dy * radius, dz * radius);
        seeds.push(seededRandom(rand));
        speeds.push(0.07 + seededRandom(rand) * 0.05 + strength * 0.05);
        heights.push(1.0 + 8.5 * strength);
        sizes.push((mobile ? 2.0 : 2.4) + strength * 1.6 + seededRandom(rand) * 0.5);
        alphas.push(0.5 + strength * 0.25);
      }
    }
    const geo = new THREE.BufferGeometry();
    const position = new THREE.Float32BufferAttribute(bases, 3);
    geo.setAttribute('position', position);
    geo.setAttribute('aBase', position);
    geo.setAttribute('aColor', new THREE.Float32BufferAttribute(colors, 3));
    geo.setAttribute('aDrift', new THREE.Float32BufferAttribute(drifts, 3));
    geo.setAttribute('aSeed', new THREE.Float32BufferAttribute(seeds, 1));
    geo.setAttribute('aSpeed', new THREE.Float32BufferAttribute(speeds, 1));
    geo.setAttribute('aHeight', new THREE.Float32BufferAttribute(heights, 1));
    geo.setAttribute('aSize', new THREE.Float32BufferAttribute(sizes, 1));
    geo.setAttribute('aAlpha', new THREE.Float32BufferAttribute(alphas, 1));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 140);
    return geo;
  }, [marks, cap, mobile]);

  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms: { uTime: { value: 0 } },
        vertexShader: FOUNTAIN_VERTEX,
        fragmentShader: PLUME_FRAGMENT,
        transparent: true,
        depthWrite: false,
      }),
    [],
  );

  useEffect(() => () => geometry.dispose(), [geometry]);
  useEffect(() => () => material.dispose(), [material]);

  useFrame((_state, delta) => {
    if (reduceMotion) return;
    material.uniforms.uTime.value += Math.min(delta, 0.05);
  });

  return <points geometry={geometry} material={material} frustumCulled={false} renderOrder={2} />;
}

interface SectorFanLayerProps {
  iso3: string | null;
  center: [number, number] | null;
  sectors: CarbonCountry['sectors'] | null;
  reduceMotion: boolean;
}

/**
 * Sector fan: thin wedges rising from the selected country's centroid, ink
 * outlines on paper fills. Opens on selection; angles follow the CO₂e split.
 */
function SectorFanLayer({ iso3, center, sectors, reduceMotion }: SectorFanLayerProps) {
  const grow = useRef<THREE.Group | null>(null);
  const started = useRef(0);

  const parts = useMemo(() => {
    if (!sectors) return null;
    const items = SECTORS.map((sector) => ({ label: sector.label, value: sectors[sector.key] ?? 0 }))
      .filter((item) => item.value > 0)
      .sort((a, b) => b.value - a.value);
    const total = items.reduce((sum, item) => sum + item.value, 0);
    if (!items.length || total <= 0) return null;
    const maxShare = items[0].value / total;
    const out: Array<{ label: string; fill: THREE.BufferGeometry; line: THREE.BufferGeometry }> = [];
    let angle = Math.PI / 2;
    for (const item of items) {
      const share = item.value / total;
      const sweep = share * Math.PI * 2;
      const radius = 0.9 + 4.4 * Math.sqrt(share / maxShare);
      const steps = Math.max(2, Math.ceil(sweep / 0.14));
      const fillPoints: number[] = [];
      const arc: number[] = [];
      for (let k = 0; k <= steps; k += 1) {
        const a = angle + (sweep * k) / steps;
        const x = Math.cos(a) * radius;
        const y = Math.sin(a) * radius;
        arc.push(x, y, 0);
        if (k < steps) {
          const a2 = angle + (sweep * (k + 1)) / steps;
          fillPoints.push(0, 0, 0, x, y, 0, Math.cos(a2) * radius, Math.sin(a2) * radius, 0);
        }
      }
      angle += sweep;
      const fill = new THREE.BufferGeometry();
      fill.setAttribute('position', new THREE.Float32BufferAttribute(fillPoints, 3));
      const line = new THREE.BufferGeometry();
      line.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, ...arc], 3));
      out.push({ label: item.label, fill, line });
    }
    return out;
  }, [sectors]);

  const basis = useMemo(() => {
    if (!center) return null;
    const [lat, lon] = center;
    const radial = new THREE.Vector3(...surfacePoint(lat, lon, 0)).normalize();
    const [tangentA, tangentB] = tangentBasis(lat, lon);
    const matrix = new THREE.Matrix4().makeBasis(tangentA, tangentB, radial);
    matrix.setPosition(new THREE.Vector3(...surfacePoint(lat, lon, 0.034)));
    return matrix;
  }, [center]);

  useEffect(() => {
    started.current = performance.now();
  }, [iso3]);

  useEffect(
    () => () => {
      parts?.forEach((part) => {
        part.fill.dispose();
        part.line.dispose();
      });
    },
    [parts],
  );

  useFrame(() => {
    if (!grow.current) return;
    if (reduceMotion) {
      grow.current.scale.setScalar(1);
      return;
    }
    const progress = Math.min(1, (performance.now() - started.current) / 650);
    grow.current.scale.setScalar(Math.max(0.001, 1 - Math.pow(1 - progress, 3)));
  });

  if (!parts || !basis || !iso3) return null;

  return (
    <group matrixAutoUpdate={false} matrix={basis}>
      <group ref={grow}>
        {parts.map((part) => (
          <group key={part.label}>
            <mesh geometry={part.fill} renderOrder={5}>
              <meshBasicMaterial
                color="#e9e1ce"
                transparent
                opacity={0.66}
                side={THREE.DoubleSide}
                depthWrite={false}
              />
            </mesh>
            <lineLoop geometry={part.line} renderOrder={6}>
              <lineBasicMaterial color="#0a2224" transparent opacity={0.92} depthWrite={false} />
            </lineLoop>
          </group>
        ))}
      </group>
    </group>
  );
}

interface CarbonPickerProps {
  features: GeoFeature[];
  countries: CarbonCountry[];
  group: RefObject<THREE.Group | null>;
  drag: RefObject<DragState>;
  onSelectCountry(iso3: string): void;
}

/** Click a country on the globe: ray → lat/lon → point-in-polygon. */
function CarbonPicker({ features, countries, group, drag, onSelectCountry }: CarbonPickerProps) {
  const { gl, camera } = useThree();

  useEffect(() => {
    const element = gl.domElement;
    const raycaster = new THREE.Raycaster();
    const sphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), GLOBE_RADIUS * 1.02);
    const inverse = new THREE.Matrix4();
    const hit = new THREE.Vector3();
    const pointer = new THREE.Vector2();
    const known = new Set(countries.map((country) => country.iso3));

    const pick = (event: PointerEvent): string | null => {
      const current = group.current;
      if (!current) return null;
      const rect = element.getBoundingClientRect();
      if (!rect.width || !rect.height) return null;
      pointer.set(
        ((event.clientX - rect.left) / rect.width) * 2 - 1,
        -((event.clientY - rect.top) / rect.height) * 2 + 1,
      );
      raycaster.setFromCamera(pointer, camera);
      inverse.copy(current.matrixWorld).invert();
      const ray = raycaster.ray.clone().applyMatrix4(inverse);
      if (!ray.intersectSphere(sphere, hit)) return null;
      const radius = Math.hypot(hit.x, hit.y, hit.z) || 1;
      const lat = 90 - (Math.acos(clamp(hit.y / radius, -1, 1)) * 180) / Math.PI;
      const lon = 90 - (Math.atan2(hit.z, hit.x) * 180) / Math.PI;
      for (const feature of features) {
        const iso = String(feature.properties?.iso3 ?? '').toUpperCase();
        if (!known.has(iso)) continue;
        if (pointInFeature(feature, lon, lat)) return iso;
      }
      return null;
    };

    const onUp = (event: PointerEvent) => {
      if (event.button !== 0 || drag.current?.moved) return;
      const iso = pick(event);
      if (iso) onSelectCountry(iso);
    };

    element.addEventListener('pointerup', onUp);
    return () => element.removeEventListener('pointerup', onUp);
  }, [gl, camera, features, countries, group, drag, onSelectCountry]);

  return null;
}

interface GlobeRigProps {
  world: GeoFeature[];
  india: GeoFeature[];
  cities: City[];
  fires: Fire[];
  fields: WindFieldSet;
  streamlines: Streamline[];
  trajectory: BackTrajectory | null;
  originLabel: string | null;
  originEl: RefObject<HTMLDivElement | null>;
  mode: Mode;
  showColumns: boolean;
  selectedId: string;
  sun: THREE.Vector3;
  drag: RefObject<DragState>;
  reduceMotion: boolean;
  pollutant: PollutantKey;
  hourIdx: number;
  background: number | null;
  hoveredId: string | null;
  labelCities: City[];
  labelEls: RefObject<Map<string, HTMLDivElement | null>>;
  lens: GlobeLens;
  carbon: CarbonData | null;
  carbonMeasure: CarbonMeasure;
  carbonCountry: string | null;
  carbonCenters: Record<string, [number, number]>;
  onHover(id: string | null, x: number, y: number): void;
  onSelect(id: string): void;
  onSelectCountry(iso3: string): void;
}

function GlobeRig({
  world,
  india,
  cities,
  fires,
  fields,
  streamlines,
  trajectory,
  originLabel,
  originEl,
  mode,
  showColumns,
  selectedId,
  sun,
  drag,
  reduceMotion,
  pollutant,
  hourIdx,
  background,
  hoveredId,
  labelCities,
  labelEls,
  lens,
  carbon,
  carbonMeasure,
  carbonCountry,
  carbonCenters,
  onHover,
  onSelect,
  onSelectCountry,
}: GlobeRigProps) {
  const group = useRef<THREE.Group | null>(null);
  const { camera, size } = useThree();
  const scratch = useMemo(
    () => ({
      point: new THREE.Vector3(),
      normal: new THREE.Vector3(),
      view: new THREE.Vector3(),
      screen: new THREE.Vector3(),
    }),
    [],
  );
  const mobile = size.width <= 1100;

  const carbonActive = lens === 'carbon' && carbon != null;
  const cap = useMemo(
    () => carbonCap(carbon?.countries ?? [], carbonMeasure),
    [carbon, carbonMeasure],
  );
  const fountainMarks = useMemo<FountainMark[]>(() => {
    if (!carbonActive || !carbon) return [];
    return carbon.countries
      .map((country) => ({ country, value: carbonMeasureValue(country, carbonMeasure) }))
      .filter(
        (item): item is { country: CarbonCountry; value: number } =>
          item.value != null && item.value > 0 && carbonCenters[item.country.iso3] != null,
      )
      .sort((a, b) => b.value - a.value)
      .slice(0, 36)
      .map(({ country, value }) => {
        const [lat, lon] = carbonCenters[country.iso3];
        return { iso3: country.iso3, lat, lon, value, color: carbonColor(value, cap) };
      });
  }, [carbonActive, carbon, carbonMeasure, carbonCenters, cap]);
  const selectedCarbon = carbonActive && carbon ? findCountry(carbon.countries, carbonCountry) : null;
  const selectedCarbonCenter = selectedCarbon ? (carbonCenters[selectedCarbon.iso3] ?? null) : null;

  const globe = useMemo(() => {
    const instance = new ThreeGlobe({ waitForGlobeReady: true, animateIn: false });
    instance
      .showGlobe(true)
      .showGraticules(true)
      .showAtmosphere(true)
      .atmosphereColor('#a86d46')
      .atmosphereAltitude(0.13)
      .globeMaterial(
        new THREE.MeshPhongMaterial({
          color: new THREE.Color('#092b30'),
          emissive: new THREE.Color('#03171a'),
          specular: new THREE.Color('#194449'),
          shininess: 14,
        }),
      );
    return instance;
  }, []);

  useEffect(
    () => () => {
      globe.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        mesh.geometry?.dispose?.();
        const material = mesh.material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(material)) material.forEach((item) => item.dispose());
        else material?.dispose?.();
      });
    },
    [globe],
  );

  useEffect(() => {
    globe
      .hexPolygonsData(world)
      .hexPolygonGeoJsonGeometry('geometry')
      .hexPolygonResolution(3)
      .hexPolygonMargin(0.42)
      .hexPolygonUseDots(true)
      .hexPolygonDotResolution(1)
      .hexPolygonAltitude(0.0025)
      .hexPolygonColor(() => 'rgba(234,226,207,0.38)')
      .hexPolygonsTransitionDuration(0);
  }, [globe, world]);

  useEffect(() => {
    if (carbonActive && carbon) {
      globe
        .polygonsData(world)
        .polygonGeoJsonGeometry('geometry')
        .polygonCapColor((obj: object) => {
          const iso = String((obj as GeoFeature).properties?.iso3 ?? '').toUpperCase();
          const country = carbon.countries.find((item) => item.iso3 === iso);
          if (!country) return 'rgba(234,226,207,0.08)';
          return carbonColor(carbonMeasureValue(country, carbonMeasure), cap);
        })
        .polygonSideColor(() => 'rgba(0,0,0,0)')
        .polygonStrokeColor((obj: object) => {
          const iso = String((obj as GeoFeature).properties?.iso3 ?? '').toUpperCase();
          return iso === carbonCountry ? '#ff6a3d' : 'rgba(234,226,207,0.22)';
        })
        .polygonAltitude(() => 0.005)
        .polygonCapCurvatureResolution(3)
        .polygonsTransitionDuration(240);
      return;
    }
    globe
      .polygonsData(india)
      .polygonGeoJsonGeometry('geometry')
      .polygonCapColor(() => '#e9e1ce')
      .polygonSideColor(() => 'rgba(234,226,207,0.14)')
      .polygonStrokeColor(() => '#f6f0e2')
      .polygonAltitude(0.008)
      .polygonCapCurvatureResolution(2);
  }, [globe, india, world, carbonActive, carbon, carbonMeasure, carbonCountry, cap]);

  useEffect(() => {
    globe
      .pointsData(cities)
      .pointLat('lat')
      .pointLng('lon')
      .pointColor((obj: object) => cityPointColor(obj as City, (obj as City).id === selectedId))
      .pointRadius((obj: object) => cityPointRadius(obj as City, (obj as City).id === selectedId))
      .pointAltitude((obj: object) => ((obj as City).id === selectedId ? 0.018 : 0.01))
      .pointResolution(6)
      .pointsMerge(false)
      .pointsTransitionDuration(0);
  }, [globe, cities, selectedId]);

  // Camera framing follows viewport aspect so the globe fits narrow screens.
  useEffect(() => {
    const aspect = size.width / Math.max(1, size.height);
    const wide = size.width > 1100;
    const distance = wide ? 388 : Math.min(780, 388 / Math.max(0.42, aspect));
    camera.position.set(0, 0, distance);
    camera.lookAt(0, 0, 0);
    if (camera instanceof THREE.PerspectiveCamera) {
      camera.near = 1;
      camera.far = 2400;
      camera.updateProjectionMatrix();
    }
  }, [camera, size.width, size.height]);

  // Origins auto-fit: turn the globe so the 48 h trajectory (origin → city)
  // is centred in view. One-shot per trajectory change; dragging still works.
  useEffect(() => {
    const w = window as unknown as { __VAYU_DEBUG__?: Record<string, unknown> };
    if (mode !== 'origins' || !trajectory) {
      if (w.__VAYU_DEBUG__?.globeOriginFit) {
        w.__VAYU_DEBUG__ = { ...w.__VAYU_DEBUG__, globeOriginFit: false };
      }
      return;
    }
    const pts = trajectory.path;
    const mid = pts[Math.floor(pts.length / 2)] ?? [trajectory.origin[1], trajectory.origin[0]];
    const current = drag.current;
    if (current) {
      current.yaw = -(mid[0] * Math.PI) / 180;
      current.pitch = clampPitch((mid[1] * Math.PI) / 180);
      current.vy = 0;
      current.vx = 0;
      current.interacted = true;
    }
    w.__VAYU_DEBUG__ = {
      ...(w.__VAYU_DEBUG__ ?? {}),
      globeOriginFit: true,
      globeOriginFitLon: Number(mid[0].toFixed(1)),
      globeOriginFitLat: Number(mid[1].toFixed(1)),
    };
  }, [mode, trajectory, selectedId, drag]);

  useFrame((_state, delta) => {
    const current = drag.current;
    if (!current || !group.current) return;
    const dt = Math.min(delta, 0.05);
    const intro = current.intro + dt;
    current.intro = intro;
    const wide = size.width > 1100;

    if (!current.dragging) {
      current.yaw += current.vy;
      current.pitch = clampPitch(current.pitch + current.vx);
      const decay = Math.exp(-dt * 3.4);
      current.vy *= decay;
      current.vx *= decay;
      if (!current.interacted && !reduceMotion && intro > 1.1) {
        current.yaw += dt * IDLE_SPEED;
      }
    }

    const settle = Math.min(1, intro / 0.9);
    const ease = 1 - Math.pow(1 - settle, 3);
    group.current.rotation.set(current.pitch * ease, current.yaw - (1 - ease) * 0.35, 0);
    group.current.position.set(wide ? 14 : 0, wide ? -4 : -6, 0);

    // Project the few visible labels (selected, hovered, top values) into
    // screen space and hide the ones on the far side of the sphere.
    const labels = labelEls.current;
    if (labels && labelCities.length) {
      group.current.updateMatrixWorld();
      for (const city of labelCities) {
        const el = labels.get(city.id);
        if (!el) continue;
        const base = surfacePoint(city.lat, city.lon, 0.026);
        scratch.point.set(base[0], base[1], base[2]).applyMatrix4(group.current.matrixWorld);
        scratch.normal.copy(scratch.point).sub(group.current.position);
        scratch.view.copy(camera.position).sub(scratch.point);
        const facing = scratch.normal.dot(scratch.view) > 0;
        scratch.screen.copy(scratch.point).project(camera);
        const x = (scratch.screen.x * 0.5 + 0.5) * size.width;
        const y = (-scratch.screen.y * 0.5 + 0.5) * size.height;
        el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -100%)`;
        el.style.opacity = facing ? '1' : '0';
      }
    }

    // Project the "48 h earlier" origin label while the trajectory is visible.
    const origin = originEl.current;
    if (origin && trajectory && originLabel) {
      group.current.updateMatrixWorld();
      const base = surfacePoint(trajectory.origin[0], trajectory.origin[1], 0.03);
      scratch.point.set(base[0], base[1], base[2]).applyMatrix4(group.current.matrixWorld);
      scratch.normal.copy(scratch.point).sub(group.current.position);
      scratch.view.copy(camera.position).sub(scratch.point);
      const facing = scratch.normal.dot(scratch.view) > 0;
      scratch.screen.copy(scratch.point).project(camera);
      const x = (scratch.screen.x * 0.5 + 0.5) * size.width;
      const y = (-scratch.screen.y * 0.5 + 0.5) * size.height;
      origin.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -145%)`;
      origin.style.opacity = facing ? '1' : '0';
    }
  });

  return (
    <group ref={group}>
      <primitive object={globe} />
      {carbonActive ? (
        <>
          <FountainLayer
            marks={fountainMarks}
            cap={cap}
            reduceMotion={reduceMotion}
            mobile={mobile}
          />
          <SectorFanLayer
            iso3={selectedCarbon?.iso3 ?? null}
            center={selectedCarbonCenter}
            sectors={selectedCarbon?.sectors ?? null}
            reduceMotion={reduceMotion}
          />
          <CarbonPicker
            features={world}
            countries={carbon?.countries ?? []}
            group={group}
            drag={drag}
            onSelectCountry={onSelectCountry}
          />
        </>
      ) : (
        <>
          <EmberLayer
            fires={fires}
            fields={fields}
            hourIdx={hourIdx}
            reduceMotion={reduceMotion}
            mobile={mobile}
          />
          <WindThreadLayer streamlines={streamlines} reduceMotion={reduceMotion} />
          {trajectory && <TrajectoryLayer trajectory={trajectory} reduceMotion={reduceMotion} />}
          {showColumns && (
            <>
              <HaloLayer
                cities={cities}
                pollutant={pollutant}
                hourIdx={hourIdx}
                background={background}
                selectedId={selectedId}
                hoveredId={hoveredId}
                mobile={mobile}
              />
              <PlumeLayer
                cities={cities}
                pollutant={pollutant}
                hourIdx={hourIdx}
                background={background}
                selectedId={selectedId}
                hoveredId={hoveredId}
                reduceMotion={reduceMotion}
                mobile={mobile}
              />
            </>
          )}
        </>
      )}
      <NightOverlay direction={sun} />
      <RimGlow />
      {!carbonActive && (
        <GlobePicker
          cities={cities}
          group={group}
          drag={drag}
          onHover={onHover}
          onSelect={onSelect}
        />
      )}
    </group>
  );
}

export default function GlobeScene({
  data,
  hourIdx,
  selectedId,
  pollutant,
  background,
  reduceMotion,
  mode,
  showColumns,
  firesVisible,
  streamlines,
  trajectory,
  originLabel,
  windFields,
  lens,
  carbon,
  carbonMeasure,
  carbonCountry,
  onSelectCity,
  onSelectCountry,
  onReady,
}: GlobeSceneProps) {
  const { meta, cities, fires } = data;
  const { hours } = meta;
  const def = POLLUTANT_BY_KEY[pollutant];
  const [world, setWorld] = useState<GeoFeature[] | null>(null);
  const [india, setIndia] = useState<GeoFeature[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [hover, setHover] = useState<{ id: string; x: number; y: number } | null>(null);
  const hoverIdRef = useRef<string | null>(null);
  const labelEls = useRef<Map<string, HTMLDivElement | null>>(new Map());
  const originEl = useRef<HTMLDivElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);

  const handleHover = useCallback((id: string | null, x: number, y: number) => {
    if (id === hoverIdRef.current) return;
    hoverIdRef.current = id;
    setHover(id ? { id, x, y } : null);
    rootRef.current?.classList.toggle('is-hovering-city', id != null);
  }, []);

  const handleSelect = useCallback(
    (id: string) => {
      onSelectCity(id);
    },
    [onSelectCity],
  );

  const labelCities = useMemo(() => {
    // Labels follow the Air lens (the Indian cities the rail and card describe);
    // world cities are hover-only until the world card arrives.
    const scored = cities
      .filter((city) => (city.scope ?? 'india') === 'india')
      .map((city) => ({ city, value: city.series[def.series][hourIdx] ?? null }))
      .filter(
        (item): item is { city: City; value: number } =>
          item.value != null && Number.isFinite(item.value),
      );
    scored.sort((a, b) => b.value - a.value);
    const picked = new Map<string, City>();
    for (const item of scored.slice(0, 3)) picked.set(item.city.id, item.city);
    const selected = cities.find((city) => city.id === selectedId);
    if (selected) picked.set(selected.id, selected);
    if (hover) {
      const hovered = cities.find((city) => city.id === hover.id);
      if (hovered) picked.set(hovered.id, hovered);
    }
    return [...picked.values()];
  }, [cities, def.series, hourIdx, selectedId, hover]);

  const carbonCenters = useMemo(() => {
    const centers: Record<string, [number, number]> = {};
    if (!world) return centers;
    for (const feature of world) {
      const iso = String(feature.properties?.iso3 ?? '').toUpperCase();
      if (!iso) continue;
      const center = featureCentroid(feature);
      if (center) centers[iso] = center;
    }
    return centers;
  }, [world]);

  useEffect(() => {
    if (lens === 'carbon') {
      hoverIdRef.current = null;
      setHover(null);
    }
  }, [lens]);
  const drag = useRef<DragState>({
    yaw: INITIAL_YAW,
    pitch: INITIAL_PITCH,
    vy: 0,
    vx: 0,
    dragging: false,
    lastX: 0,
    lastY: 0,
    interacted: false,
    intro: 0,
    moved: false,
  });
  const readySent = useRef(false);

  useEffect(() => {
    let alive = true;
    const base = import.meta.env.BASE_URL;
    Promise.all([
      fetch(`${base}geo/world-countries.geojson`).then((res) => {
        if (!res.ok) throw new Error(`world countries: HTTP ${res.status}`);
        return res.json() as Promise<GeoCollection>;
      }),
      fetch(`${base}geo/india.geojson`).then((res) => {
        if (!res.ok) throw new Error(`india boundary: HTTP ${res.status}`);
        return res.json() as Promise<GeoCollection>;
      }),
    ])
      .then(([worldGeo, indiaGeo]) => {
        if (!alive) return;
        setWorld(worldGeo.features);
        setIndia(indiaGeo.features);
      })
      .catch((error: unknown) => {
        if (!alive) return;
        setFailed(true);
        const w = window as unknown as { __VAYU_DEBUG__?: Record<string, unknown> };
        w.__VAYU_DEBUG__ = {
          ...(w.__VAYU_DEBUG__ ?? {}),
          globeError: error instanceof Error ? error.message : 'globe geometry failed',
        };
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!world || !india) return;
    const timer = window.setTimeout(() => {
      if (readySent.current) return;
      readySent.current = true;
      const w = window as unknown as { __VAYU_DEBUG__?: Record<string, unknown> };
      w.__VAYU_DEBUG__ = {
        ...(w.__VAYU_DEBUG__ ?? {}),
        ready: true,
        view: 'globe',
        globeReady: true,
        hourIdx,
        nowIdx: meta.nowIndex,
        selectedId,
        pollutant,
        globePollutant: def.label,
        globeCities: cities.length,
        globeFires: fires.length,
        globeWorldFeatures: world.length,
        globeIndiaFeatures: india.length,
        globeFiresShown: firesVisible.length,
        globeWindThreads: streamlines.length,
        globeTrajectory: trajectory != null,
        globeMode: mode,
        globeLens: lens,
        globeWorldFills: lens === 'carbon' ? (carbon?.countries.length ?? 0) : 0,
        globeCarbonCap: lens === 'carbon' ? carbonCap(carbon?.countries ?? [], carbonMeasure) : null,
      };
      onReady?.();
    }, 650);
    return () => window.clearTimeout(timer);
    // Ready fires once the geometry is loaded for this mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [world, india]);

  useEffect(() => {
    if (!world || !india) return;
    const w = window as unknown as { __VAYU_DEBUG__?: Record<string, unknown> };
    w.__VAYU_DEBUG__ = {
      ...(w.__VAYU_DEBUG__ ?? {}),
      view: 'globe',
      hourIdx,
      selectedId,
      pollutant,
      globePollutant: def.label,
      globeHovered: hover?.id ?? null,
      globeReady: readySent.current,
      globeMode: mode,
      globeFiresShown: firesVisible.length,
      globeWindThreads: streamlines.length,
      globeTrajectory: trajectory != null,
      globeOriginLabel: trajectory ? originLabel : null,
      globeLens: lens,
      globeWorldFills: lens === 'carbon' ? (carbon?.countries.length ?? 0) : 0,
      globeCarbonCap: lens === 'carbon' ? carbonCap(carbon?.countries ?? [], carbonMeasure) : null,
      globeCarbonCountry: lens === 'carbon' ? carbonCountry : null,
      globeCarbonMeasure: lens === 'carbon' ? carbonMeasure : null,
    };
  }, [
    world,
    india,
    hourIdx,
    selectedId,
    pollutant,
    def.label,
    hover,
    mode,
    firesVisible,
    streamlines,
    trajectory,
    originLabel,
    lens,
    carbon,
    carbonMeasure,
    carbonCountry,
  ]);

  useEffect(() => {
    if (selectedId) drag.current.interacted = true;
  }, [selectedId]);

  useEffect(() => {
    if (reduceMotion) drag.current.interacted = true;
  }, [reduceMotion]);

  useEffect(() => {
    const element = rootRef.current;
    if (!element) return;

    const onDown = (event: PointerEvent) => {
      if (event.button !== 0) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest('button, a, input, [role="dialog"], .palette')) return;
      drag.current.dragging = true;
      drag.current.interacted = true;
      drag.current.moved = false;
      drag.current.lastX = event.clientX;
      drag.current.lastY = event.clientY;
      drag.current.vy = 0;
      drag.current.vx = 0;
      element.classList.add('is-dragging');
    };
    const onMove = (event: PointerEvent) => {
      const current = drag.current;
      if (!current.dragging) return;
      const dx = event.clientX - current.lastX;
      const dy = event.clientY - current.lastY;
      current.lastX = event.clientX;
      current.lastY = event.clientY;
      if (Math.abs(dx) + Math.abs(dy) > 0) current.moved = true;
      const yawStep = dx * 0.0052;
      const pitchStep = dy * 0.0038;
      current.yaw += yawStep;
      current.pitch = clampPitch(current.pitch + pitchStep);
      current.vy = yawStep * 0.55;
      current.vx = pitchStep * 0.55;
    };
    const onUp = () => {
      const current = drag.current;
      if (!current.dragging) return;
      current.dragging = false;
      element.classList.remove('is-dragging');
      if (current.moved) {
        current.vy = 0;
        current.vx = 0;
      }
    };

    element.addEventListener('pointerdown', onDown);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      element.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, []);

  if (failed) {
    throw new Error('Globe geometry could not be loaded');
  }

  const sun = useMemo(() => subsolarDirection(hours, hourIdx), [hours, hourIdx]);
  const maxDpr = typeof window !== 'undefined' && window.innerWidth <= 560 ? 1.5 : 1.75;
  const ready = world != null && india != null;

  return (
    <div
      ref={rootRef}
      className={`globe-scene ${ready ? 'is-ready' : ''}`}
      aria-label="Globe view of VAYU"
      role="application"
    >
      <div className="globe-scene__stars" aria-hidden="true" />
      {ready ? (
        <Canvas
          dpr={[1, maxDpr]}
          gl={{ antialias: true, alpha: true, powerPreference: 'high-performance' }}
          camera={{ fov: 35, near: 1, far: 2400, position: [0, 0, 388] }}
          onCreated={({ gl }) => {
            gl.setClearColor(0x000000, 0);
          }}
        >
          <ambientLight intensity={0.72} />
          <directionalLight position={[sun.x * 300, sun.y * 300, sun.z * 300]} intensity={1.1} color="#fff0d8" />
          <Stars />
          <GlobeRig
            world={world}
            india={india}
            cities={cities}
            fires={firesVisible}
            fields={windFields}
            streamlines={streamlines}
            trajectory={trajectory}
            originLabel={originLabel}
            originEl={originEl}
            mode={mode}
            showColumns={showColumns}
            selectedId={selectedId}
            sun={sun}
            drag={drag}
            reduceMotion={reduceMotion}
            pollutant={pollutant}
            hourIdx={hourIdx}
            background={background}
            hoveredId={hover?.id ?? null}
            labelCities={lens === 'air' ? labelCities : []}
            labelEls={labelEls}
            lens={lens}
            carbon={carbon}
            carbonMeasure={carbonMeasure}
            carbonCountry={carbonCountry}
            carbonCenters={carbonCenters}
            onHover={handleHover}
            onSelect={handleSelect}
            onSelectCountry={onSelectCountry}
          />
        </Canvas>
      ) : (
        <div className="globe-scene__loading" role="status">
          Drawing the globe…
        </div>
      )}
      {ready && lens === 'air' && trajectory && originLabel && (
        <div ref={originEl} className="globe-origin-label" aria-hidden="true">
          <span className="globe-origin-label__mark" />
          <span>{originLabel}</span>
        </div>
      )}
      {ready && lens === 'air' && (
        <div className="globe-labels" aria-hidden="true">
          {labelCities.map((city) => {
            const value = city.series[def.series][hourIdx] ?? null;
            return (
              <div
                key={city.id}
                ref={(el) => {
                  if (el) labelEls.current.set(city.id, el);
                  else labelEls.current.delete(city.id);
                }}
                className={`globe-label ${city.id === selectedId ? 'is-selected' : ''} ${city.id === hover?.id ? 'is-hovered' : ''}`}
              >
                <span className="globe-label__name">{city.name}</span>
                <span className="globe-label__value">
                  {formatPollutantValue(def, value)} <small>{def.unit}</small>
                </span>
              </div>
            );
          })}
        </div>
      )}
      {hover &&
        (() => {
          const city = cities.find((item) => item.id === hover.id);
          if (!city) return null;
          const value = city.series[def.series][hourIdx] ?? null;
          const band = bandForPollutant(def, value, background);
          const iso = hours[hourIdx] ?? '';
          const hourLabel = iso ? `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC` : '';
          return (
            <div className="globe-tip" role="status" style={{ left: hover.x + 16, top: hover.y + 16 }}>
              <strong>{city.name}</strong>
              <span>
                {def.label} {formatPollutantValue(def, value)} {def.unit}
              </span>
              <small>
                {band ? `${band.label} · ` : ''}
                {hourLabel} · modelled, CAMS
              </small>
            </div>
          );
        })()}
      <div className="globe-scene__vignette" aria-hidden="true" />
      <p className="globe-scene__credit">
        Boundaries: Survey of India via DataMeet · World: Natural Earth 110m · Air &amp; weather:
        Open-Meteo / CAMS · Fires: NASA FIRMS
        {lens === 'carbon' ? ' · Carbon: Our World in Data CO₂ dataset (CC BY 4.0)' : ''} · Drag to
        turn · {lens === 'carbon' ? 'Click a country to open its card' : 'Click a city to select'}
      </p>
    </div>
  );
}
