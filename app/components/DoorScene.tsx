"use client";
// R3F animates by mutating three.js objects inside useFrame, which the React Compiler's
// immutability rule cannot model; keep this file out of the compiler and that rule.
"use no memo";
/* eslint-disable react-hooks/immutability */

/**
 * <DoorScene doors={5} />: the round screen's 3D scene, ported from reference/door-scene-prototype.html.
 * Primitives only (no model or texture files), shared materials, DPR capped at 2 with AdaptiveDpr,
 * players drawn as one instanced mesh. Purely presentational: all game state comes in as props.
 */
import { AdaptiveDpr } from "@react-three/drei";
import { Canvas, useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import * as THREE from "three";
import { DOOR_COLORS } from "@/lib/config";

export type DoorSceneProps = {
  doors?: number;
  /** Door highlighted on this screen only (the local selection or the sealed pick). */
  selected: number | null;
  sealed: boolean;
  /** Winning door once the round is settled; it swings open. */
  winner: number | null;
  winCount: number | null;
  players: number;
  /** Doors respond to hover/tap only while this is true. */
  interactive: boolean;
  onSelect: (door: number) => void;
};

const SPREAD = 1.7;
const SPACING = 1.8;
const MAX_ORBS = 50;

const radiusFor = (n: number) => Math.max(4.2, (SPACING * (n - 1)) / SPREAD);

const REDUCED = "(prefers-reduced-motion: reduce)";
function useReducedMotion() {
  return useSyncExternalStore(
    (on) => {
      const m = window.matchMedia(REDUCED);
      m.addEventListener("change", on);
      return () => m.removeEventListener("change", on);
    },
    () => window.matchMedia(REDUCED).matches,
    () => false,
  );
}

/** Seeded PRNG (mulberry32): the scene's "random" layout is pure and the same on every load. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ------------------------------------------------------------------ canvas-drawn sprites (no files)

function textTexture(text: string, o: { w: number; h: number; color: string; font: string; pill?: boolean }) {
  const c = document.createElement("canvas");
  c.width = o.w;
  c.height = o.h;
  const g = c.getContext("2d")!;
  if (o.pill) {
    const r = o.h / 2;
    g.fillStyle = "rgba(20,16,46,.86)";
    g.beginPath();
    g.moveTo(r, 0);
    g.arcTo(o.w, 0, o.w, o.h, r);
    g.arcTo(o.w, o.h, 0, o.h, r);
    g.arcTo(0, o.h, 0, 0, r);
    g.arcTo(0, 0, o.w, 0, r);
    g.fill();
  }
  g.fillStyle = o.color;
  g.font = o.font;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(text, o.w / 2, o.h / 2 + o.h * 0.04);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function lockTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d")!;
  g.fillStyle = "#ffc857";
  g.beginPath();
  g.arc(64, 64, 60, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = "#2a1c05";
  g.lineWidth = 10;
  g.lineCap = "round";
  g.beginPath();
  g.arc(64, 56, 20, Math.PI, 0);
  g.lineTo(84, 66);
  g.moveTo(44, 56);
  g.lineTo(44, 66);
  g.stroke();
  g.fillStyle = "#2a1c05";
  g.fillRect(34, 62, 60, 40);
  g.fillStyle = "#ffc857";
  g.beginPath();
  g.arc(64, 78, 6, 0, Math.PI * 2);
  g.fill();
  g.fillRect(61, 80, 6, 12);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function spillTexture() {
  const c = document.createElement("canvas");
  c.width = 8;
  c.height = 128;
  const g = c.getContext("2d")!;
  const gr = g.createLinearGradient(0, 0, 0, 128);
  // flipY maps the canvas bottom to v=0, the door edge, so the light is brightest there.
  gr.addColorStop(0, "rgba(255,214,140,0)");
  gr.addColorStop(1, "rgba(255,226,160,1)");
  g.fillStyle = gr;
  g.fillRect(0, 0, 8, 128);
  return new THREE.CanvasTexture(c);
}

// ------------------------------------------------------------------ shared geometry and materials

function useShared() {
  return useMemo(() => {
    const stone = (hex: number) => new THREE.MeshStandardMaterial({ color: hex, flatShading: true, roughness: 0.95, metalness: 0 });
    const spillG = new THREE.BufferGeometry();
    spillG.setAttribute("position", new THREE.Float32BufferAttribute([-0.62, 0, 0, 0.62, 0, 0, 1.5, 0, 3.3, -1.5, 0, 3.3], 3));
    spillG.setAttribute("uv", new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
    spillG.setIndex([0, 2, 1, 0, 3, 2]);
    return {
      stone,
      frameMat: stone(0xb4aecb),
      knobMat: new THREE.MeshStandardMaterial({ color: 0xffc857, flatShading: true, roughness: 0.5, metalness: 0.3 }),
      postG: new THREE.BoxGeometry(0.16, 2.6, 0.32),
      lintelG: new THREE.BoxGeometry(1.6, 0.2, 0.36),
      stepG: new THREE.BoxGeometry(1.6, 0.08, 0.5),
      panelG: new THREE.BoxGeometry(1.24, 2.5, 0.1),
      insetG: new THREE.BoxGeometry(0.86, 0.9, 0.03),
      knobG: new THREE.IcosahedronGeometry(0.075, 0),
      glowG: new THREE.PlaneGeometry(1.28, 2.5),
      hitG: new THREE.BoxGeometry(1.6, 3, 0.7),
      ringG: new THREE.RingGeometry(0.62, 0.8, 28),
      spillG,
      spillTex: spillTexture(),
      lockTex: lockTexture(),
    };
  }, []);
}
type Shared = ReturnType<typeof useShared>;

// ------------------------------------------------------------------ one door

type DoorProps = {
  index: number;
  n: number;
  R: number;
  shared: Shared;
  mine: boolean;
  sealed: boolean;
  won: boolean;
  winCount: number | null;
  hovered: boolean;
  calm: boolean;
};

function Door({ index, n, R, shared, mine, sealed, won, winCount, hovered, calm }: DoorProps) {
  const th = n === 1 ? 0 : -SPREAD / 2 + (SPREAD * index) / (n - 1);
  const col = useMemo(() => new THREE.Color(DOOR_COLORS[index % DOOR_COLORS.length]), [index]);
  const mats = useMemo(
    () => ({
      panel: new THREE.MeshStandardMaterial({ color: col, flatShading: true, roughness: 0.8, emissive: col, emissiveIntensity: 0 }),
      inset: new THREE.MeshStandardMaterial({ color: col.clone().multiplyScalar(0.78), flatShading: true, roughness: 0.85, emissive: col, emissiveIntensity: 0 }),
      glow: new THREE.MeshBasicMaterial({ color: 0x120f2a }),
      ring: new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }),
      spill: new THREE.MeshBasicMaterial({ map: shared.spillTex, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }),
      lock: new THREE.SpriteMaterial({ map: shared.lockTex, transparent: true, depthTest: false }),
    }),
    [col, shared],
  );
  const numTex = useMemo(() => textTexture(String(index + 1), { w: 128, h: 128, color: "#f6f1e7", font: "700 80px Unbounded, sans-serif" }), [index]);
  const resultTex = useMemo(
    () => (won && winCount != null ? textTexture(`picked by ${winCount}`, { w: 512, h: 128, color: "#ffc857", font: "500 52px Unbounded, sans-serif", pill: true }) : null),
    [won, winCount],
  );
  useEffect(() => () => {
    Object.values(mats).forEach((m) => m.dispose());
    numTex.dispose();
  }, [mats, numTex]);
  useEffect(() => () => resultTex?.dispose(), [resultTex]);

  const tilt = useRef<THREE.Group>(null!);
  const pivot = useRef<THREE.Group>(null!);
  const lock = useRef<THREE.Sprite>(null!);
  const light = useRef<THREE.PointLight>(null!);
  const result = useRef<THREE.Sprite>(null);
  const s = useRef({ sel: 0, hov: 0, open: 0, lockV: 0, glow: 0, res: 0 });

  useFrame(({ clock }, dt) => {
    const t = clock.elapsedTime;
    const k = calm ? 1 : 1 - Math.exp(-dt * 9);
    const slow = calm ? 1 : 1 - Math.exp(-dt * 2.6);
    const v = s.current;
    v.sel += ((mine ? 1 : 0) - v.sel) * k;
    v.hov += ((hovered ? 1 : 0) - v.hov) * k;
    v.lockV += ((mine && sealed ? 1 : 0) - v.lockV) * k;
    v.open += ((won ? 1 : 0) - v.open) * slow;
    v.glow += ((won ? 1 : 0) - v.glow) * slow;
    const pulse = mine && !sealed && !calm ? 0.12 * Math.sin(t * 4.5) : 0;
    const e = 0.14 * v.hov + (sealed ? 0.36 : 0.5) * v.sel + pulse * v.sel;
    mats.panel.emissiveIntensity = e;
    mats.inset.emissiveIntensity = e;
    tilt.current.rotation.x = 0.075 * v.sel; // glow and tilt toward you
    tilt.current.position.y = 0.06 * v.sel;
    mats.ring.opacity = 0.85 * v.sel;
    const ls = Math.max(0.5 * v.lockV * (1 + 0.25 * Math.sin(Math.min(1, v.lockV) * Math.PI)), 0.001);
    lock.current.scale.set(ls, ls, 1);
    let o = v.open;
    o = o * o * (3 - 2 * o);
    pivot.current.rotation.y = -1.9 * o; // swing on the hinge
    mats.glow.color.setRGB(0.07 + 0.93 * v.glow, 0.06 + 0.84 * v.glow, 0.16 + 0.5 * v.glow);
    light.current.intensity = 2.4 * v.glow;
    mats.spill.opacity = 0.75 * v.glow;
    if (result.current) {
      v.res += (1 - v.res) * slow;
      (result.current.material as THREE.SpriteMaterial).opacity = v.res;
      result.current.position.y = 4.0 + (calm ? 0 : 0.07 * Math.sin(t * 1.8));
    } else v.res = 0;
  });

  return (
    <group position={[R * Math.sin(th), 0, -R * Math.cos(th)]} rotation={[0, -th, 0]}>
      <group ref={tilt}>
        <mesh geometry={shared.postG} material={shared.frameMat} position={[-0.72, 1.3, 0]} />
        <mesh geometry={shared.postG} material={shared.frameMat} position={[0.72, 1.3, 0]} />
        <mesh geometry={shared.lintelG} material={shared.frameMat} position={[0, 2.7, 0]} />
        <mesh geometry={shared.glowG} material={mats.glow} position={[0, 1.33, -0.08]} />
        <group ref={pivot} position={[-0.62, 0, 0]}>
          <mesh geometry={shared.panelG} material={mats.panel} position={[0.62, 1.33, 0]} />
          <mesh geometry={shared.insetG} material={mats.inset} position={[0.62, 1.92, 0.055]} />
          <mesh geometry={shared.insetG} material={mats.inset} position={[0.62, 0.78, 0.055]} />
          <mesh geometry={shared.knobG} material={shared.knobMat} position={[1.1, 1.3, 0.11]} />
          <sprite ref={lock} material={mats.lock} position={[0.62, 1.36, 0.2]} scale={[0.001, 0.001, 1]} renderOrder={5} />
        </group>
      </group>
      <mesh geometry={shared.stepG} material={shared.frameMat} position={[0, 0.04, 0.05]} />
      <sprite position={[0, 3.25, 0]} scale={[0.62, 0.62, 1]}>
        <spriteMaterial map={numTex} transparent depthWrite={false} />
      </sprite>
      <mesh geometry={shared.ringG} material={mats.ring} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.03, 1.05]} />
      <mesh geometry={shared.spillG} material={mats.spill} position={[0, 0.025, 0.05]} />
      {/* decay 1 approximates the prototype's legacy (non-physical) falloff near the door */}
      <pointLight ref={light} color={0xffd28a} intensity={0} distance={11} decay={1} position={[0, 1.6, 0.9]} />
      {resultTex && (
        <sprite ref={result} position={[0, 4.0, 0.2]} scale={[2, 0.5, 1]}>
          <spriteMaterial map={resultTex} transparent opacity={0} depthWrite={false} />
        </sprite>
      )}
    </group>
  );
}

