import type { CSSProperties } from "react";
import { VAULT_OAK_STAINS } from "@/lib/config";
import { VAULT_DOORS } from "./GameShell";
import "../app/practice-tallies.css";

type PracticeTalliesProps = {
  counts: readonly number[];
  winner: number;
  pick: number;
};

export default function PracticeTallies({ counts, winner, pick }: PracticeTalliesProps) {
  return (
    <section className="practice-ledger" aria-labelledby="practice-tallies-title">
      <header className="practice-ledger-heading">
        <h2 id="practice-tallies-title">Practice tallies</h2>
        <p>Live rounds reveal only the winning door and its pick count.</p>
      </header>
      <ul className="practice-ledger-doors">
        {VAULT_DOORS.map(({ name, color }, door) => {
          const count = counts[door];
          const won = door === winner;
          const chosen = door === pick;
          const material = {
            "--tally-stain": VAULT_OAK_STAINS[door],
            "--tally-accent": color,
            "--tally-picks": count,
          } as CSSProperties;

          return (
            <li key={name} className="practice-ledger-door" data-winner={won} data-chosen={chosen} style={material}>
              <div className="practice-ledger-door-heading">
                <span className="practice-ledger-number" aria-hidden="true">{String(door + 1).padStart(2, "0")}</span>
                <h3>{name}</h3>
              </div>
              <div className="practice-ledger-evidence">
                <p>{count} {count === 1 ? "pick" : "picks"}</p>
                {count > 0 && <span className="practice-ledger-marks" aria-hidden="true" />}
              </div>
              {(won || chosen) && (
                <p className="practice-ledger-status">
                  {won && <span>Winner</span>}
                  {chosen && <span>Your pick</span>}
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
