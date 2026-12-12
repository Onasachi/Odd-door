"use client";
// The positions of the hinges and materials are Three.js animation state.
"use no memo";
/* eslint-disable react-hooks/immutability */

import { useFrame, type ThreeEvent } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { VAULT_OAK_STAINS } from "@/lib/config";

export type VaultDoorModelProps = {
  index: number;
  color: string;
  position: [number, number, number];
  rotation: number;
  selected: boolean;
  hovered: boolean;
  sealed: boolean;
  winner: boolean;
  dimmed: boolean;
  reducedMotion: boolean;
  interactive: boolean;
  onHover: (index: number | null) => void;
  onSelect: (index: number) => void;
};

const SPRING = 2.09;
const DOOR_HALF = 0.66;
const DOOR_RISE = 1.01;
const PIVOT_Z = -0.075;
const ARCH_FOOT = 0.12;
const SIN_SIXTY = Math.sqrt(3) / 2;

function archPoint(t: number, half: number, rise: number, spring = SPRING) {
  const angle = Math.min(t, 1 - t) * (2 * Math.PI / 3);
  return new THREE.Vector2(
    (t <= 0.5 ? 1 : -1) * half * (2 * Math.cos(angle) - 1),
    spring + (Math.sin(angle) / SIN_SIXTY) * rise,
  );
}

function topAtX(x: number, half = DOOR_HALF, rise = DOOR_RISE) {
  const ratio = (Math.abs(x) + half) / (2 * half);
  return SPRING + rise * Math.sqrt(Math.max(0, 1 - ratio * ratio)) / SIN_SIXTY;
}

function outline(half: number, rise: number, foot = ARCH_FOOT) {
  const crown = Array.from({ length: 49 }, (_, i) => archPoint(i / 48, half, rise));
  return [new THREE.Vector2(-half, foot), new THREE.Vector2(half, foot), ...crown];
}

function extrude(points: THREE.Vector2[], depth: number, z: number, bevel = 0.01) {
  const shape = new THREE.Shape(points);
  shape.closePath();
  return new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: bevel > 0,
    bevelSegments: 2,
    steps: 1,
    bevelThickness: bevel,
    bevelSize: bevel,
  }).translate(0, 0, z);
}

/** Extruded joints follow the pointed arch instead of cutting across it as flat strips. */
function voussoir(from: number, to: number, inner: number, outer: number, depth: number, z: number, bevel: number) {
  const points = Array.from({ length: 7 }, (_, i) => from + (to - from) * (i / 6));
  return extrude([
    ...points.map((t) => archPoint(t, outer, DOOR_RISE + (outer - DOOR_HALF) * 1.05)),
    ...[...points].reverse().map((t) => archPoint(t, inner, DOOR_RISE + (inner - DOOR_HALF) * 1.05)),
  ], depth, z, bevel);
}

function block(
  width: number, height: number, depth: number, x: number, y: number, z: number,
  radius = 0.018, skew = 0,
) {
  return new RoundedBoxGeometry(width, height, depth, 1, radius)
    .rotateZ(skew)
    .translate(x, y, z);
}

function join(geometries: THREE.BufferGeometry[]) {
  const compatible = geometries.map((geometry) => {
    if (!geometry.index) return geometry;
    const expanded = geometry.toNonIndexed();
    geometry.dispose();
    return expanded;
  });
  const combined = mergeGeometries(compatible);
  compatible.forEach((geometry) => geometry.dispose());
  return combined;
}

function tint(geometry: THREE.BufferGeometry, brightness: number) {
  const colors = new Float32Array(geometry.getAttribute("position").count * 3).fill(brightness);
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  return geometry;
}

function rivet(x: number, y: number, z: number) {
  return new THREE.IcosahedronGeometry(0.027, 1).scale(1, 1, 0.6).translate(x, y, z);
}