// ------------------------------------------------------------------ platform, shards, stars

function Platform({ R, shared, calm }: { R: number; shared: Shared; calm: boolean }) {
  const Rp = R + 1.5;
  const shards = useRef<THREE.Group>(null!);
  const data = useMemo(() => {
    const random = rng(7);
    const sh = Array.from({ length: 7 }, (_, k) => {
      const a = (k / 7) * Math.PI * 2 + 0.6;
      const rr = Rp + 1.6 + random() * 2.5;
      return { pos: [Math.sin(a) * rr, -1.5 + random() * 3, Math.cos(a) * rr - 1] as const, size: 0.25 + random() * 0.45, p: random() * 6.28 };
    });
    const stars: number[] = [];
    for (let k = 0; k < 150; k++) {
      const az = random() * 6.28, el = 0.12 + random() * 1.1, d = 70;
      stars.push(Math.sin(az) * Math.cos(el) * d, Math.sin(el) * d, -Math.abs(Math.cos(az)) * Math.cos(el) * d);
    }
    return { sh, stars: new Float32Array(stars) };
  }, [Rp]);
  const mats = useMemo(() => ({ slab: shared.stone(0x6c6890), inlay: shared.stone(0x7c78a0), under: shared.stone(0x3f3a62), shard: shared.stone(0x5a557c) }), [shared]);

  useFrame(({ clock }) => {
    if (calm) return;
    const t = clock.elapsedTime;
    shards.current.children.forEach((m, i) => {
      const d = data.sh[i];
      m.position.y = d.pos[1] + 0.25 * Math.sin(t * 0.5 + d.p);
      m.rotation.y = t * 0.1 + d.p;
    });
  });

  return (
    <group>
      <mesh material={mats.slab} position={[0, -0.25, 0]}>
        <cylinderGeometry args={[Rp, Rp * 0.9, 0.5, 11]} />
      </mesh>
      <mesh material={mats.inlay} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.012, 0]}>
        <circleGeometry args={[R * 0.68, 11]} />
      </mesh>
      <mesh material={mats.under} rotation={[Math.PI, 0, 0]} position={[0, -0.5 - Rp * 0.475, 0]}>
        <coneGeometry args={[Rp * 0.9, Rp * 0.95, 11]} />
      </mesh>
      <group ref={shards}>
        {data.sh.map((d, i) => (
          <mesh key={i} material={mats.shard} position={d.pos as unknown as [number, number, number]}>
            <icosahedronGeometry args={[d.size, 0]} />
          </mesh>
        ))}
      </group>
      <points>
        <bufferGeometry>
          <bufferAttribute attach="attributes-position" args={[data.stars, 3]} />
        </bufferGeometry>
        <pointsMaterial color={0xf6f1e7} size={0.35} transparent opacity={0.7} />
      </points>
    </group>
  );
}

