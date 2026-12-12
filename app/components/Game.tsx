"use client";

import { useDecryptPublicValues, useDecryptValues, useEncrypt, useGrantPermit } from "@zama-fhe/react-sdk";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { type ContractFunctionArgs, type ContractFunctionName, formatEther, type Hex, zeroHash } from "viem";
import { sepolia } from "viem/chains";
import { useConfig, useConnect, useConnection, useConnectors, useDisconnect, useReadContract, useReadContracts, useSwitchChain } from "wagmi";
import { waitForTransactionReceipt, writeContract } from "wagmi/actions";
import { DOORS, EXPLORER, ODDDOOR_ADDRESS, Status } from "@/lib/config";
import { oddDoorAbi } from "@/lib/oddDoorAbi";
import DoorCards from "./DoorCards";

const DoorScene = dynamic(() => import("./DoorScene"), { ssr: false });

const contract = { address: ODDDOOR_ADDRESS, abi: oddDoorAbi } as const;
const ENTRY = 1_000_000_000_000_000n; // 0.001 ether, OddDoor.ENTRY
const POLL_MS = 3000;
type WriteFn = ContractFunctionName<typeof oddDoorAbi, "nonpayable" | "payable">;

type RoundTuple = readonly [number, bigint, number, bigint, number, number, bigint];
type Round = { status: number; closeTime: number; players: number; pot: bigint; winDoor: number; winCount: number; share: bigint };
const toRound = (t: RoundTuple | undefined): Round | undefined =>
  t && { status: t[0], closeTime: Number(t[1]), players: t[2], pot: t[3], winDoor: t[4], winCount: t[5], share: t[6] };

const eth = (wei: bigint) => `${Number(formatEther(wei)).toLocaleString(undefined, { maximumFractionDigits: 5 })} ETH`;
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

/** The pick is shown only on this device: remembered locally per wallet and round. */
const pickKey = (addr: string, r: bigint) => `odddoor:${ODDDOOR_ADDRESS}:${addr.toLowerCase()}:${r}`;
const loadPick = (addr: string | undefined, r: bigint | undefined) => {
  if (!addr || r === undefined) return null;
  const v = localStorage.getItem(pickKey(addr, r));
  return v === null ? null : Number(v);
};

function useNow() {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const id = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 250);
    return () => clearInterval(id);
  }, []);
  return now;
}

let webglCache: boolean | undefined;
function detectWebGL() {
  if (webglCache === undefined) {
    try {
      const c = document.createElement("canvas");
      webglCache = !!(c.getContext("webgl2") || c.getContext("webgl"));
    } catch {
      webglCache = false;
    }
  }
  return webglCache;
}
const noSubscribe = () => () => {};
/** null on the server, then whether this browser can draw the 3D scene. */
function useWebGL(): boolean | null {
  return useSyncExternalStore(noSubscribe, detectWebGL, () => null);
}

function errorText(e: unknown) {
  const err = e as { shortMessage?: string; message?: string };
  const m = err?.shortMessage ?? err?.message ?? String(e);
  if (/user rejected|denied/i.test(m)) return "You cancelled in your wallet.";
  return m.split("\n")[0].slice(0, 180);
}