function jambs() {
  const stone = [
    tint(block(2.06, 0.115, 0.91, 0, 0.06, 0.16, 0.025), 0.72),
    tint(block(1.97, 0.083, 0.73, 0, 0.145, 0.092, 0.018), 0.87),
    tint(voussoir(0, 1, 0.681, 0.94, 0.49, -0.29, 0.018), 0.56),
  ];

  for (const side of [-1, 1]) {
    stone.push(
      tint(block(0.34, 0.16, 0.63, side * 0.82, 0.25, 0.025), 0.86),
      tint(block(0.32, 0.145, 0.6, side * 0.825, 2.075, 0.019), 0.8),
    );
    for (let i = 0; i < 6; i++) {
      stone.push(tint(block(
        0.256 + (i % 2) * 0.015,
        0.258 + (i % 3) * 0.007,
        0.51 + (i % 2) * 0.033,
        side * (0.813 + (i % 3) * 0.003),
        0.456 + i * 0.282,
        -0.032,
        0.021,
        side * (i % 2 ? 0.009 : -0.01),
      ), 0.72 + ((i * 7 + side + 1) % 5) * 0.058));
    }
  }

  // A larger central key visibly holds the twelve individual stones in place.
  const cuts = [0, 0.071, 0.145, 0.218, 0.292, 0.366, 0.435, 0.565, 0.634, 0.708, 0.782, 0.855, 0.929, 1];
  for (let i = 0; i < cuts.length - 1; i++) {
    const key = i === 6;
    stone.push(tint(voussoir(
      cuts[i] + 0.003,
      cuts[i + 1] - 0.003,
      0.704,
      key ? 0.955 : 0.935 + (i % 3) * 0.007,
      key ? 0.58 : 0.518 + (i % 3) * 0.01,
      -0.298,
      key ? 0.014 : 0.012,
    ), key ? 1 : 0.72 + ((i * 9) % 7) * 0.034));
  }
  return join(stone);
}

function openingTrim() {
  const trim: THREE.BufferGeometry[] = [voussoir(0, 1, 0.674, 0.718, 0.22, -0.06, 0.01)];
  for (const side of [-1, 1]) {
    trim.push(block(0.052, 1.89, 0.208, side * 0.694, 1.162, 0.046, 0.01));
    trim.push(block(0.072, 0.054, 0.255, side * 0.697, 2.105, 0.065, 0.006));
  }
  return join(trim);
}

/** Cap planks where they meet the arch rather than laying rectangles over the frame. */
function plankShape(a: number, b: number, foot: number) {
  return [
    new THREE.Vector2(a, foot),
    new THREE.Vector2(b, foot),
    ...Array.from({ length: 11 }, (_, i) => {
      const x = b - (b - a) * (i / 10);
      return new THREE.Vector2(x, topAtX(x) - 0.025);
    }),
  ];
}

