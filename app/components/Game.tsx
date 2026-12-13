"use client";

import { useDecryptPublicValues, useDecryptValues, useEncrypt, useGrantPermit } from "@zama-fhe/react-sdk";
import { useCallback, useEffect, useMemo, useState } from "react";
import { type Address, type ContractFunctionArgs, type ContractFunctionName, formatEther, type Hex, parseEventLogs, zeroAddress, zeroHash } from "viem";
import { sepolia } from "viem/chains";
import { type Connector, useBalance, useConfig, useConnect, useConnection, useConnectors, useDisconnect, useReadContract, useReadContracts, useSwitchChain } from "wagmi";
import { readContract, waitForTransactionReceipt, writeContract } from "wagmi/actions";
import { DOORS, FAUCET_BELOW, LIVE_TABLES, type LiveTableId, Status } from "@/lib/config";
import { faucetComing, useFaucet } from "@/lib/faucet";
import { oddDoorAbi } from "@/lib/oddDoorAbi";
import { WEB3AUTH_CONNECTOR_ID, web3AuthIdToken } from "@/lib/web3auth";
import { Arena, GameButton, HeaderControl, VAULT_DOORS } from "./GameShell";

const ENTRY = 1_000_000_000_000_000n;
const POLL_MS = 3000;
/**
 * The keeper reveals every round by itself, usually within half a minute of the close. Until this many seconds
 * after the close the app waits for it instead of offering the reveal buttons: a player's reveal sent at the same
 * moment lands just after the keeper's and reverts. After that, the buttons are the fallback for a missing keeper.
 */
const KEEPER_GRACE_S = 90;
/** Google's Sepolia faucet: free test ETH for anyone with a Google account, when the game's own faucet can't help. */
const GOOGLE_FAUCET_URL = "https://cloud.google.com/application/web3/faucet/ethereum/sepolia";

type WriteFn = ContractFunctionName<typeof oddDoorAbi, "nonpayable" | "payable">;
type RoundTuple = readonly [number, bigint, number, bigint, number, number, bigint];
type ConfirmedPick = { player: Address; round: bigint; door: number };
type Action = { label: string; onClick?: () => void; disabled?: boolean };

function toRound(tuple: RoundTuple | undefined) {
  if (!tuple) return undefined;
  const [status, closeTime, players, pot, winDoor, winCount, share] = tuple;
  return { status, closeTime: Number(closeTime), players, pot, winDoor, winCount, share };
}

const eth = (wei: bigint) => `${Number(formatEther(wei)).toLocaleString("en-US", { maximumFractionDigits: 5 })} ETH`;
const short = (address: Address) => `${address.slice(0, 6)}…${address.slice(-4)}`;
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

// Keyed by contract, so each table remembers its own picks.
const pickKey = (game: Address, player: Address, round: bigint) => `odddoor:${game}:${player.toLowerCase()}:${round}`;

function loadPick(game: Address, player: Address | undefined, round: bigint | undefined) {
  if (!player || round === undefined) return null;
  try {
    const raw = localStorage.getItem(pickKey(game, player, round));
    const door = raw === null ? -1 : Number(raw);
    return Number.isInteger(door) && door >= 0 && door < DOORS ? door : null;
  } catch {
    return null;
  }
}

function rememberPick(game: Address, { player, round, door }: ConfirmedPick) {
  try {
    localStorage.setItem(pickKey(game, player, round), String(door));
  } catch {
    // A confirmed entry remains usable with the in-memory pick or private decryption.
  }
}

function useNow() {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const id = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(id);
  }, []);
  return now;
}

function errorText(error: unknown) {
  const details = error as { shortMessage?: string; message?: string };
  const message = details?.shortMessage ?? details?.message ?? String(error);
  if (/user rejected|denied|signing rejected/i.test(message)) return "You cancelled in your wallet. You can try again here.";
  if (/provider not found/i.test(message)) return "Open Odd Door in a browser with a Sepolia-compatible wallet to continue.";
  if (/RoundClosed|RoundFull|RoundNotOpen/.test(message)) return "This round has closed. Watch for the reveal or join the next round.";
  if (/AlreadyJoined/.test(message)) return "This wallet already has a sealed door in this round.";
  if (/insufficient funds/i.test(message)) return "Your wallet needs Sepolia ETH for the entry and network fee.";
  if (/reverted for an unknown reason/i.test(message)) return "The network turned this transaction down. Check the round and try again.";
  return message.split("\n")[0].slice(0, 180);
}