export default function Game() {
  const wagmi = useConfig();
  const { address, isConnected, chainId } = useConnection();
  const connectors = useConnectors();
  const connect = useConnect();
  const disconnect = useDisconnect();
  const switchChain = useSwitchChain();
  const webgl = useWebGL();
  const now = useNow();

  // ------------------------------------------------------------ chain state (public reads only)

  const { data: currentRound, refetch: refetchRound } = useReadContract({
    ...contract,
    functionName: "currentRound",
    query: { refetchInterval: POLL_MS },
  });
  const r = currentRound;
  const prev = r !== undefined && r > 0n ? r - 1n : undefined;
  const me = address ?? "0x0000000000000000000000000000000000000000";

  const { data: reads, refetch: refetchReads } = useReadContracts({
    contracts: [
      { ...contract, functionName: "getRound", args: [r ?? 0n] },
      { ...contract, functionName: "getRound", args: [prev ?? 0n] },
      { ...contract, functionName: "hasJoined", args: [r ?? 0n, me] },
      { ...contract, functionName: "hasJoined", args: [prev ?? 0n, me] },
      { ...contract, functionName: "claimed", args: [prev ?? 0n, me] },
      { ...contract, functionName: "refunded", args: [prev ?? 0n, me] },
      { ...contract, functionName: "claimRequested", args: [prev ?? 0n, me] },
      { ...contract, functionName: "pickOf", args: [prev ?? 0n, me] },
      { ...contract, functionName: "MAX_PLAYERS" },
    ],
    query: { enabled: r !== undefined, refetchInterval: POLL_MS },
  });
  const cur = toRound(reads?.[0]?.result as RoundTuple | undefined);
  const last = prev !== undefined ? toRound(reads?.[1]?.result as RoundTuple | undefined) : undefined;
  const joinedCur = isConnected && reads?.[2]?.result === true;
  const joinedPrev = isConnected && prev !== undefined && reads?.[3]?.result === true;
  const claimedPrev = reads?.[4]?.result === true;
  const refundedPrev = reads?.[5]?.result === true;
  const requestedPrev = reads?.[6]?.result === true;
  const prevPickHandle = reads?.[7]?.result as Hex | undefined;
  const maxPlayers = (reads?.[8]?.result as number | undefined) ?? 50;
  const refresh = useCallback(async () => {
    await refetchRound();
    await refetchReads();
  }, [refetchRound, refetchReads]);

  // ------------------------------------------------------------ local UI state

  const [selected, setSelected] = useState<number | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState<bigint | null>(null);
  const [checkMine, setCheckMine] = useState(false);

  const sealedPick = joinedCur ? loadPick(address, r) : null;
  const prevPick = joinedPrev ? loadPick(address, prev) : null;

  // New round or new wallet: clear the local selection (adjusting state during render, not in an effect).
  const resetKey = `${r}:${address}`;
  const [seenKey, setSeenKey] = useState(resetKey);
  if (seenKey !== resetKey) {
    setSeenKey(resetKey);
    setSelected(null);
    setError(null);
    setCheckMine(false);
  }

  // ------------------------------------------------------------ which screen

  const expired = !!cur && cur.closeTime > 0 && now >= cur.closeTime;
  const full = !!cur && cur.players >= maxPlayers;
  const showResult =
    !!last && prev !== undefined && dismissed !== prev &&
    (last.status === Status.Settled || last.status === Status.Cancelled) &&
    !joinedCur && (joinedPrev || (cur?.players ?? 0) === 0);

  const openForPicks = !showResult && cur?.status === Status.Open && !expired && !full && !joinedCur;

  // ------------------------------------------------------------ zama hooks

  const encrypt = useEncrypt();
  const publicDecrypt = useDecryptPublicValues();
  const grantPermit = useGrantPermit();
  // Private decryption of my own pick, enabled only after a tap on "Check my door".
  const myPick = useDecryptValues(
    prevPickHandle && prevPickHandle !== zeroHash ? [{ encryptedValue: prevPickHandle, contractAddress: ODDDOOR_ADDRESS }] : [],
    { enabled: checkMine && !!prevPickHandle && prevPickHandle !== zeroHash },
  );
  const myPrevDoor = useMemo(() => {
    const v = prevPickHandle ? myPick.data?.[prevPickHandle] : undefined;
    return v === undefined ? null : Number(v as bigint);
  }, [myPick.data, prevPickHandle]);

  // ------------------------------------------------------------ actions

  const send = useCallback(
    async <F extends WriteFn>(call: { functionName: F; args?: ContractFunctionArgs<typeof oddDoorAbi, "nonpayable" | "payable", F>; value?: bigint }) => {
      const hash = await writeContract(wagmi, { ...contract, ...call } as Parameters<typeof writeContract>[1]);
      const receipt = await waitForTransactionReceipt(wagmi, { hash });
      if (receipt.status !== "success") throw new Error(`Transaction reverted: ${hash}`);
      return hash;
    },
    [wagmi],
  );

  const run = useCallback(
    async (label: string, fn: () => Promise<void>) => {
      setError(null);
      setBusy(label);
      try {
        await fn();
      } catch (e) {
        setError(errorText(e));
      } finally {
        setBusy(null);
        await refresh();
      }
    },
    [refresh],
  );

  const join = () =>
    run("Sealing your door…", async () => {
      if (selected === null || !address || r === undefined) return;
      const enc = await encrypt.mutateAsync({
        values: [{ type: "euint8", value: BigInt(selected) }],
        contractAddress: ODDDOOR_ADDRESS,
        userAddress: address,
      });
      setBusy("Confirm in your wallet…");
      await send({ functionName: "join", args: [enc.encryptedValues[0] as Hex, enc.inputProof], value: ENTRY });
      localStorage.setItem(pickKey(address, r), String(selected));
    });

  /** resolve (if still open) -> public decryption of [winDoor, winCount] -> finalizeRound. */
  const reveal = () =>
    run("Revealing the odd door…", async () => {
      if (r === undefined) return;
      if (cur?.status === Status.Open) {
        setBusy("Confirm the reveal in your wallet…");
        await send({ functionName: "resolve" });
        await refresh();
      }
      const after = toRound((await refetchReads()).data?.[0]?.result as RoundTuple | undefined);
      if (after?.status !== Status.Resolving) return; // cancelled, or someone else finished it
      const handles = (await refetchResult(r)) as readonly [Hex, Hex];
      setBusy("Waiting for public decryption of the winning door…");
      const dec = await publicDecrypt.mutateAsync([handles[0], handles[1]]); // order matters
      setBusy("Confirm the result in your wallet…");
      await send({ functionName: "finalizeRound", args: [dec.abiEncodedClearValues, dec.decryptionProof] });
    });

  const refetchResult = useCallback(
    async (round: bigint) => {
      const { readContract } = await import("wagmi/actions");
      return readContract(wagmi, { ...contract, functionName: "resultHandles", args: [round] });
    },
    [wagmi],
  );

  const checkMyDoor = () =>
    run("Sign once to read your own door…", async () => {
      await grantPermit.mutateAsync([ODDDOOR_ADDRESS]);
      setCheckMine(true);
    });

  const claim = () =>
    run("Claiming your share…", async () => {
      if (prev === undefined || !address) return;
      const { readContract } = await import("wagmi/actions");
      if (!requestedPrev) {
        setBusy("Confirm the claim request in your wallet…");
        await send({ functionName: "requestClaim", args: [prev] });
      }
      const h = await readContract(wagmi, { ...contract, functionName: "isWinnerHandle", args: [prev, address] });
      setBusy("Waiting for public decryption of your win…");
      const dec = await publicDecrypt.mutateAsync([h as Hex]);
      setBusy("Confirm the payout in your wallet…");
      await send({ functionName: "claim", args: [prev, dec.abiEncodedClearValues, dec.decryptionProof] });
    });

  const refund = () =>
    run("Refunding your entry…", async () => {
      if (prev === undefined) return;
      await send({ functionName: "refund", args: [prev] });
    });

  // ------------------------------------------------------------ what to show

  const timeLeft = cur && cur.closeTime > 0 ? Math.max(0, cur.closeTime - now) : null;
  const clock = timeLeft === null ? "2:00" : `${Math.floor(timeLeft / 60)}:${String(timeLeft % 60).padStart(2, "0")}`;
  const sceneRound = showResult ? last : cur;

  let status = "Pick the door nobody else picks.";
  let primary: { label: string; onClick?: () => void; disabled?: boolean } = { label: "Tap a door to pick it", disabled: true };
  const extra: { label: string; onClick: () => void }[] = [];
  let note: React.ReactNode = null;
  let highlight: number | null = selected;
  let sealed = false;
  let winner: number | null = null;

  if (!isConnected) {
    status = "Pick the door nobody else picks. Connect a wallet on Sepolia to play.";
    const c = connectors[0];
    primary = { label: c ? "Connect wallet" : "Install a browser wallet", onClick: c ? () => connect.mutate({ connector: c }) : undefined, disabled: !c || connect.isPending };
  } else if (chainId !== sepolia.id) {
    status = "Odd Door runs on Sepolia.";
    primary = { label: "Switch to Sepolia", onClick: () => switchChain.mutate({ chainId: sepolia.id }) };
  } else if (!cur) {
    status = "Reading the round…";
  } else if (showResult && last && prev !== undefined) {
    highlight = prevPick;
    sealed = prevPick !== null;
    if (last.status === Status.Cancelled) {
      status = "Fewer than 3 players joined, so the round was cancelled.";
      if (joinedPrev && !refundedPrev) primary = { label: `Get my ${eth(ENTRY)} back`, onClick: refund };
      else primary = { label: "Play the next round", onClick: () => setDismissed(prev) };
      if (joinedPrev && !refundedPrev) extra.push({ label: "Play the next round", onClick: () => setDismissed(prev) });
    } else if (last.winCount === 0) {
      status = "Nobody picked a real door, so the pot rolls into the next round.";
      primary = { label: "Play the next round", onClick: () => setDismissed(prev) };
    } else {
      winner = last.winDoor;
      const head = `Door ${last.winDoor + 1} was the odd one, picked by ${last.winCount}.`;
      if (!joinedPrev) {
        status = `${head} Every other door stays shut.`;
        primary = { label: "Play the next round", onClick: () => setDismissed(prev) };
      } else if (claimedPrev) {
        status = `${head} You claimed ${eth(last.share)}.`;
        primary = { label: "Play the next round", onClick: () => setDismissed(prev) };
      } else if (myPrevDoor === null) {
        status = `${head} Did you pick it? Only you can find out.`;
        primary = { label: myPick.isFetching ? "Decrypting your door…" : "Check my door", onClick: checkMyDoor, disabled: myPick.isFetching };
        extra.push({ label: "Play the next round", onClick: () => setDismissed(prev) });
        note = "Decrypts your own pick on this device. One signature the first time; nobody else sees it.";
      } else if (myPrevDoor === last.winDoor) {
        highlight = myPrevDoor;
        status = `${head} That was your door. Your share is ${eth(last.share)}.`;
        primary = { label: "Claim your share", onClick: claim };
        note = "Claiming reveals only that you won, never anyone else's door.";
      } else {
        highlight = myPrevDoor;
        status = `${head} You picked door ${myPrevDoor + 1}, which stays shut, and your pick stays hidden.`;
        primary = { label: "Play the next round", onClick: () => setDismissed(prev) };
      }
    }
  } else if (cur.status === Status.Resolving) {
    status = "Waiting for public decryption of the winning door and its count.";
    primary = { label: "Finish the reveal", onClick: reveal };
  } else if (cur.status === Status.Open && (expired || full)) {
    highlight = sealedPick;
    sealed = joinedCur;
    status = cur.players >= 3 ? "Time's up. Anyone can trigger the reveal." : "Time's up with fewer than 3 players: the round will be cancelled.";
    primary = { label: cur.players >= 3 ? "Reveal the odd door" : "Close the round", onClick: reveal };
  } else if (joinedCur) {
    highlight = sealedPick;
    sealed = true;
    status = "Your door is sealed. Nobody can see it, not even the contract owner.";
    primary = { label: "Sealed. Waiting for the timer", disabled: true };
  } else if (selected !== null) {
    status = `Door ${selected + 1} selected. Only your screen shows this.`;
    primary = { label: `Confirm door ${selected + 1} for ${eth(ENTRY)}`, onClick: join };
  } else if (cur.players === 0) {
    note = "The 2-minute timer starts with the first pick.";
  }

  if (busy) primary = { label: busy, disabled: true };

  const select = (i: number) => {
    if (!openForPicks || busy) return;
    setSelected((s) => (s === i ? null : i));
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const k = parseInt(e.key, 10);
      if (k >= 1 && k <= DOORS && !e.metaKey && !e.ctrlKey) select(k - 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const players = sceneRound?.players ?? 0;
  const pot = sceneRound?.pot ?? 0n;

  return (
    <div className={`stage${webgl === false ? " no3d" : ""}`}>
      {webgl && (
        <DoorScene
          doors={DOORS}
          selected={highlight}
          sealed={sealed}
          winner={winner}
          winCount={winner !== null ? (last?.winCount ?? null) : null}
          players={players}
          interactive={openForPicks && !busy}
          onSelect={select}
        />
      )}

      <header className="hud">
        <div className="brand">
          <h1>Odd Door</h1>
          <p>
            Pick the door nobody else picks. Picks and tallies stay encrypted with Zama FHE; only the winning door is revealed.
          </p>
        </div>
        <div className="right">
          <div className="stats">
            <div className={`stat${!showResult && timeLeft !== null && timeLeft <= 10 ? " urgent" : ""}`}>
              <b>{showResult ? "done" : clock}</b>
              <span>Time left</span>
            </div>
            <div className="stat">
              <b>{players}</b>
              <span>Players</span>
            </div>
            <div className="stat">
              <b>{eth(pot)}</b>
              <span>Pot</span>
            </div>
          </div>
          {isConnected && address && (
            <button type="button" className="wallet" onClick={() => disconnect.mutate()} title="Disconnect">
              {short(address)} · round {String(showResult ? prev : r)}
            </button>
          )}
        </div>
      </header>

      <footer className="dock">
        <p className={`status${error ? " error" : ""}`} role="status" aria-live="polite">
          {error ?? status}
        </p>
        <DoorCards doors={DOORS} selected={highlight} sealed={sealed} winner={winner} interactive={openForPicks && !busy} onSelect={select} />
        <div className="actions">
          <button type="button" className="primary" onClick={primary.onClick} disabled={primary.disabled || !primary.onClick}>
            {primary.label}
          </button>
          {!busy &&
            extra.map((x) => (
              <button key={x.label} type="button" className="secondary" onClick={x.onClick}>
                {x.label}
              </button>
            ))}
        </div>
        {note && <p className="note">{note}</p>}
        <p className="note">
          <a href={`${EXPLORER}/address/${ODDDOOR_ADDRESS}`} target="_blank" rel="noreferrer">
            Contract {short(ODDDOOR_ADDRESS)}
          </a>
        </p>
        <p className="note fallback-note">3D isn&apos;t available on this device, so the doors are shown as flat cards.</p>
      </footer>
    </div>
  );
}