function leaf(side: -1 | 1) {
  const xHinge = side * DOOR_HALF;
  const start = side === -1 ? -DOOR_HALF + 0.012 : 0.019;
  const end = side === -1 ? -0.019 : DOOR_HALF - 0.012;
  const width = end - start;
  const iron = [
    extrude(plankShape(start - side * 0.001, end, 0.202), 0.112, -0.065, 0.012),
    block(0.04, 1.94, 0.034, side * 0.045, 1.202, 0.106, 0.009),
    block(0.034, 1.77, 0.05, side * 0.631, 1.128, 0.101, 0.008),
  ];
  const oak = Array.from({ length: 4 }, (_, i) => {
    const cuts = [0, 0.24, 0.52, 0.747, 1];
    const plank = extrude(plankShape(start + width * cuts[i] + 0.008, start + width * cuts[i + 1] - 0.008, 0.23),
      0.169 + ((i * 7) % 4) * 0.003, -0.071, 0.007);
    return tint(plank, 0.82 + (i % 3) * 0.068);
  });
  const brass: THREE.BufferGeometry[] = [];

  for (const height of [0.57, 1.83]) {
    // Tapered hinge straps terminate in a point, with domed peened rivets.
    const strap = [
      [0.625, -0.062], [0.625, 0.062], [0.24, 0.042],
      [0.116, 0], [0.24, -0.042],
    ].map(([x, y]) => new THREE.Vector2(side * x, height + y));
    iron.push(extrude(strap, 0.057, 0.094, 0.01));
    for (const x of [0.58, 0.43, 0.27]) brass.push(rivet(side * x, height, 0.16));
    brass.push(new THREE.CylinderGeometry(0.041, 0.041, 0.166, 14).translate(xHinge, height, -0.002));
  }

  // Metal escutcheons and a sleeve for the sliding deadbolt.
  const escutcheon = new THREE.Shape();
  const handleX = side * 0.171;
  escutcheon.moveTo(handleX - 0.07, 1.25);
  escutcheon.lineTo(handleX - 0.07, 1.47);
  escutcheon.quadraticCurveTo(handleX, 1.552, handleX + 0.07, 1.47);
  escutcheon.lineTo(handleX + 0.07, 1.25);
  escutcheon.quadraticCurveTo(handleX, 1.201, handleX - 0.07, 1.25);
  brass.push(new THREE.ExtrudeGeometry(escutcheon, {
    depth: 0.018, bevelEnabled: true, bevelSegments: 2, bevelSize: 0.008, bevelThickness: 0.007,
  }).translate(0, 0, 0.112));
  brass.push(rivet(handleX, 1.461, 0.144), rivet(handleX, 1.266, 0.144));
  brass.push(block(side === -1 ? 0.32 : 0.2, 0.11, 0.057, side * 0.21, 1.08, 0.131, 0.008));

  return {
    oak: join(oak).translate(-xHinge, 0, 0),
    iron: join(iron).translate(-xHinge, 0, 0),
    brass: join(brass).translate(-xHinge, 0, 0),
  };
}

function makeGeometry() {
  const chamber = new THREE.ShapeGeometry(new THREE.Shape(outline(0.778, 1.16, 0.15)))
    .translate(0, 0, -0.95);
  const wallUv = chamber.getAttribute("uv");
  for (let i = 0; i < wallUv.count; i++) {
    wallUv.setXY(i, (wallUv.getX(i) + 0.778) / 1.556, wallUv.getY(i) / 3.25);
  }

  return {
    masonry: jambs(),
    trim: openingTrim(),
    chamber,
    recess: join([
      voussoir(0, 1, 0.752, 0.851, 0.672, -0.957, 0.008),
      block(0.105, 1.942, 0.675, -0.812, 1.115, -0.617, 0.009),
      block(0.105, 1.942, 0.675, 0.812, 1.115, -0.617, 0.009),
      block(1.562, 0.09, 0.675, 0, 0.109, -0.617, 0.008),
    ]),
    left: leaf(-1),
    right: leaf(1),
    bolt: block(0.46, 0.066, 0.088, 0, 0, 0, 0.01),
    handle: join([
      new THREE.TorusGeometry(0.074, 0.014, 8, 26).scale(0.85, 1, 1).translate(0, -0.073, 0.019),
      new THREE.SphereGeometry(0.032, 12, 8).scale(1, 0.75, 0.85),
    ]),
    crest: join([
      new THREE.TorusGeometry(0.121, 0.018, 8, 32),
      new THREE.CylinderGeometry(0.097, 0.097, 0.048, 14).rotateX(Math.PI / 2),
    ]),
    gems: [5, 8, 4, 6, 12].map((facets) =>
      new THREE.CylinderGeometry(0.064, 0.072, 0.045, facets).rotateX(Math.PI / 2)),
    marker: new THREE.RingGeometry(0.84, 0.874, 64).rotateX(-Math.PI / 2).scale(1, 1, 0.61),
    spill: new THREE.PlaneGeometry(2.1, 2.3).rotateX(-Math.PI / 2),
    hit: new THREE.BoxGeometry(1.99, 3.39, 0.76).translate(0, 1.68, 0),
  };
}

let sharedGeometry: ReturnType<typeof makeGeometry> | undefined;

function hash(x: number, y: number) {
  let value = (Math.imul(x, 374761393) + Math.imul(y, 668265263)) | 0;
  value = Math.imul(value ^ (value >>> 13), 1274126177);
  return ((value ^ (value >>> 16)) >>> 0) / 0xffffffff;
}

