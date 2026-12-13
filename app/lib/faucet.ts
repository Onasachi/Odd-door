import { useEffect, useRef, useState } from "react";
import { FAUCET_URL } from "./config";

/**
 * The game's faucet (scripts/faucet.ts) as the app sees it. "asking" is local: the request is on its way.
 * queued, sending and sent mean test ETH is coming; the rest mean it is not, and `message` says why.
 */
export type FaucetStatus = "asking" | "queued" | "sending" | "sent" | "enough" | "limited" | "empty" | "error";
export type Faucet = { address: string; status: FaucetStatus; amount?: string; hash?: string; next?: number; message?: string };

const COMING = new Set<FaucetStatus>(["asking", "queued", "sending", "sent"]);
/** True while test ETH from the faucet is on its way. */
export const faucetComing = (faucet: Faucet | null) => !!faucet && COMING.has(faucet.status);

const POLL_MS = 5000;
/** About three minutes of following one transfer. */
const MAX_POLLS = 36;

async function ask(idToken: string, address: string): Promise<Omit<Faucet, "address">> {
  try {
    const response = await fetch(FAUCET_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ idToken, address }),
      cache: "no-store",
    });
    const reply = (await response.json()) as Omit<Faucet, "address">;
    if (typeof reply?.status !== "string") throw new Error("Unexpected reply");
    return reply;
  } catch {
    return { status: "error", message: "The game's faucet couldn't be reached." };
  }
}

/**
 * Asks the game's faucet for test ETH when `wanted` (a wallet from signing in with Google or email that
 * holds too little), once per wallet while the game is open, and follows the transfer until it is sent,
 * the wallet holds enough, or the faucet says no. Never asks for a signature: the identity token is
 * part of the sign-in.
 */
export function useFaucet({
  address,
  wanted,
  idToken,
  onUpdate,
}: {
  address: string | undefined;
  wanted: boolean;
  idToken: () => Promise<string>;
  /** Called after each answer, to read the wallet's balance again. */
  onUpdate: () => void;
}): Faucet | null {
  const [faucet, setFaucet] = useState<Faucet | null>(null);
  const asked = useRef(new Set<string>());
  const mounted = useRef(true);
  const latest = useRef({ address, wanted, idToken, onUpdate });
  useEffect(() => {
    latest.current = { address, wanted, idToken, onUpdate };
  });
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (!FAUCET_URL || !address || !wanted || asked.current.has(address)) return;
    asked.current.add(address);
    const current = () => mounted.current && latest.current.address === address;
    void (async () => {
      await Promise.resolve();
      if (!current()) return;
      setFaucet({ address, status: "asking" });
      let token: string;
      try {
        token = await latest.current.idToken();
      } catch {
        if (current()) setFaucet({ address, status: "error", message: "Your sign-in couldn't be read, so the game can't send you test ETH." });
        return;
      }
      for (let poll = 0; poll < MAX_POLLS; poll++) {
        const reply = await ask(token, address);
        if (!current()) return;
        setFaucet({ ...reply, address });
        latest.current.onUpdate();
        if (!COMING.has(reply.status)) return;
        await new Promise((resolve) => setTimeout(resolve, POLL_MS));
        // Funded, or the player moved on: stop following.
        if (!current() || !latest.current.wanted) return;
      }
    })();
  }, [address, wanted]);

  return faucet?.address === address ? faucet : null;
}