/**
 * Sign-in with Google or email (Web3Auth) first, then the wallets this browser announced (EIP-6963),
 * MetaMask first. The generic injected connector (window.ethereum) only when no wallet announced itself:
 * with several extensions it belongs to whichever one claimed it, often not the player's. With sign-in
 * on offer, it is listed only when the browser has a wallet at all.
 */
function walletOptions(connectors: readonly Connector[]) {
  const signIn = connectors.filter((connector) => connector.id === WEB3AUTH_CONNECTOR_ID);
  const announced = connectors.filter((connector) => connector.id !== "injected" && connector.id !== WEB3AUTH_CONNECTOR_ID);
  const browser = announced.length
    ? [...announced].sort((a, b) => Number(b.id === "io.metamask") - Number(a.id === "io.metamask"))
    : connectors.filter((connector) =>
        connector.id === "injected" && (!signIn.length || (typeof window !== "undefined" && "ethereum" in window)));
  return [...signIn, ...browser];
}

export default function Game({ table = "vault", onPractice }: { table?: LiveTableId; onPractice?: () => void }) {
  const { address: gameAddress, name: tableName } = LIVE_TABLES[table];
  const contract = useMemo(() => ({ address: gameAddress, abi: oddDoorAbi, chainId: sepolia.id }) as const, [gameAddress]);
  const quick = table === "quick";
  const wagmi = useConfig();
  const { address, isConnected, isConnecting, isReconnecting, chainId, connector } = useConnection();
  const connectors = useConnectors();
  const connect = useConnect();
  const disconnect = useDisconnect();
  const switchChain = useSwitchChain();
  const now = useNow();
  const [selected, setSelected] = useState<number | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmedPick, setConfirmedPick] = useState<ConfirmedPick | null>(null);
  const [archiveRound, setArchiveRound] = useState<bigint | null>(null);
  const [dismissedResult, setDismissedResult] = useState<bigint | null>(null);
  const [checkedContext, setCheckedContext] = useState<string | null>(null);
  const [choosingWallet, setChoosingWallet] = useState(false);
  const [copied, setCopied] = useState(false);
  const wallets = useMemo(() => walletOptions(connectors), [connectors]);
  const signIn = wallets.some((wallet) => wallet.id === WEB3AUTH_CONNECTOR_ID);
  const connectLabel = signIn ? "Sign in" : "Connect wallet";
  const { data: balance, refetch: refetchBalance } = useBalance({
    address,
    chainId: sepolia.id,
    query: { enabled: !!address, refetchInterval: 15_000 },
  });
  // A wallet from signing in with Google or email starts empty: the game's faucet sends it test ETH.
  const faucet = useFaucet({
    address,
    wanted: connector?.id === WEB3AUTH_CONNECTOR_ID && chainId === sepolia.id && !!balance && balance.value < FAUCET_BELOW,
    idToken: () => web3AuthIdToken(connector),
    onUpdate: () => void refetchBalance(),
  });

  const { data: roundId, isError: roundError, refetch: refetchRound } = useReadContract({
    ...contract,
    functionName: "currentRound",
    query: { refetchInterval: POLL_MS },
  });

  const latestResult = roundId !== undefined && roundId > 0n ? roundId - 1n : undefined;
  const resultId = archiveRound ?? latestResult;
  const player = address ?? zeroAddress;
  const { data: reads, isError: readsError, refetch: refetchReads } = useReadContracts({
    chainId: sepolia.id,
    contracts: [
      { ...contract, functionName: "getRound", args: [roundId ?? 0n] },
      { ...contract, functionName: "getRound", args: [resultId ?? 0n] },
      { ...contract, functionName: "hasJoined", args: [roundId ?? 0n, player] },
      { ...contract, functionName: "hasJoined", args: [resultId ?? 0n, player] },
      { ...contract, functionName: "claimed", args: [resultId ?? 0n, player] },
      { ...contract, functionName: "refunded", args: [resultId ?? 0n, player] },
      { ...contract, functionName: "claimRequested", args: [resultId ?? 0n, player] },
      { ...contract, functionName: "pickOf", args: [resultId ?? 0n, player] },
      { ...contract, functionName: "MAX_PLAYERS" },
      { ...contract, functionName: "MIN_PLAYERS" },
      { ...contract, functionName: "roundDuration" },
    ],
    query: { enabled: roundId !== undefined, refetchInterval: POLL_MS },
  });
  const current = toRound(reads?.[0]?.result);
  const result = resultId !== undefined ? toRound(reads?.[1]?.result) : undefined;
  const ownConfirmation = confirmedPick?.player === address ? confirmedPick : null;
  const joinedCurrent = isConnected && (reads?.[2]?.result === true || (!!ownConfirmation && ownConfirmation.round === roundId));
  const joinedResult = isConnected && resultId !== undefined && reads?.[3]?.result === true;
  const claimedResult = reads?.[4]?.result === true;
  const refundedResult = reads?.[5]?.result === true;
  const requestedResult = reads?.[6]?.result === true;
  const resultPickHandle = reads?.[7]?.result;
  const maxPlayers = reads?.[8]?.result ?? 50;
  const minPlayers = reads?.[9]?.result ?? 3;
  const roundDuration = Number(reads?.[10]?.result ?? 300n);

  const [seenRound, setSeenRound] = useState(roundId);
  if (seenRound !== roundId && roundId !== undefined) {
    setSeenRound(roundId);
    if (seenRound !== undefined) setSelected(null);
  }
  const [seenAddress, setSeenAddress] = useState(address);
  if (seenAddress !== address) {
    setSeenAddress(address);
    // Preserve a door selected before the first wallet connection.
    if (seenAddress) {
      setSelected(null);
      setCheckedContext(null);
      setDismissedResult(null);
    }
    setError(null);
  }

  const finishedResult = result?.status === Status.Settled || result?.status === Status.Cancelled;
  if (archiveRound === null && selected === null && finishedResult && joinedResult && !joinedCurrent && resultId !== undefined && dismissedResult !== resultId) {
    setArchiveRound(resultId);
  }
  const viewingResult = archiveRound !== null;
  const expired = !!current?.closeTime && now >= current.closeTime;
  const full = !!current && current.players >= maxPlayers;
  const canPick = !viewingResult && current?.status === Status.Open && !expired && !full && !joinedCurrent;
  const canPreview = !viewingResult && !current;
  const timeLeft = current?.closeTime ? Math.max(0, current.closeTime - now) : null;
  const refresh = useCallback(async () => {
    await Promise.all([refetchRound(), refetchReads()]);
  }, [refetchRound, refetchReads]);

  const encrypt = useEncrypt();
  const publicDecrypt = useDecryptPublicValues();
  const grantPermit = useGrantPermit();
  const resultContext = `${address}:${resultId}`;
  const canDecryptResult = viewingResult && joinedResult && !!resultPickHandle && resultPickHandle !== zeroHash;
  const myPick = useDecryptValues(
    canDecryptResult ? [{ encryptedValue: resultPickHandle, contractAddress: gameAddress }] : [],
    { enabled: canDecryptResult && checkedContext === resultContext, retry: false },
  );
  const decryptedPick = resultPickHandle && checkedContext === resultContext ? myPick.data?.[resultPickHandle] : undefined;
  const myResultDoor = decryptedPick === undefined ? null : Number(decryptedPick);

  const send = useCallback(
    async <F extends WriteFn>(call: { functionName: F; args?: ContractFunctionArgs<typeof oddDoorAbi, "nonpayable" | "payable", F>; value?: bigint }) => {
      const hash = await writeContract(wagmi, { ...contract, ...call, account: address } as Parameters<typeof writeContract>[1]);
      setBusy("Waiting for network confirmation…");
      const receipt = await waitForTransactionReceipt(wagmi, { hash, chainId: sepolia.id });
      if (receipt.status !== "success") throw new Error("The network rejected the transaction. Refresh the round and try again.");
      return receipt;
    },
    [address, contract, wagmi],
  );

  const run = useCallback(async (label: string, action: () => Promise<void>) => {
    if (busy) return;
    setError(null);
    setBusy(label);
    try {
      await action();
    } catch (error) {
      setError(errorText(error));
    } finally {
      await refresh();
      setBusy(null);
    }
  }, [busy, refresh]);

  const connectWith = (connector: Connector) => run(
    connector.id === WEB3AUTH_CONNECTOR_ID ? "Finish signing in…" : `Open ${connector.name} to connect…`,
    async () => {
      setChoosingWallet(false);
      try {
        await connect.mutateAsync({ connector });
      } catch (error) {
        if (connector.id === WEB3AUTH_CONNECTOR_ID && /user rejected/i.test(String((error as Error)?.message))) {
          throw new Error("You closed the sign-in window. You can try again here.");
        }
        throw error;
      }
    },
  );

  const copyAddress = () => {
    if (!address) return;
    navigator.clipboard.writeText(address).then(
      () => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 2000);
      },
      () => setError(`Copy failed. Your wallet address is ${address}.`),
    );
  };

  const openFaucet = () => window.open(GOOGLE_FAUCET_URL, "_blank", "noopener,noreferrer");

  /** One wallet: connect to it. Several: the player chooses, since the first one announced is often not theirs. */
  const connectWallet = () => {
    if (busy) return;
    setError(null);
    if (wallets.length > 1) setChoosingWallet(true);
    else if (wallets[0]) void connectWith(wallets[0]);
    else setError("Open Odd Door in a browser with a Sepolia-compatible wallet, such as MetaMask.");
  };

  const switchNetwork = () => run("Confirm Sepolia in your wallet…", async () => {
    await switchChain.mutateAsync({ chainId: sepolia.id });
  });

  const walletAction = (action: Action): Action => {
    if (!isConnected) return { label: connectLabel, onClick: connectWallet, disabled: isConnecting || isReconnecting };
    if (chainId !== sepolia.id) return { label: "Switch to Sepolia", onClick: switchNetwork };
    return action;
  };

  const join = () => run("Encrypting your door…", async () => {
    if (!canPick || selected === null || !address || roundId === undefined) return;
    const encrypted = await encrypt.mutateAsync({
      values: [{ type: "euint8", value: BigInt(selected) }],
      contractAddress: gameAddress,
      userAddress: address,
    });
    if (await readContract(wagmi, { ...contract, functionName: "currentRound" }) !== roundId) {
      throw new Error("A new round has started. Choose a door for this round.");
    }
    setBusy("Confirm your entry in your wallet…");
    const receipt = await send({ functionName: "join", args: [encrypted.encryptedValues[0] as Hex, encrypted.inputProof], value: ENTRY });
    const [event] = parseEventLogs({
      abi: oddDoorAbi,
      eventName: "Joined",
      logs: receipt.logs.filter((log) => log.address.toLowerCase() === gameAddress.toLowerCase()),
    });
    const pick = { player: address, round: event?.args.round ?? roundId, door: selected };
    rememberPick(gameAddress, pick);
    setConfirmedPick(pick);
  });

  /** Whether round `id` has moved past `status`: another player or the keeper took the step this player tried. */
  const movedPast = useCallback(async (id: bigint, status: number) => {
    // A load-balanced RPC can answer from a node a block behind, so look twice before deciding it hasn't.
    for (let look = 0; look < 2; look++) {
      if (look) await new Promise((resolve) => setTimeout(resolve, 3000));
      try {
        if (await readContract(wagmi, { ...contract, functionName: "currentRound" }) !== id) return true;
        const round = toRound(await readContract(wagmi, { ...contract, functionName: "getRound", args: [id] }));
        if (round && round.status > status) return true;
      } catch {
        // Unreadable: treat as not moved on, so the player sees the original error.
      }
    }
    return false;
  }, [contract, wagmi]);

  const reveal = () => run("Opening the chambers…", async () => {
    if (roundId === undefined || !current) return;
    let from: number = current.status; // the status this player's next transaction moves the round on from
    try {
      if (await readContract(wagmi, { ...contract, functionName: "currentRound" }) !== roundId) return;
      if (current.status === Status.Open) {
        setBusy("Confirm the reveal in your wallet…");
        await send({ functionName: "resolve" });
      }
      const after = toRound(await readContract(wagmi, { ...contract, functionName: "getRound", args: [roundId] }));
      if (after?.status !== Status.Resolving) return;
      from = Status.Resolving;
      const handles = await readContract(wagmi, { ...contract, functionName: "resultHandles", args: [roundId] });
      setBusy("Decrypting the winning door…");
      const decrypted = await publicDecrypt.mutateAsync([handles[0], handles[1]]);
      if (await readContract(wagmi, { ...contract, functionName: "currentRound" }) !== roundId) return;
      setBusy("Confirm the result in your wallet…");
      await send({ functionName: "finalizeRound", args: [decrypted.abiEncodedClearValues, decrypted.decryptionProof] });
    } catch (error) {
      // The keeper reveals every round too. When its transaction lands first, this one reverts, but the round
      // has moved on, which is all the player wanted: nothing to report.
      const reverted = /revert/i.test(String((error as { message?: string } | undefined)?.message ?? ""));
      if (reverted && (await movedPast(roundId, from))) return;
      throw error;
    }
  });

  const checkMyDoor = () => run("Approve private access in your wallet…", async () => {
    if (!canDecryptResult) return;
    await grantPermit.mutateAsync([gameAddress]);
    if (checkedContext === resultContext) {
      await myPick.refetch();
    } else {
      setCheckedContext(resultContext);
    }
  });

  const claim = () => run("Preparing your share…", async () => {
    if (resultId === undefined || !address || !result?.winCount || myResultDoor !== result.winDoor) return;
    if (!requestedResult) {
      setBusy("Confirm the claim request in your wallet…");
      await send({ functionName: "requestClaim", args: [resultId] });
    }
    const handle = await readContract(wagmi, { ...contract, functionName: "isWinnerHandle", args: [resultId, address] });
    setBusy("Verifying your share…");
    const decrypted = await publicDecrypt.mutateAsync([handle]);
    setBusy("Confirm the payout in your wallet…");
    await send({ functionName: "claim", args: [resultId, decrypted.abiEncodedClearValues, decrypted.decryptionProof] });
  });

  const refund = () => run("Confirm the refund in your wallet…", async () => {
    if (resultId === undefined) return;
    await send({ functionName: "refund", args: [resultId] });
  });

  const select = (door: number) => {
    if ((!canPick && !canPreview) || busy) return;
    setSelected(door);
    setError(null);
  };

  const viewRound = (id: bigint) => {
    if (busy) return;
    setArchiveRound(id);
    setCheckedContext(null);
    setError(null);
  };

  const returnToArena = () => {
    if (latestResult !== undefined) setDismissedResult(latestResult);
    setArchiveRound(null);
    setCheckedContext(null);
    setError(null);
  };

  const displayRound = viewingResult ? result : current;
  const roundLabel = (viewingResult ? resultId : roundId)?.toString();
  const readFailed = roundError || readsError || (viewingResult ? reads?.[1]?.status === "failure" : reads?.[0]?.status === "failure");
  const selectedName = selected === null ? undefined : VAULT_DOORS[selected]?.name;
  const sealedDoor = ownConfirmation?.round === roundId ? ownConfirmation?.door : loadPick(gameAddress, address, roundId);
  const resultDoor = myResultDoor ?? (ownConfirmation?.round === resultId ? ownConfirmation?.door : loadPick(gameAddress, address, resultId)) ?? null;
  const winningDoor = result?.winCount ? VAULT_DOORS[result.winDoor] : undefined;

  let phase: "choose" | "seal" | "reveal" = "choose";
  let title = "Choose your door";
  let description = quick
    ? "Seal a door and house players join within seconds. A minute later, the least-picked door wins."
    : "Five doors. The least-picked door with at least one player wins.";
  let actionTitle = "The choice is yours";
  let actionDetail: string | undefined = "Select a door or press a number from 1 to 5.";
  let highlight = selected;
  let winner: number | null = null;
  let primary: Action | undefined = { label: "Choose a door", disabled: true };
  let secondary: Action | undefined;

  if (viewingResult) {
    phase = "reveal";
    highlight = joinedResult ? resultDoor : null;
    const replay = { label: "Back to the live round", onClick: returnToArena };
    primary = replay;

    if (!result || !finishedResult) {
      title = "Round chronicle";
      description = "Revisit the vault’s reveals and recover any unclaimed shares.";
      actionTitle = readFailed ? "The result is out of reach" : "Opening the chronicle";
      actionDetail = readFailed ? "The Sepolia result couldn’t be reached. Try again." : undefined;
      primary = { label: readFailed ? "Try again" : "Loading…", onClick: readFailed ? () => void refresh() : undefined, disabled: !readFailed };
      secondary = replay;
    } else if (result.status === Status.Cancelled) {
      title = "The vault stayed closed.";
      description = `This round had ${result.players} ${result.players === 1 ? "player" : "players"}. At least ${minPlayers} are needed to open a door.`;
      actionTitle = refundedResult ? "Entry returned" : joinedResult ? "Reclaim your entry" : "The live round awaits";
      actionDetail = refundedResult
        ? `${eth(ENTRY)} was returned to your wallet.`
        : joinedResult ? "The wallet that sealed your door receives the refund." : undefined;
      if (joinedResult && !refundedResult) {
        primary = walletAction({ label: `Refund ${eth(ENTRY)}`, onClick: refund });
        secondary = replay;
      }
    } else if (!winningDoor) {
      title = "The pot rolls over.";
      description = "No door opened. The prize carries into the next round.";
      actionTitle = "The next round awaits";
      actionDetail = undefined;
    } else {
      winner = result.winDoor;
      title = `${winningDoor.name} opens.`;
      description = `${result.winCount} ${result.winCount === 1 ? "player chose" : "players chose"} door ${result.winDoor + 1}, the least-picked door with an entry.`;
      if (!joinedResult) {
        actionTitle = "The live round awaits";
        actionDetail = undefined;
      } else if (claimedResult) {
        actionTitle = "Share claimed";
        actionDetail = `${eth(result.share)} was sent to your wallet.`;
      } else if (myResultDoor === null) {
        actionTitle = "Did you choose the odd door?";
        actionDetail = "Unseal your pick privately. Your wallet may ask for a signature.";
        primary = walletAction({
          label: myPick.isFetching ? "Checking your door…" : myPick.isError ? "Retry private check" : "Check my door",
          onClick: checkMyDoor,
          disabled: myPick.isFetching || !canDecryptResult,
        });
        secondary = replay;
      } else if (myResultDoor === result.winDoor) {
        actionTitle = "You found the odd door";
        actionDetail = `Your share is ${eth(result.share)}. Claiming publishes your win.`;
        primary = walletAction({ label: "Claim your share", onClick: claim });
        secondary = replay;
      } else {
        actionTitle = "Your door stayed sealed";
        actionDetail = `You picked ${VAULT_DOORS[myResultDoor]?.name ?? "a different door"}.`;
      }
    }
    if (finishedResult && !isConnected) {
      secondary = { label: `${connectLabel} to check entry`, onClick: connectWallet, disabled: isConnecting || isReconnecting };
    }
  } else if (!current) {
    actionTitle = readFailed ? "Live vault unavailable" : "Opening the vault";
    actionDetail = readFailed
      ? "The Sepolia round couldn’t be reached. Try again or enter practice."
      : selectedName ? `${selectedName} is selected. You can seal it once the live round loads.` : "Explore the doors while the live round loads.";
    primary = readFailed ? { label: "Try again", onClick: () => void refresh() } : { label: "Loading round…", disabled: true };
    if (readFailed && onPractice) secondary = { label: "Enter practice", onClick: onPractice };
  } else if (current.status === Status.Resolving || expired || full) {
    phase = "reveal";
    highlight = joinedCurrent ? sealedDoor ?? null : null;
    const canReveal = current.players >= minPlayers;
    const resolving = current.status === Status.Resolving;
    title = canReveal ? "The vault is sealed." : "The round has ended.";
    description = canReveal
      ? "All picks are locked. The reveal opens the door with the fewest entries."
      : `The round ended with fewer than ${minPlayers} players. Entries become refundable after it closes.`;
    if (now < current.closeTime + KEEPER_GRACE_S) {
      // The keeper is revealing it: a player's transaction now would only race it.
      actionTitle = resolving ? "The reveal has begun" : canReveal ? "Revealing the odd door" : "Closing the round";
      actionDetail = canReveal ? "The winning door opens within a minute." : "The round closes within a minute.";
      primary = { label: canReveal ? "Revealing…" : "Closing…", disabled: true };
    } else {
      actionTitle = resolving ? "The reveal has begun" : canReveal ? "Ready to reveal" : "Close the round";
      actionDetail = canReveal
        ? "The reveal is taking longer than usual. You can finish it from your wallet."
        : "Closing is taking longer than usual. You can close it from your wallet.";
      primary = walletAction({
        label: resolving ? "Finish reveal" : canReveal ? "Reveal the odd door" : "Close the round",
        onClick: reveal,
      });
    }
  } else if (joinedCurrent) {
    phase = "seal";
    highlight = sealedDoor ?? null;
    const sealedName = sealedDoor == null ? undefined : VAULT_DOORS[sealedDoor]?.name;
    title = "Your door is sealed.";
    description = "Your pick stays encrypted. Watch for the reveal when the clock runs out.";
    actionTitle = sealedName ? `${sealedName} is sealed` : "Your entry is sealed";
    actionDetail = quick && current.players < minPlayers
      ? `House players are joining to make ${minPlayers}.`
      : "Only the winning door opens.";
    primary = { label: "Waiting for the reveal", disabled: true };
  } else {
    // The round is open and this wallet has no door in it yet.
    if (selectedName) {
      actionTitle = `${selectedName} selected`;
      actionDetail = !isConnected
        ? `${signIn ? "Sign in" : "Connect your wallet"} to seal this door. Entry is ${eth(ENTRY)} on Sepolia, plus network fees.`
        : chainId !== sepolia.id
          ? `Switch networks to seal this door for ${eth(ENTRY)} on Sepolia, plus network fees.`
          : `Seal this door for ${eth(ENTRY)} on Sepolia, plus network fees.`;
      primary = walletAction({ label: "Seal this door", onClick: join });
    }
    // A wallet made by signing in with Google or email starts empty: the game's faucet sends it test
    // ETH. Otherwise, or if the faucet can't, show how to fund it straight away.
    if (isConnected && chainId === sepolia.id && address && balance) {
      const gift = faucet?.amount ? `${faucet.amount} ETH` : "free test ETH";
      if (faucetComing(faucet) && balance.value < FAUCET_BELOW) {
        const sent = faucet?.status === "sent";
        actionTitle = sent ? "Test ETH sent" : "Sending you test ETH";
        actionDetail = sent
          ? `${gift} is on its way to your wallet ${short(address)}. Your balance updates in a moment.`
          : `The game is sending ${gift} to your wallet ${short(address)} so you can play. It takes about 15 seconds.`;
        primary = { label: sent ? "Updating your balance…" : "Test ETH on its way…", disabled: true };
        secondary = undefined;
      } else if (balance.value < ENTRY) {
        actionTitle = "Add Sepolia ETH to play";
        actionDetail = `${faucet?.message ? `${faucet.message} ` : ""}Your wallet ${short(address)} holds ${eth(balance.value)}. Entry is ${eth(ENTRY)}, plus network fees. Send it test ETH, or get some free.`;
        primary = { label: copied ? "Address copied" : "Copy wallet address", onClick: copyAddress };
        secondary = { label: "Get free test ETH", onClick: openFaucet };
      }
    }
  }

  let timeDisplay = current ? clock(timeLeft ?? roundDuration) : "—";
  if (viewingResult) {
    if (result?.status === Status.Cancelled) timeDisplay = "Cancelled";
    else timeDisplay = finishedResult ? "Complete" : "—";
  } else if (phase === "reveal") {
    timeDisplay = "Closed";
  }
  const stats = [
    {
      label: viewingResult || phase === "reveal" ? "Round" : "Time left",
      value: timeDisplay,
      icon: "clock" as const,
      detail: !viewingResult && current && timeLeft === null ? "Starts on first entry" : undefined,
    },
    { label: "Players", value: displayRound ? `${displayRound.players} / ${maxPlayers}` : "—", icon: "players" as const },
    { label: "Prize", value: displayRound ? eth(displayRound.pot) : "—", icon: "pot" as const },
  ];

  const message = error ?? (viewingResult && myPick.isError && myResultDoor === null ? errorText(myPick.error) : null);
  const choosing = choosingWallet && !isConnected && !busy;
  if (choosing) {
    actionTitle = "Choose your wallet";
    actionDetail = wallets.some((wallet) => wallet.id === WEB3AUTH_CONNECTOR_ID)
      ? "Sign in with Google or email for a wallet in this page, or pick a browser wallet that holds Sepolia ETH."
      : "This browser has several wallets. Pick the one that holds your Sepolia ETH.";
  }
  if (busy) primary = { label: busy, disabled: true };

  return (
    <>
      <HeaderControl>
        {isConnected && address ? (
          <span className="game-wallet-group">
            <GameButton
              tone="quiet"
              className="game-wallet-chip"
              title={`Copy ${address}`}
              aria-label={copied ? "Wallet address copied" : `Copy wallet address ${address}`}
              data-state={chainId === sepolia.id ? "connected" : "wrong-network"}
              onClick={copyAddress}
            >
              {copied ? "Copied" : short(address)}
              <svg className="game-wallet-icon" viewBox="0 0 16 16" aria-hidden="true">
                <rect x="5.5" y="5.5" width="8" height="8" rx="1.5" />
                <path d="M10.5 3.5V3A1.5 1.5 0 0 0 9 1.5H4A1.5 1.5 0 0 0 2.5 3v5A1.5 1.5 0 0 0 4 9.5h.5" />
              </svg>
            </GameButton>
            <GameButton
              tone="quiet"
              className="game-wallet-chip game-wallet-disconnect"
              title={signIn ? "Sign out" : "Disconnect wallet"}
              aria-label={signIn ? "Sign out" : "Disconnect wallet"}
              disabled={!!busy}
              onClick={() => disconnect.mutate()}
            >
              <svg className="game-wallet-icon" viewBox="0 0 16 16" aria-hidden="true">
                <path d="M6.5 2.5h-3a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h3" />
                <path d="m10.5 11 3-3-3-3M13.5 8h-7" />
              </svg>
            </GameButton>
          </span>
        ) : isConnecting || isReconnecting ? (
          <span className="game-wallet-chip" data-state="disconnected" role="status">{signIn ? "Signing in…" : "Linking wallet…"}</span>
        ) : (
          <GameButton tone="quiet" className="game-wallet-chip" data-state="disconnected" disabled={!!busy} onClick={connectWallet}>
            {connectLabel}
          </GameButton>
        )}
      </HeaderControl>
      <Arena
        eyebrow={viewingResult ? "Round chronicle" : roundLabel === undefined ? tableName : `${tableName} · Round ${roundLabel}`}
        title={title}
        description={description}
        phase={phase}
        stats={stats}
        selected={highlight}
        winner={winner}
        onSelect={(canPick || canPreview) && !busy ? select : undefined}
        actionTitle={actionTitle}
        actionDetail={actionDetail}
        actions={(
          <div className="game-live-actions" aria-live="polite">
            {choosing ? (
              <>
                {wallets.map((wallet) => (
                  <GameButton key={wallet.uid} tone="secondary" className="game-wallet-option" onClick={() => void connectWith(wallet)}>
                    {/* eslint-disable-next-line @next/next/no-img-element -- the wallet's own data-URI icon */}
                    {wallet.icon && <img src={wallet.icon} alt="" />}
                    {wallet.name}
                  </GameButton>
                ))}
                <GameButton tone="quiet" onClick={() => setChoosingWallet(false)}>Cancel</GameButton>
              </>
            ) : (
              <>
                {primary && <GameButton onClick={primary.onClick} disabled={primary.disabled}>{primary.label}</GameButton>}
                {secondary && !busy && <GameButton tone="secondary" onClick={secondary.onClick}>{secondary.label}</GameButton>}
              </>
            )}
          </div>
        )}
        notice={message && <p className="game-error" role="alert">{message}</p>}
      >
        {latestResult !== undefined && (
          <nav className="game-history" aria-label="Round chronicle">
            {!viewingResult && (
              <GameButton tone="quiet" disabled={!!busy} onClick={() => viewRound(latestResult)}>Round chronicle</GameButton>
            )}
            {viewingResult && resultId !== undefined && (
              <>
                <GameButton tone="quiet" className="game-chronicle-arrow" aria-label="Older round" disabled={!!busy || resultId === 0n} onClick={() => viewRound(resultId - 1n)}>
                  <span aria-hidden="true">←</span>
                </GameButton>
                <span className="game-chronicle-round" aria-live="polite">Round {resultId.toString()}</span>
                <GameButton tone="quiet" className="game-chronicle-arrow" aria-label="Newer round" disabled={!!busy || resultId >= latestResult} onClick={() => viewRound(resultId + 1n)}>
                  <span aria-hidden="true">→</span>
                </GameButton>
              </>
            )}
          </nav>
        )}
      </Arena>
    </>
  );
}