function noise(x: number, y: number, scaleX: number, scaleY = scaleX) {
  const u = x * scaleX;
  const v = y * scaleY;
  const a = Math.floor(u);
  const b = Math.floor(v);
  const row = (i: number, j: number) => hash((i % scaleX + scaleX) % scaleX, (j % scaleY + scaleY) % scaleY);
  const s = THREE.MathUtils.smoothstep(u - a, 0, 1);
  const t = THREE.MathUtils.smoothstep(v - b, 0, 1);
  return THREE.MathUtils.lerp(
    THREE.MathUtils.lerp(row(a, b), row(a + 1, b), s),
    THREE.MathUtils.lerp(row(a, b + 1), row(a + 1, b + 1), s),
    t,
  );
}

function materialMap(surface: "stone" | "recess" | "oak" | "spill") {
  const size = surface === "spill" ? 64 : 256;
  const pixels = new Uint8Array(size * size * 4);
  for (let iy = 0; iy < size; iy++) {
    for (let ix = 0; ix < size; ix++) {
      const x = ix / size;
      const y = iy / size;
      const start = (iy * size + ix) * 4;
      if (surface === "spill") {
        const edge = Math.max(0, 1 - Math.hypot((x - 0.5) * 2, (y - 0.78) * 1.6));
        pixels.set([251, 194, 122, Math.round(244 * edge ** 4 * Math.sin(Math.PI * y))], start);
        continue;
      }
      const grit = hash(ix, iy);
      let brightness: number;
      if (surface === "stone" || surface === "recess") {
        const pitting = noise(x + 0.019 * noise(x, y, 7), y, 45);
        brightness = 0.47 + 0.32 * noise(x, y, 6) + 0.11 * noise(x, y, 19) + 0.1 * grit;
        brightness -= 0.16 * THREE.MathUtils.smoothstep(0.24 - pitting, 0, 0.21);
        if (surface === "recess") {
          const course = y * 11 + 0.018 * noise(x, y, 24);
          const row = Math.floor(course);
          const tile = x * 4 + (row % 2) * 0.53 + 0.019 * noise(x, y, 16);
          const band = course - row;
          const seam = tile - Math.floor(tile);
          const edge = Math.min(band, 1 - band, seam * 2.1, (1 - seam) * 2.1);
          brightness *= 0.43 + 0.57 * THREE.MathUtils.smoothstep(edge, 0.008, 0.038);
          brightness *= 0.76 + 0.24 * hash(Math.floor(tile), row);
        }
      } else {
        const grain = x + 0.018 * noise(x, y, 8, 4) + 0.016 * noise(x, y, 15, 3);
        const rings = 0.5 + 0.5 * Math.sin(146 * Math.PI * grain + 0.3 * Math.sin(4 * Math.PI * y));
        brightness = 0.52 + 0.23 * noise(x, y, 24, 4) + 0.135 * rings + 0.09 * grit;
      }
      const value = Math.max(0, Math.min(255, Math.round(255 * brightness)));
      pixels.set([value, value, value, 255], start);
    }
  }
  const texture = new THREE.DataTexture(pixels, size, size);
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  if (surface !== "spill") texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.needsUpdate = true;
  return texture;
}

let sharedSurfaces: Record<"stone" | "recess" | "oak" | "spill", THREE.DataTexture> | undefined;