// ------------------------------------------------------------------ players: one instanced mesh

function Orbs({ count, R, calm }: { count: number; R: number; calm: boolean }) {
  const ref = useRef<THREE.InstancedMesh>(null!);
  const seeds = useMemo(() => {
    const random = rng(42);
    return Array.from({ length: MAX_ORBS }, () => [random(), random(), random() * 6.28, 0.3 + random() * 0.5, random() * 6.28]);
  }, []);
  const born = useRef<number[]>(Array(MAX_ORBS).fill(-1));
  const dummy = useMemo(() => new THREE.Object3D(), []);

  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    const n = Math.min(count, MAX_ORBS);
    ref.current.count = n;
    for (let i = n; i < MAX_ORBS; i++) born.current[i] = -1;
    for (let i = 0; i < n; i++) {
      if (born.current[i] < 0) born.current[i] = t;
      const sd = seeds[i], rad = Math.sqrt(sd[0]) * R * 0.6, ang = sd[1] * 6.28, w = calm ? 0 : t * sd[3];
      const grow = Math.min(1, (t - born.current[i]) * 2.5);
      dummy.position.set(Math.cos(ang) * rad + Math.sin(w + sd[2]) * 0.55, 0.42 + 0.14 * Math.sin(w * 1.7 + sd[4]), Math.sin(ang) * rad * 0.8 + 0.4 + Math.cos(w * 0.8 + sd[4]) * 0.55);
      dummy.scale.setScalar(calm ? 1 : grow * (1 + 0.3 * Math.sin(grow * Math.PI)));
      dummy.updateMatrix();
      ref.current.setMatrixAt(i, dummy.matrix);
    }
    ref.current.instanceMatrix.needsUpdate = true;
  });

  return (
    <instancedMesh ref={ref} args={[undefined, undefined, MAX_ORBS]} frustumCulled={false}>
      <icosahedronGeometry args={[0.12, 0]} />
      <meshBasicMaterial color={0xfff1cf} />
    </instancedMesh>
  );
}

