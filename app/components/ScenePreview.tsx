"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useState } from "react";
import { useWebGL2 } from "@/lib/webgl";
import DoorCards from "./DoorCards";

const DoorScene = dynamic(() => import("./DoorScene"), { ssr: false });

const states = ["idle", "selected", "sealed", "reveal"] as const;
type State = (typeof states)[number];

/** Development playground for the original 3D scene and its flat-card fallback. */
export default function ScenePreview() {
  const [doors, setDoors] = useState(5);
  const [state, setState] = useState<State>("idle");
  const [players, setPlayers] = useState(20);
  const [flat, setFlat] = useState(false);
  const [pick, setPick] = useState(1);
  const webgl = useWebGL2();
  const fallback = flat || !webgl;
  const selected = state === "idle" ? null : Math.min(pick, doors - 1);
  const winner = state === "reveal" ? 3 : null;
  const interactive = state === "idle" || state === "selected";
  const sealed = state === "sealed" || state === "reveal";

  function select(door: number) {
    setPick(door);
    setState("selected");
  }

  return (
    <main className={`legacy-preview stage${fallback ? " no3d" : ""}`}>
      {!fallback && (
        <DoorScene
          doors={doors}
          selected={selected}
          sealed={sealed}
          winner={winner}
          winCount={winner === null ? null : 1}
          players={players}
          interactive={interactive}
          onSelect={select}
        />
      )}
      <header className="hud">
        <div className="brand">
          <h1>3D scene playground</h1>
          <p>Development only · Fixture data</p>
          <Link href="/preview">Vault preview</Link>
        </div>
        <div className="right">
          <div className="stats" role="group" aria-label="Scene state">
            {states.map((value) => (
              <button key={value} type="button" className="wallet" aria-pressed={state === value} onClick={() => setState(value)}>{value}</button>
            ))}
          </div>
          <div className="stats" role="group" aria-label="Scene settings">
            {[5, 7, 9].map((count) => (
              <button key={count} type="button" className="wallet" aria-pressed={doors === count} onClick={() => setDoors(count)}>{count} doors</button>
            ))}
            {[5, 50].map((count) => (
              <button key={count} type="button" className="wallet" aria-pressed={players === count} onClick={() => setPlayers(count)}>{count} players</button>
            ))}
            <button type="button" className="wallet" aria-pressed={fallback} disabled={!webgl} onClick={() => setFlat((wasFlat) => !wasFlat)}>2D fallback</button>
          </div>
        </div>
      </header>
      <footer className="dock">
        <DoorCards doors={doors} selected={selected} sealed={sealed} winner={winner} interactive={interactive} onSelect={select} />
        {fallback && <p className="note">{webgl ? "Flat cards show the door states without WebGL." : "WebGL is unavailable. Flat cards are shown instead."}</p>}
      </footer>
    </main>
  );
}