function useModelMaterials(index: number, color: string) {
  return useMemo(() => {
    const maps = sharedSurfaces ??= {
      stone: materialMap("stone"), recess: materialMap("recess"),
      oak: materialMap("oak"), spill: materialMap("spill"),
    };
    const accent = new THREE.Color(color);
    return {
      accent,
      stone: new THREE.MeshStandardMaterial({
        color: 0x82776a, map: maps.stone, bumpMap: maps.stone, bumpScale: 0.036, roughness: 0.92, vertexColors: true,
      }),
      trim: new THREE.MeshStandardMaterial({
        color: new THREE.Color(0x756352).lerp(accent, 0.09), map: maps.stone, bumpMap: maps.stone, bumpScale: 0.012,
        emissive: accent, metalness: 0.37, roughness: 0.56,
      }),
      oak: new THREE.MeshStandardMaterial({
        color: VAULT_OAK_STAINS[index % VAULT_OAK_STAINS.length], map: maps.oak, bumpMap: maps.oak,
        bumpScale: 0.023, roughness: 0.77, vertexColors: true, emissive: accent,
      }),
      iron: new THREE.MeshStandardMaterial({ color: 0x292827, map: maps.stone, metalness: 0.64, roughness: 0.57 }),
      brass: new THREE.MeshStandardMaterial({ color: 0xb59a6d, map: maps.stone, metalness: 0.7, roughness: 0.45 }),
      gem: new THREE.MeshStandardMaterial({ color: accent, metalness: 0.35, roughness: 0.33, emissive: accent }),
      chamber: new THREE.MeshStandardMaterial({
        color: 0x211c17, map: maps.recess, bumpMap: maps.recess, bumpScale: 0.035,
        roughness: 0.94, emissive: 0xbb7840, emissiveMap: maps.recess, emissiveIntensity: 0,
      }),
      recess: new THREE.MeshStandardMaterial({
        color: 0x514536, map: maps.stone, bumpMap: maps.stone, bumpScale: 0.027, roughness: 0.95,
      }),
      marker: new THREE.MeshBasicMaterial({ color: accent, opacity: 0, transparent: true, depthWrite: false, toneMapped: false }),
      spill: new THREE.MeshBasicMaterial({
        map: maps.spill, color: 0xffd393, opacity: 0, transparent: true,
        depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
      }),
    };
  }, [index, color]);
}

const DARK_RECESS = new THREE.Color(0x211c17);
const LIT_RECESS = new THREE.Color(0x554532);