// ------------------------------------------------------------------ fixed camera with gentle parallax

function Rig({ R, calm }: { R: number; calm: boolean }) {
  const { camera, size, pointer } = useThree();
  const base = useRef(new THREE.Vector3());
  const look = useRef(new THREE.Vector3());
  const p = useRef({ x: 0, y: 0 });

  useEffect(() => {
    const cam = camera as THREE.PerspectiveCamera;
    const aspect = size.width / Math.max(1, size.height);
    cam.fov = aspect < 0.8 ? 50 : 38;
    const half = R * Math.sin(SPREAD / 2) + 1.4, zEdge = -R * Math.cos(SPREAD / 2);
    const d = Math.max(13, (half * (aspect < 0.8 ? 1.08 : 1.25)) / (Math.tan((cam.fov * Math.PI) / 360) * aspect));
    base.current.set(0, 2.4 + d * 0.16, zEdge + d);
    look.current.set(0, 1.9, -R * 0.55);
    cam.updateProjectionMatrix();
  }, [camera, size, R]);

  useFrame((_, dt) => {
    const k = calm ? 1 : (1 - Math.exp(-dt * 9)) * 0.5;
    p.current.x += ((calm ? 0 : pointer.x) - p.current.x) * k;
    p.current.y += ((calm ? 0 : -pointer.y) - p.current.y) * k;
    camera.position.set(base.current.x + p.current.x * 1.2, base.current.y - p.current.y * 0.5, base.current.z);
    camera.lookAt(look.current);
  });
  return null;
}

