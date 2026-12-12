"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import DoorCards from "./DoorCards";

const DoorScene = dynamic(() => import("./DoorScene"), { ssr: false });

type State = "idle" | "selected" | "sealed" | "reveal";

/** Simulated props for every DoorScene state, for design checks only. */
export default function ScenePreview() {
  const [doors, setDoors] = useState(5);
  const [state, setState] = useState<State>("idle");
  const [players, setPlayers] = useState(20);
  const [flat, setFlat] = useState(false);
  const selected = state === "idle" ? null : 1;
  const winner = state === "reveal" ? 3 : null;
  return (
    <div className={`stage${flat ? " no3d" : ""}`}>
      {!flat && (
        <DoorScene doors={doors} selected={selected} sealed={state === "sealed" || state === "reveal"} winner={winner} winCount={winner !== null ? 1 : null} players={players} interactive={state === "idle"} onSelect={() => setState("selected")} />
      )}
      <header className="hud">
        <div className="brand">
          <h1>Scene preview</h1>
          <p>Development only. Simulated props, no chain.</p>
        </div>
        <div className="right">
          <div className="stats">
            {(["idle", "selected", "sealed", "reveal"] as State[]).map((s) => (
              <button key={s} type="button" className="wallet" aria-pressed={state === s} onClick={() => setState(s)}>{s}</button>
            ))}
          </div>
          <div className="stats">
            {[5, 7, 9].map((n) => (
              <button key={n} type="button" className="wallet" onClick={() => setDoors(n)}>{n} doors</button>
            ))}
            {[5, 50].map((n) => (
              <button key={n} type="button" className="wallet" onClick={() => setPlayers(n)}>{n} players</button>
            ))}
            <button type="button" className="wallet" onClick={() => setFlat((f) => !f)}>{flat ? "3D" : "2D fallback"}</button>
          </div>
        </div>
      </header>
      <footer className="dock">
        <DoorCards doors={doors} selected={selected} sealed={state === "sealed" || state === "reveal"} winner={winner} interactive={state === "idle"} onSelect={() => setState("selected")} />
        <p className="note fallback-note">3D isn&apos;t available on this device, so the doors are shown as flat cards.</p>
      </footer>
    </div>
  );
}
