"use client";

import { useState } from "react";
import { DOORS } from "@/lib/config";
import { Arena, DoorIcon, GameButton, VAULT_DOORS } from "./GameShell";

const RIVALS = 6;
const TIE_BREAK_RANGE = 8;

function simulateRound(pick: number) {
  const counts = Array<number>(DOORS).fill(0);
  counts[pick] = 1;
  for (let rival = 0; rival < RIVALS; rival++) {
    counts[Math.floor(Math.random() * DOORS)] += 1;
  }

  const fewest = Math.min(...counts.filter((count) => count > 0));
  const contenders = counts.flatMap((count, door) => count === fewest
    ? [{ door, draw: Math.floor(Math.random() * TIE_BREAK_RANGE) }]
    : []);
  // The contract keeps the lower door number when two draws are equal.
  const best = contenders.reduce((leader, door) => door.draw < leader.draw ? door : leader);
  return { counts, winner: best.door, tied: contenders.length > 1 };
}

type Round =
  | { phase: "choose"; pick: number | null }
  | { phase: "seal" | "reveal"; pick: number; outcome: ReturnType<typeof simulateRound> };

const INITIAL_ROUND: Round = { phase: "choose", pick: null };
const doorNumber = (door: number) => String(door + 1).padStart(2, "0");
const practiceStats = [
  { label: "Players", value: String(RIVALS + 1), icon: "players" as const, detail: `You and ${RIVALS} simulated rivals` },
  { label: "Entry", value: "Free", icon: "lock" as const, detail: "Solo practice" },
];

export default function Practice({ onLive }: { onLive: () => void }) {
  const [round, setRound] = useState<Round>(INITIAL_ROUND);

  if (round.phase === "choose") {
    const { pick } = round;
    return (
      <Arena
        eyebrow="Practice chamber"
        title="Choose your door"
        description="Your rivals pick in secret. The least-picked door with at least one pick wins."
        phase="choose"
        selected={pick}
        onSelect={(door) => setRound({ phase: "choose", pick: door })}
        stats={practiceStats}
        actionTitle={pick === null ? "Awaiting your pick" : `${VAULT_DOORS[pick].name} selected`}
        actionDetail={pick === null ? "Click or tap a door, or press 1–5." : "Sealing locks your pick for this round."}
        actions={(
          <GameButton
            disabled={pick === null}
            onClick={() => {
              if (pick !== null) setRound({ phase: "seal", pick, outcome: simulateRound(pick) });
            }}
          >
            {pick === null ? "Seal your choice" : `Seal door ${doorNumber(pick)}`}
          </GameButton>
        )}
      />
    );
  }

  const { pick, outcome } = round;
  if (round.phase === "seal") {
    return (
      <Arena
        eyebrow="Practice chamber"
        title="The vault is sealed"
        description={`All ${RIVALS + 1} picks are in. Reveal the odd door to see how your choice fared.`}
        phase="seal"
        selected={pick}
        stats={practiceStats}
        actionTitle={`${VAULT_DOORS[pick].name} sealed`}
        actions={<GameButton onClick={() => setRound({ ...round, phase: "reveal" })}>Reveal the odd door</GameButton>}
      />
    );
  }

  const { counts, winner, tied } = outcome;
  const won = pick === winner;
  const winningCount = counts[winner];
  const pickedBy = winningCount === 1 ? "1 player" : `${winningCount} players`;
  const reason = tied ? "A tiebreak decided among the least-picked doors." : "It had the fewest picks among the doors in play.";

  return (
    <Arena
      eyebrow="Practice chamber"
      title={won ? "You found the odd door" : `${VAULT_DOORS[winner].name} opens`}
      description={`${pickedBy} chose ${VAULT_DOORS[winner].name}. ${reason}`}
      phase="reveal"
      selected={pick}
      winner={winner}
      stats={practiceStats}
      actionTitle="Practice complete"
      actionDetail={`Your pick · ${VAULT_DOORS[pick].name}`}
      actions={(
        <>
          <GameButton onClick={onLive}>Enter the live round</GameButton>
          <GameButton tone="secondary" onClick={() => setRound(INITIAL_ROUND)}>Practice again</GameButton>
        </>
      )}
    >
      <section className="practice-tallies" aria-labelledby="practice-tallies-title">
        <div className="practice-tallies-heading">
          <h2 id="practice-tallies-title">Practice tallies</h2>
          <p>Live rounds reveal only the winning door and its pick count.</p>
        </div>
        <ul className="practice-tally-grid">
          {counts.map((count, door) => (
            <li key={door} className="practice-tally" data-winner={door === winner}>
              <DoorIcon door={door} />
              <div>
                <span className="practice-tally-label">
                  Door {doorNumber(door)}{door === winner && " · Winner"}{door === pick && " · Your pick"}
                </span>
                <strong>{count} {count === 1 ? "pick" : "picks"}</strong>
              </div>
            </li>
          ))}
        </ul>
      </section>
    </Arena>
  );
}

