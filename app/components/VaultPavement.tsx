"use client";

import { useEffect, useMemo } from "react";
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

const HALF_CIRCLE_START = -Math.PI / 2;
const HALF_CIRCLE_END = Math.PI / 2;
const COURSES = [0.73, 1.34, 2.06, 2.75, 3.48, 4.18, 4.83, 5.45, 6.15, 6.8, 7.15, 7.52];
const STONE_COLORS = ["#50565a", "#585d5f", "#4e5358", "#606362", "#575957", "#4a5054"];
const TEXTURE_SIZE = 256;

function seededRandom(seed: number) {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function lattice(x: number, y: number, period: number) {
  const ix = (x + period) % period;
  const iy = (y + period) % period;
  const hash = Math.imul(ix + 1831, 0x45d9f3b) ^ Math.imul(iy + 7237, 0x5bd1e995);
  return ((hash ^ (hash >>> 15)) >>> 0) / 4294967295;
}

function stoneNoise(u: number, v: number, period: number) {
  const x = u * period;
  const y = v * period;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  return THREE.MathUtils.lerp(
    THREE.MathUtils.lerp(lattice(ix, iy, period), lattice(ix + 1, iy, period), sx),
    THREE.MathUtils.lerp(lattice(ix, iy + 1, period), lattice(ix + 1, iy + 1, period), sx),
    sy,
  );
}

function makeStoneTexture() {
  const texels = new Uint8Array(TEXTURE_SIZE * TEXTURE_SIZE * 4);
  const random = seededRandom(419);

  for (let y = 0; y < TEXTURE_SIZE; y++) {
    for (let x = 0; x < TEXTURE_SIZE; x++) {
      const u = x / TEXTURE_SIZE;
      const v = y / TEXTURE_SIZE;
      const large = stoneNoise(u, v, 5);
      const mid = stoneNoise(u, v, 19);
      const small = stoneNoise(u, v, 57);
      const grain = random();
      const pit = mid < 0.18 ? (0.18 - mid) * 1.34 : 0;
      const density = 0.63 + 0.19 * large + 0.12 * mid + 0.087 * small + 0.045 * grain - pit;
      const value = Math.round(THREE.MathUtils.clamp(density, 0.36, 1) * 255);
      const offset = (y * TEXTURE_SIZE + x) * 4;
      texels[offset] = value;
      texels[offset + 1] = value;
      texels[offset + 2] = value;
      texels[offset + 3] = 255;
    }
  }

  const texture = new THREE.DataTexture(texels, TEXTURE_SIZE, TEXTURE_SIZE);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

function sectorShape(inner: number, outer: number, start: number, end: number) {
  const segments = Math.max(2, Math.ceil((end - start) * 26));
  const shape = new THREE.Shape();
  shape.moveTo(Math.sin(start) * outer, Math.cos(start) * outer);

  for (let i = 1; i <= segments; i++) {
    const angle = THREE.MathUtils.lerp(start, end, i / segments);
    shape.lineTo(Math.sin(angle) * outer, Math.cos(angle) * outer);
  }
  if (inner > 0) {
    for (let i = segments; i >= 0; i--) {
      const angle = THREE.MathUtils.lerp(start, end, i / segments);
      shape.lineTo(Math.sin(angle) * inner, Math.cos(angle) * inner);
    }
  } else {
    shape.lineTo(0, 0);
  }
  shape.closePath();
  return shape;
}

function makeSlab(shape: THREE.Shape, depth: number, top: number, bevel: number) {
  return new THREE.ExtrudeGeometry(shape, {
    depth,
    steps: 1,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
  })
    .rotateX(-Math.PI / 2)
    .translate(0, top - depth - bevel, 0);
}

function stonePiece(geometry: THREE.BufferGeometry, color: THREE.Color, offset: number) {
  const position = geometry.getAttribute("position");
  const normal = geometry.getAttribute("normal");
  const uv = new Float32Array(position.count * 2);
  const colors = new Float32Array(position.count * 3);

  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i);
    const y = position.getY(i);
    const z = position.getZ(i);
    const side = Math.abs(normal.getY(i)) < 0.45;
    uv[i * 2] = (side && Math.abs(normal.getX(i)) > 0.6 ? z : x) * 0.66 + offset;
    uv[i * 2 + 1] = (side ? y : z) * 0.66 + offset * 0.71;
    colors[i * 3] = color.r;
    colors[i * 3 + 1] = color.g;
    colors[i * 3 + 2] = color.b;
  }

  geometry.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  return geometry;
}

