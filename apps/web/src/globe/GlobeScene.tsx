// VAYU globe shell. Uses three-globe (MIT) as an npm dependency; the night-side,
// rim-glow and fire layers below are original shaders. No github-globe code is copied.
// See THIRD_PARTY_NOTICES.md.
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import ThreeGlobe from 'three-globe';
import * as THREE from 'three';
import type { AtlasData, City, Fire } from '../data/types';
import { clamp } from '../lib/format';

interface GlobeSceneProps {
  data: AtlasData;
  hourIdx: number;
  selectedId: string;
  reduceMotion: boolean;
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

function FireLayer({ fires }: { fires: Fire[] }) {
  const high = useMemo(() => {
    const rows = fires.filter((fire) => fire.confidence === 'high');
    const positions = new Float32Array(rows.length * 3);
    rows.forEach((fire, index) => {
      positions.set(surfacePoint(fire.lat, fire.lon, 0.007), index * 3);
    });
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const material = new THREE.PointsMaterial({
      color: new THREE.Color('#ff5a2e'),
      size: 2.1,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0.86,
      depthWrite: false,
    });
    return new THREE.Points(geometry, material);
  }, [fires]);

  const nominal = useMemo(() => {
    const rows = fires.filter((fire) => fire.confidence !== 'high');
    const positions = new Float32Array(rows.length * 3);
    rows.forEach((fire, index) => {
      positions.set(surfacePoint(fire.lat, fire.lon, 0.007), index * 3);
    });
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const material = new THREE.PointsMaterial({
      color: new THREE.Color('#f0b451'),
      size: 1.45,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
    });
    return new THREE.Points(geometry, material);
  }, [fires]);

  useEffect(
    () => () => {
      for (const points of [high, nominal]) {
        points.geometry.dispose();
        (points.material as THREE.Material).dispose();
      }
    },
    [high, nominal],
  );

  return (
    <>
      <primitive object={high} />
      <primitive object={nominal} />
    </>
  );
}

interface GlobeRigProps {
  world: GeoFeature[];
  india: GeoFeature[];
  cities: City[];
  fires: Fire[];
  selectedId: string;
  sun: THREE.Vector3;
  drag: RefObject<DragState>;
  reduceMotion: boolean;
}

function GlobeRig({ world, india, cities, fires, selectedId, sun, drag, reduceMotion }: GlobeRigProps) {
  const group = useRef<THREE.Group | null>(null);
  const { camera, size } = useThree();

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
    globe
      .polygonsData(india)
      .polygonGeoJsonGeometry('geometry')
      .polygonCapColor(() => '#e9e1ce')
      .polygonSideColor(() => 'rgba(234,226,207,0.14)')
      .polygonStrokeColor(() => '#f6f0e2')
      .polygonAltitude(0.008)
      .polygonCapCurvatureResolution(2);
  }, [globe, india]);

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
  });

  return (
    <group ref={group}>
      <primitive object={globe} />
      <FireLayer fires={fires} />
      <NightOverlay direction={sun} />
      <RimGlow />
    </group>
  );
}

export default function GlobeScene({
  data,
  hourIdx,
  selectedId,
  reduceMotion,
  onReady,
}: GlobeSceneProps) {
  const { meta, cities, fires } = data;
  const { hours } = meta;
  const [world, setWorld] = useState<GeoFeature[] | null>(null);
  const [india, setIndia] = useState<GeoFeature[] | null>(null);
  const [failed, setFailed] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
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
        globeCities: cities.length,
        globeFires: fires.length,
        globeWorldFeatures: world.length,
        globeIndiaFeatures: india.length,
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
      globeReady: readySent.current,
    };
  }, [world, india, hourIdx, selectedId]);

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
            fires={fires}
            selectedId={selectedId}
            sun={sun}
            drag={drag}
            reduceMotion={reduceMotion}
          />
        </Canvas>
      ) : (
        <div className="globe-scene__loading" role="status">
          Drawing the globe…
        </div>
      )}
      <div className="globe-scene__vignette" aria-hidden="true" />
      <p className="globe-scene__credit">
        Boundaries: Survey of India via DataMeet · World: Natural Earth 110m · Air &amp; weather:
        Open-Meteo / CAMS · Fires: NASA FIRMS · Drag to turn
      </p>
    </div>
  );
}