export default function VaultDoorModel({
  index, color, position, rotation, selected, hovered, sealed, winner, dimmed,
  reducedMotion, interactive, onHover, onSelect,
}: VaultDoorModelProps) {
  const model = useMemo(() => sharedGeometry ??= makeGeometry(), []);
  const mats = useModelMaterials(index, color);
  const left = useRef<THREE.Group>(null);
  const right = useRef<THREE.Group>(null);
  const handle = useRef<THREE.Mesh>(null);
  const bolt = useRef<THREE.Mesh>(null);
  const light = useRef<THREE.PointLight>(null);
  const motion = useRef({ open: 0, pick: 0, hover: 0, locked: 0, dim: 0 });

  useEffect(() => () => {
    mats.stone.dispose();
    mats.trim.dispose();
    mats.oak.dispose();
    mats.iron.dispose();
    mats.brass.dispose();
    mats.gem.dispose();
    mats.chamber.dispose();
    mats.recess.dispose();
    mats.marker.dispose();
    mats.spill.dispose();
  }, [mats]);

  useFrame((_, delta) => {
    const state = motion.current;
    const step = (value: number, target: number, rate: number) =>
      reducedMotion ? target : THREE.MathUtils.damp(value, target, rate, Math.min(delta, 0.055));

    state.open = step(state.open, winner ? 1 : 0, winner ? 3.8 : 6);
    state.pick = step(state.pick, selected && !sealed && !dimmed ? 1 : 0, 13);
    state.hover = step(state.hover, hovered && interactive ? 1 : 0, 14);
    state.locked = step(state.locked, sealed && selected && !winner ? 1 : 0, 16);
    state.dim = step(state.dim, dimmed ? 1 : 0, 6.5);

    const swing = THREE.MathUtils.smoothstep(state.open, 0.03, 0.96) * 1.51;
    const tension = (state.pick * 0.102 + state.hover * 0.026) * (1 - state.open);
    if (left.current) left.current.rotation.y = swing + tension;
    if (right.current) right.current.rotation.y = -swing - tension;
    if (handle.current) handle.current.rotation.x = -(state.pick * 0.39 + state.hover * 0.14) * (1 - state.open);
    if (bolt.current) bolt.current.position.x = DOOR_HALF - 0.344 + 0.22 * state.locked;

    const glow = THREE.MathUtils.smoothstep(state.open, 0.18, 0.87);
    mats.chamber.color.copy(DARK_RECESS).lerp(LIT_RECESS, glow);
    mats.chamber.emissiveIntensity = 0.12 * glow;
    if (light.current) light.current.intensity = 7.5 * glow;
    mats.spill.opacity = 0.84 * glow;
    mats.trim.emissiveIntensity = 0.015 + 0.13 * state.pick + 0.035 * state.hover + 0.24 * glow;
    mats.gem.emissiveIntensity = (0.16 + 0.43 * state.pick + 0.13 * state.hover + 0.68 * glow) * (1 - 0.72 * state.dim);
    mats.oak.emissiveIntensity = 0.018 * state.hover + 0.026 * state.pick;
    mats.stone.color.setHex(0x82776a).multiplyScalar(1 - 0.24 * state.dim);
    mats.oak.color.set(VAULT_OAK_STAINS[index % VAULT_OAK_STAINS.length]).multiplyScalar(1 - 0.43 * state.dim);
    mats.marker.opacity = (0.64 * state.pick + 0.27 * state.locked) * (1 - state.open);
  });

  const click = (event: ThreeEvent<MouseEvent>) => {
    event.stopPropagation();
    if (event.delta <= 8) onSelect(index);
  };

  return (
    <group position={position} rotation={[0, rotation, 0]}>
      <mesh geometry={model.masonry} material={mats.stone} castShadow receiveShadow dispose={null} />
      <mesh geometry={model.trim} material={mats.trim} castShadow receiveShadow dispose={null} />
      <mesh geometry={model.chamber} material={mats.chamber} receiveShadow dispose={null} />
      <mesh geometry={model.recess} material={mats.recess} receiveShadow dispose={null} />
      <mesh geometry={model.crest} material={mats.brass} position={[0, 2.992, 0.319]} castShadow dispose={null} />
      <mesh geometry={model.gems[index % model.gems.length]} material={mats.gem} position={[0, 2.992, 0.36]} dispose={null} />

      <group ref={left} position={[-DOOR_HALF, 0, PIVOT_Z]}>
        <mesh geometry={model.left.iron} material={mats.iron} castShadow receiveShadow dispose={null} />
        <mesh geometry={model.left.oak} material={mats.oak} castShadow receiveShadow dispose={null} />
        <mesh geometry={model.left.brass} material={mats.brass} castShadow dispose={null} />
        <mesh ref={handle} geometry={model.handle} material={mats.brass} position={[DOOR_HALF - 0.171, 1.39, 0.163]} castShadow dispose={null} />
        <mesh ref={bolt} geometry={model.bolt} material={mats.brass} position={[DOOR_HALF - 0.344, 1.08, 0.171]} castShadow dispose={null} />
      </group>
      <group ref={right} position={[DOOR_HALF, 0, PIVOT_Z]}>
        <mesh geometry={model.right.iron} material={mats.iron} castShadow receiveShadow dispose={null} />
        <mesh geometry={model.right.oak} material={mats.oak} castShadow receiveShadow dispose={null} />
        <mesh geometry={model.right.brass} material={mats.brass} castShadow dispose={null} />
        <mesh geometry={model.handle} material={mats.brass} position={[0.171 - DOOR_HALF, 1.39, 0.163]} castShadow dispose={null} />
      </group>

      <mesh geometry={model.marker} material={mats.marker} position={[0, 0.016, 0.93]} dispose={null} />
      <mesh geometry={model.spill} material={mats.spill} position={[0, 0.018, 0.91]} dispose={null} />
      {winner && <pointLight ref={light} color={0xffcf8e} intensity={0} distance={5} position={[0, 1.3, -0.29]} />}
      {interactive && (
        <mesh
          geometry={model.hit}
          dispose={null}
          onPointerOver={(event) => { event.stopPropagation(); onHover(index); }}
          onPointerOut={() => onHover(null)}
          onClick={click}
        >
          <meshBasicMaterial visible={false} />
        </mesh>
      )}
    </group>
  );
}
