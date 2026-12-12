"use client";

import Link from "next/link";
import { useState } from "react";
import { Arena, GameButton, VAULT_DOORS } from "@/components/GameShell";
import styles from "./preview.module.css";

const FIXTURES = {
  choose: {
    label: "Choose",
    phase: "choose",
    title: "Choose your door",
    description: "Five doors. Pick the one you think the fewest players will choose.",
    time: "1:24",
    players: 18,
    pot: "0.018 ETH",
    winner: null,
  },
  sealed: {
    label: "Sealed",
    phase: "seal",
    title: "Your door is sealed",
    description: "Your pick is encrypted. Return for the reveal when the clock runs out.",
    time: "0:31",
    players: 18,
    pot: "0.018 ETH",
    winner: null,
  },
  revealed: {
    label: "Reveal",
    phase: "reveal",
    title: "Thorn opens",
    description: "One player chose door 4, the least-picked door with an entry.",
    time: "Complete",
    players: 18,
    pot: "0.018 ETH",
    winner: 3,
  },
  cancelled: {
    label: "Cancelled",
    phase: "reveal",
    title: "The vault stayed closed",
    description: "This round had two players. At least three are needed to open a door.",
    time: "Cancelled",
    players: 2,
    pot: "0.002 ETH",
    winner: null,
  },
} as const;

type Fixture = keyof typeof FIXTURES;
const fixtureKeys = Object.keys(FIXTURES) as Fixture[];

export default function VaultPreview() {
  const [state, setState] = useState<Fixture>("choose");
  const [pick, setPick] = useState<number | null>(null);
  const { phase, title, description, time, players, pot, winner } = FIXTURES[state];
  const selected = state === "choose" ? pick : pick ?? 1;
  const selectedName = selected === null ? undefined : VAULT_DOORS[selected].name;

  function reset() {
    setPick(null);
    setState("choose");
  }

  let actionTitle = "Make your pick";
  let actionDetail = "Your entry is encrypted when you seal it.";
  let action = <GameButton disabled={pick === null} onClick={() => setState("sealed")}>Seal this door</GameButton>;

  if (state === "choose" && selectedName) {
    actionTitle = `${selectedName} selected`;
    actionDetail = "Entry is 0.001 Sepolia ETH, plus network fees.";
  } else if (state === "sealed") {
    actionTitle = `${selectedName} is sealed`;
    actionDetail = "You’re in this round. The other picks stay hidden.";
    action = <GameButton onClick={() => setState("revealed")}>Reveal the odd door</GameButton>;
  } else if (state === "revealed") {
    actionTitle = selected === winner ? "You found the odd door" : "Your door stayed sealed";
    actionDetail = selected === winner ? "Your share is 0.018 ETH." : `You picked ${selectedName}.`;
    action = <GameButton onClick={reset}>Return to arena</GameButton>;
  } else if (state === "cancelled") {
    actionTitle = "Your entry is refundable";
    actionDetail = "The wallet that sealed the entry can receive its 0.001 ETH refund.";
    action = <GameButton onClick={reset}>Return to arena</GameButton>;
  }

  return (
    <div className="vault-world">
      <header className={styles.toolbar}>
        <div>
          <strong>Vault preview</strong>
          <p>Development only · Fixture data</p>
        </div>
        <div className={styles.states} role="group" aria-label="Preview state">
          {fixtureKeys.map((key) => (
            <GameButton key={key} tone={state === key ? "primary" : "secondary"} aria-pressed={state === key} onClick={() => setState(key)}>
              {FIXTURES[key].label}
            </GameButton>
          ))}
        </div>
        <Link className="game-button game-button--quiet" href="/preview/legacy">3D scene playground</Link>
      </header>
      <main className="vault-main">
        <Arena
          eyebrow="Live arena · Round 24"
          title={title}
          description={description}
          phase={phase}
          selected={selected}
          winner={winner}
          onSelect={state === "choose" ? setPick : undefined}
          stats={[
            { label: phase === "reveal" ? "Round status" : "Time remaining", value: time, icon: "clock" },
            { label: "Players", value: `${players} / 50`, icon: "players" },
            { label: "Prize pot", value: pot, icon: "pot" },
          ]}
          actionTitle={actionTitle}
          actionDetail={actionDetail}
          actions={action}
        />
      </main>
    </div>
  );
}
