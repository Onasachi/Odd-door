"use client";

import { DOOR_COLORS } from "@/lib/config";

/** Door picker chips. Below the 3D scene they mirror it; without WebGL they become the flat 2D doors. */
export default function DoorCards(props: {
  doors: number;
  selected: number | null;
  sealed: boolean;
  winner: number | null;
  interactive: boolean;
  onSelect: (door: number) => void;
}) {
  const { doors, selected, sealed, winner, interactive, onSelect } = props;
  return (
    <div className="chips" aria-label="Doors">
      {Array.from({ length: doors }, (_, i) => {
        const mine = selected === i;
        const cls = ["chip", mine && sealed ? "sealed" : "", winner === i ? "won" : ""].join(" ");
        return (
          <button
            key={i}
            type="button"
            className={cls}
            style={{ ["--c" as string]: DOOR_COLORS[i] }}
            aria-pressed={mine}
            aria-label={`Door ${i + 1}`}
            disabled={!interactive}
            onClick={() => onSelect(i)}
          >
            {i + 1}
          </button>
        );
      })}
    </div>
  );
}
