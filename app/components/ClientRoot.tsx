"use client";

import Providers from "./Providers";
import Game from "./Game";

// The wallet and Zama SDK use browser-only APIs.
export default function ClientRoot({ onPractice }: { onPractice: () => void }) {
  return (
    <Providers>
      <Game onPractice={onPractice} />
    </Providers>
  );
}
