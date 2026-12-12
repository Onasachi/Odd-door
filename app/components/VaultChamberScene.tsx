"use client";
"use no memo";
/* eslint-disable react-hooks/immutability */

import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { MathUtils, PerspectiveCamera, PMREMGenerator, type DirectionalLight } from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import VaultDoorModel from "./VaultDoorModel";
import VaultPavement from "./VaultPavement";

export type VaultChamberSceneProps = {
  colors: readonly string[];
  selected?: number | null;
  winner?: number | null;
  sealed: boolean;
  onSelect?: (door: number) => void;
  onReady: () => void;
  onUnavailable: () => void;
};

const DOOR_RADIUS = 6.2;
const DOOR_SPACING = 0.405;
const CAMERA = { near: 0.15, far: 55, position: [0, 5.3, 6.75] as [number, number, number], fov: 38 };
const RENDERER = { antialias: true, alpha: true, powerPreference: "high-performance" as const };
const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

function subscribeMotion(onChange: () => void) {
  const query = window.matchMedia(REDUCED_MOTION);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

function ChamberCamera({ reducedMotion }: { reducedMotion: boolean }) {
  const camera = useThree((state) => state.camera);
  const { width, height } = useThree((state) => state.size);
  const pointer = useThree((state) => state.pointer);
  const drift = useRef({ x: 0, y: 0 });

  const aspect = width / Math.max(height, 1);
  const narrow = MathUtils.clamp((2.6 - aspect) / 1.2, 0, 1);
  const baseY = MathUtils.lerp(5.65, 4.1, narrow);
  const baseZ = MathUtils.lerp(7.55, 8.7, narrow) + Math.max(0, 1.4 - aspect) * 7;
  const targetY = MathUtils.lerp(1.12, 1.2, narrow);
  const targetZ = MathUtils.lerp(-2.55, -3.25, narrow);
  const fov = MathUtils.lerp(37, 43, narrow);

  useFrame((_, dt) => {
    if (!(camera instanceof PerspectiveCamera)) return;

    drift.current.x = reducedMotion ? 0 : MathUtils.damp(drift.current.x, pointer.x * 0.52, 3.5, dt);
    drift.current.y = reducedMotion ? 0 : MathUtils.damp(drift.current.y, pointer.y * 0.18, 3.5, dt);
    camera.position.set(drift.current.x, baseY + drift.current.y, baseZ);
    camera.lookAt(0, targetY, targetZ);

    if (camera.fov !== fov) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
  });
  return null;
}

function ChamberLighting() {
  const key = useRef<DirectionalLight>(null);
  const gl = useThree((state) => state.gl);
  const scene = useThree((state) => state.scene);
  useEffect(() => {
    const light = key.current;
    if (!light) return;
    light.target.position.set(0, 0, -3.8);
    light.target.updateMatrixWorld();
  }, []);

  useEffect(() => {
    const generator = new PMREMGenerator(gl);
    const room = new RoomEnvironment();
    const reflection = generator.fromScene(room, 0.12);
    room.dispose();
    generator.dispose();
    scene.environment = reflection.texture;
    scene.environmentIntensity = 0.32;
    return () => {
      scene.environment = null;
      reflection.dispose();
    };
  }, [gl, scene]);

  return (
    <>
      <hemisphereLight args={[0xbbc8db, 0x483427, 0.86]} />
      <directionalLight
        ref={key}
        color="#ffd1a0"
        intensity={2.9}
        position={[-6.2, 7.8, -8.4]}
        castShadow
        shadow-mapSize-width={1024}
        shadow-mapSize-height={1024}
        shadow-camera-left={-8.5}
        shadow-camera-right={8.5}
        shadow-camera-top={7.5}
        shadow-camera-bottom={-7.5}
        shadow-camera-near={0.4}
        shadow-camera-far={23}
        shadow-normalBias={0.035}
        shadow-bias={-0.0003}
      />
      <directionalLight color="#a7bec9" intensity={1.18} position={[4.2, 4.8, 5.7]} />
      <pointLight color="#e49c55" intensity={6} distance={12} position={[-2, 2.6, -0.2]} />
    </>
  );
}

function SceneReady({ onReady }: { onReady: () => void }) {
  // Wait for the scene to get a render frame after the renderer and meshes are mounted.
  const ready = useRef(false);
  useFrame(() => {
    if (ready.current) return;
    ready.current = true;
    onReady();
  });
  return null;
}

export default function VaultChamberScene({
  colors, selected, winner, sealed, onSelect, onReady, onUnavailable,
}: VaultChamberSceneProps) {
  const reducedMotion = useSyncExternalStore(
    subscribeMotion,
    () => window.matchMedia(REDUCED_MOTION).matches,
    () => false,
  );
  const [hovered, setHovered] = useState<number | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    element.addEventListener("webglcontextlost", onUnavailable);
    return () => element.removeEventListener("webglcontextlost", onUnavailable);
  }, [onUnavailable]);

  const interactive = !!onSelect;
  return (
    <Canvas
      ref={canvas}
      aria-hidden="true"
      className="vault-3d-canvas"
      style={{ cursor: interactive && hovered !== null ? "pointer" : "default", touchAction: "pan-y" }}
      gl={RENDERER}
      shadows="percentage"
      dpr={[1, 1.6]}
      camera={CAMERA}
      frameloop={reducedMotion ? "demand" : "always"}
    >
      <ChamberCamera reducedMotion={reducedMotion} />
      <ChamberLighting />
      <VaultPavement />
      {colors.map((color, index) => {
        const angle = (index - (colors.length - 1) / 2) * DOOR_SPACING;
        return (
          <VaultDoorModel
            key={index}
            index={index}
            color={color}
            position={[DOOR_RADIUS * Math.sin(angle), 0, -DOOR_RADIUS * Math.cos(angle)]}
            rotation={-angle}
            hovered={interactive && hovered === index}
            selected={selected === index}
            sealed={sealed && selected === index && winner !== index}
            winner={winner === index}
            dimmed={winner != null && winner !== index}
            interactive={interactive}
            reducedMotion={reducedMotion}
            onHover={setHovered}
            onSelect={(door) => onSelect?.(door)}
          />
        );
      })}
      <SceneReady onReady={onReady} />
    </Canvas>
  );
}