// ------------------------------------------------------------------ hit boxes for picking

function HitBoxes({ n, R, shared, enabled, onHover, onSelect }: { n: number; R: number; shared: Shared; enabled: boolean; onHover: (i: number | null) => void; onSelect: (i: number) => void }) {
  const mat = useMemo(() => new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }), []);
  const down = useRef<[number, number] | null>(null);
  return (
    <group>
      {Array.from({ length: n }, (_, i) => {
        const th = n === 1 ? 0 : -SPREAD / 2 + (SPREAD * i) / (n - 1);
        return (
          <mesh
            key={i}
            geometry={shared.hitG}
            material={mat}
            position={[R * Math.sin(th), 1.5, -R * Math.cos(th)]}
            rotation={[0, -th, 0]}
            onPointerOver={(e: ThreeEvent<PointerEvent>) => { e.stopPropagation(); if (enabled) onHover(i); }}
            onPointerOut={() => onHover(null)}
            onPointerDown={(e: ThreeEvent<PointerEvent>) => { down.current = [e.clientX, e.clientY]; }}
            onPointerUp={(e: ThreeEvent<PointerEvent>) => {
              e.stopPropagation();
              const d = down.current;
              down.current = null;
              if (enabled && d && Math.abs(e.clientX - d[0]) + Math.abs(e.clientY - d[1]) < 10) onSelect(i);
            }}
          />
        );
      })}
    </group>
  );
}

// ------------------------------------------------------------------ the scene

export default function DoorScene({ doors = 5, selected, sealed, winner, winCount, players, interactive, onSelect }: DoorSceneProps) {
  const calm = useReducedMotion();
  const R = radiusFor(doors);
  const [hover, setHover] = useState<number | null>(null);
  const shared = useShared();

  return (
    <Canvas
      className="scene"
      // Match the approved r128 prototype: no colour management, no tone mapping, sRGB output.
      legacy
      flat
      dpr={[1, 2]}
      gl={{ antialias: true, alpha: true }}
      camera={{ fov: 38, near: 0.1, far: 200 }}
      style={{ cursor: hover !== null && interactive ? "pointer" : "grab" }}
      aria-label={`${doors} doors in an arc on a floating stone platform`}
    >
      <AdaptiveDpr pixelated={false} />
      <ambientLight color={0x9a96d8} intensity={0.36 * Math.PI} />
      <directionalLight color={0xffc592} intensity={0.78 * Math.PI} position={[-5, 7, 6]} />
      <directionalLight color={0x6aa0ff} intensity={0.4 * Math.PI} position={[4, 3, -8]} />
      <Rig R={R} calm={calm} />
      <Platform R={R} shared={shared} calm={calm} />
      {Array.from({ length: doors }, (_, i) => (
        <Door
          key={`${doors}-${i}`}
          index={i}
          n={doors}
          R={R}
          shared={shared}
          mine={selected === i}
          sealed={sealed}
          won={winner === i}
          winCount={winCount}
          hovered={interactive && hover === i}
          calm={calm}
        />
      ))}
      <HitBoxes n={doors} R={R} shared={shared} enabled={interactive} onHover={setHover} onSelect={onSelect} />
      <Orbs count={players} R={R} calm={calm} />
    </Canvas>
  );
}
