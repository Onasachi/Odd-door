"use client";

import type { LiveTableId } from "@/lib/config";
import Game from "./Game";
import { ArenaSceneVisibility } from "./GameShell";
import Providers from "./Providers";

// The wallet and Zama SDK use browser-only APIs. One set of providers serves both live tables, and a
// table stays mounted once entered, so its round keeps updating while another screen is open.
export default function ClientRoot({ table, entered, onPractice }: {
  table: LiveTableId | null;
  entered: readonly LiveTableId[];
  onPractice: () => void;
}) {
  return (
    <Providers>
      {entered.map((id) => (
        <div key={id} hidden={table !== id}>
          <ArenaSceneVisibility value={table === id}>
            <Game table={id} onPractice={onPractice} />
          </ArenaSceneVisibility>
        </div>
      ))}
    </Providers>
  );
}