function makePavement() {
  const random = seededRandom(2718);
  const pieces: THREE.BufferGeometry[] = [];
  const add = (geometry: THREE.BufferGeometry, color: THREE.Color) => {
    pieces.push(stonePiece(geometry, color, random()));
  };
  const addBase = (radius: number, top: number, depth: number, color: string) => {
    const shape = sectorShape(0, radius, HALF_CIRCLE_START, HALF_CIRCLE_END);
    add(makeSlab(shape, depth, top, 0.018), new THREE.Color(color));
  };

  addBase(7.52, -0.058, 0.23, "#363a3d");
  addBase(7.57, -0.268, 0.11, "#4f5557");
  addBase(7.62, -0.371, 0.16, "#35393a");
  add(makeSlab(sectorShape(0, COURSES[0] - 0.031, HALF_CIRCLE_START, HALF_CIRCLE_END), 0.07, 0, 0.014), new THREE.Color("#505557"));

  for (let course = 0; course < COURSES.length - 1; course++) {
    const inside = COURSES[course];
    const outside = COURSES[course + 1];
    const radius = (inside + outside) / 2;
    const curb = course === COURSES.length - 1;
    const count = Math.max(3, Math.round(Math.PI * radius / (curb ? 0.84 : 1.04)));
    const sweep = Math.PI / count;
    const stagger = course % 2 === 0 ? 0.18 : -0.19;
    const bounds = Array.from({ length: count - 1 }, (_, i) => HALF_CIRCLE_START + (i + 1 + stagger + (random() - 0.5) * 0.22) * sweep);
    bounds.unshift(HALF_CIRCLE_START);
    bounds.push(HALF_CIRCLE_END);

    for (let brick = 0; brick < count; brick++) {
      const bevel = 0.012 + random() * 0.007;
      const trim = (bevel + 0.013) / radius;
      const inner = inside + 0.013 + bevel;
      const outer = outside - (curb ? bevel : 0.013 + bevel);
      const shape = sectorShape(inner, outer, bounds[brick] + trim, bounds[brick + 1] - trim);
      const top = -random() * (curb ? 0.005 : 0.016);
      const color = new THREE.Color(curb ? "#656966" : STONE_COLORS[Math.floor(random() * STONE_COLORS.length)]);
      color.multiplyScalar(0.93 + random() * 0.15);
      add(makeSlab(shape, curb ? 0.12 : 0.063, top, bevel), color);
    }
  }

  // Each tread is a row of heavy, individually cut blocks.
  const treads = [
    { width: 3.45, edge: 0.84, top: -0.385, depth: 0.15 },
    { width: 3.28, edge: 0.57, top: -0.237, depth: 0.15 },
    { width: 3.04, edge: 0.3, top: -0.096, depth: 0.15 },
  ];
  for (const { width, edge, top, depth } of treads) {
    for (let i = 0; i < 3; i++) {
      const left = width * (i / 3 - 0.5) + 0.028;
      const right = width * ((i + 1) / 3 - 0.5) - 0.028;
      const shape = new THREE.Shape()
        .moveTo(left, -edge)
        .lineTo(right, -edge)
        .lineTo(right, 0.027)
        .lineTo(left, 0.027)
        .closePath();
      add(makeSlab(shape, depth, top, 0.018), new THREE.Color(STONE_COLORS[Math.floor(random() * STONE_COLORS.length)]));
    }
  }

  const stone = mergeGeometries(pieces)!;
  pieces.forEach((piece) => piece.dispose());
  const inlay = new THREE.ShapeGeometry(sectorShape(5.438, 5.465, HALF_CIRCLE_START + 0.011, HALF_CIRCLE_END - 0.011));
  inlay.rotateX(-Math.PI / 2).translate(0, -0.008, 0);
  return { stone, inlay, texture: makeStoneTexture() };
}

export default function VaultPavement() {
  const { stone, inlay, texture } = useMemo(() => makePavement(), []);
  useEffect(() => () => {
    stone.dispose();
    inlay.dispose();
    texture.dispose();
  }, [stone, inlay, texture]);

  return (
    <group>
      <mesh name="Semicircular stone pavement" geometry={stone} receiveShadow>
        <meshStandardMaterial
          vertexColors
          map={texture}
          bumpMap={texture}
          bumpScale={0.023}
          roughness={0.89}
        />
      </mesh>
      <mesh name="Worn bronze floor inlay" geometry={inlay} receiveShadow>
        <meshStandardMaterial color="#9b7950" roughness={0.76} metalness={0.29} />
      </mesh>
    </group>
  );
}
