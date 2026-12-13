/**
 * Odd Door keeper. It watches the current round at every Odd Door table (the 5-minute vault and the
 * 1-minute quick match) and
 *   1. adds house players when a round is about to close with 1 or 2 players, so it reaches the
 *      3-player minimum and plays out instead of being cancelled;
 *   2. pushes the round through resolve -> publicDecrypt([winDoor, winCount]) -> finalizeRound,
 *      so nobody has to press "Reveal";
 *   3. claims the house players' winnings (or refunds) from the rounds it joined them to;
 *   4. when FAUCET_PORT is set, sends free test ETH from its wallet to players who sign in with
 *      Google or email (scripts/faucet.ts), between its own transactions.
 *
 * House players never start a round and only join as many as the minimum needs. They join a short
 * round once it is within HOUSE_JOIN_SECS of closing: a minute before the close in the vault, and as
 * soon as the first player seals a door in the 1-minute quick match. Each one picks a door with
 * crypto.randomInt, independently of the others, and the pick is encrypted like anyone's: a house
 * player cannot see other picks, and nobody can see its pick.
 *
 * One process serves every table, one transaction at a time, because the tables share the keeper's
 * wallet and the house wallets.
 *
 * Run from contracts/ (uses its Hardhat + FHEVM plugin, DEPLOYER_KEY and HOUSE_KEYS from contracts/.env):
 *   cd contracts && npx hardhat run ../scripts/keeper.ts --network sepolia
 * Optional env:
 *   HOUSE_KEYS       comma-separated private keys of the house wallets; empty turns house players off
 *   HOUSE_JOIN_SECS  how many seconds before the close house players join (default 60)
 *   ODDDOOR_ADDRESS  comma-separated table addresses; default: the OddDoor and OddDoorQuick deployment records
 *   KEEPER_POLL_MS   default 5000
 *   KEEPER_TICK_TIMEOUT_MS  abandon a pass that gets no answer for this long (default 120000)
 * The faucet (off unless FAUCET_PORT is set):
 *   FAUCET_PORT      port the app reaches the faucet on (deploy/docker-compose.yml uses 8787)
 *   FAUCET_AMOUNT    ETH sent to each player (default 0.005)
 *   FAUCET_BELOW     only wallets holding less than this many ETH are paid (default 0.002)
 *   FAUCET_DAILY     transfers per 24 hours, in all (default 20)
 *   FAUCET_RESERVE   ETH the faucet always leaves in the keeper's wallet (default 0.003)
 *   WEB3AUTH_CLIENT_ID  the app's Web3Auth client ID (default: the one in app/lib/config.ts)
 */
import { randomInt } from "node:crypto";
import type { Wallet } from "ethers";
import type { HardhatRuntimeEnvironment } from "hardhat/types";
import type { OddDoor } from "../contracts/types";
import { createFaucet } from "./faucet";

// `hardhat run` injects the runtime environment as a global. Importing "hardhat" here would be
// resolved relative to this file, outside contracts/, where it is not installed.
const hre = (globalThis as unknown as { hre: HardhatRuntimeEnvironment }).hre;

const POLL_MS = Number(process.env.KEEPER_POLL_MS ?? 5000);
const HOUSE_JOIN_SECS = BigInt(process.env.HOUSE_JOIN_SECS ?? 60);
const DOORS = 5;
/** Sealed picks older than this are replaced while idle, so a join never uses a stale proof. */
const SEAL_MAX_AGE_MS = 30 * 60_000;
const MAX_COLLECT_TRIES = 5;
/** A pass that gets no answer for this long is abandoned, so one hung request cannot freeze the keeper. */
const TICK_TIMEOUT_MS = Number(process.env.KEEPER_TICK_TIMEOUT_MS ?? 120_000);
/** Gas allowed for a house join in the balance check (a join on Sepolia used 1.6M). */
const JOIN_GAS = 2_000_000n;
/**
 * The lowest priority fee the keeper offers. Sepolia's suggested tip can be a few wei, which some block
 * builders skip: a house join with a 2-wei tip waited three blocks, nearly missing a quick-match close.
 * 0.01 gwei adds about 0.000016 ETH to a join.
 */
const MIN_TIP = 10_000_000n;
const Status = { Open: 0n, Resolving: 1n, Settled: 2n, Cancelled: 3n };
/** The app's Web3Auth client ID (app/lib/config.ts): a faucet request must carry a token issued for it. */
const WEB3AUTH_CLIENT_ID =
  process.env.WEB3AUTH_CLIENT_ID ??
  "BDki-fjftPnhju1UGWUFA0LaMo2g1zFpnXbTTe-BiCJ12VHP29S8ZtB4BvS11tj3bzoMtpshXnd77rijRmcOa_M";
/** The tables served by default: a label for the log, and the hardhat-deploy record. */
const DEFAULT_TABLES = [
  ["vault", "OddDoor"],
  ["quick", "OddDoorQuick"],
] as const;

const log = (...a: unknown[]) =>
  console.log(new Date().toISOString().slice(11, 19), ...a);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const firstLine = (e: unknown) => (e as Error).message.split("\n")[0];
// Wall-clock, not the latest block: on an idle chain the block timestamp never advances.
// If we are a little early, resolve reverts with TimerRunning and we retry on the next poll.
const nowSecs = () => BigInt(Math.floor(Date.now() / 1000));

/** A house player's pick, encrypted ahead of time: encrypting takes about 10 s on Sepolia. */
type Sealed = {
  door: number;
  handle: Uint8Array;
  proof: Uint8Array;
  at: number;
};

/** One OddDoor contract and what the keeper tracks for it. */
type Table = {
  address: string;
  game: OddDoor;
  entry: bigint;
  minPlayers: bigint;
  maxPlayers: bigint;
  log: (...a: unknown[]) => void;
  /** A ready pick per house wallet. An encrypted input is bound to one contract, so each table has its own. */
  sealed: Map<string, Sealed>;
  /** Rounds the keeper joined house players to, with each one's door, so it can claim a win without
   *  revealing a losing pick. Kept in memory: after a restart, use odd:claim / odd:refund. */
  joined: Map<bigint, Map<string, number>>;
  collectTries: Map<bigint, number>;
  last: string;
};

/** A table's current round, read at the start of each pass. */
type View = {
  t: Table;
  r: bigint;
  rd: Awaited<ReturnType<OddDoor["getRound"]>>;
};

async function main() {
  const { ethers, deployments, fhevm } = hre;
  await fhevm.initializeCLIApi();
  const [signer] = await ethers.getSigners();

  const targets: { label: string; address: string }[] = [];
  for (const address of (process.env.ODDDOOR_ADDRESS ?? "").split(",")) {
    const a = address.trim();
    if (a)
      targets.push({ label: `${a.slice(0, 6)}…${a.slice(-4)}`, address: a });
  }
  if (!targets.length) {
    for (const [label, name] of DEFAULT_TABLES) {
      const record = await deployments.getOrNull(name);
      if (record) targets.push({ label, address: record.address });
    }
  }

  const house: Wallet[] = (process.env.HOUSE_KEYS ?? "")
    .split(",")
    .map((k) => k.trim())
    .filter(Boolean)
    .map((k) => new ethers.Wallet(k, ethers.provider));
  log(`keeper as ${signer.address}`);
  log(
    house.length
      ? `house players ${house.map((w) => w.address).join(", ")}`
      : "house players off (no HOUSE_KEYS)",
  );

  const tables: Table[] = [];
  for (const { label, address } of targets) {
    if ((await ethers.provider.getCode(address)) === "0x") {
      log(`[${label}] no contract at ${address}, skipped`);
      continue;
    }
    const game = await ethers.getContractAt("OddDoor", address, signer);
    const [entry, minPlayers, maxPlayers, roundDuration] = await Promise.all([
      game.ENTRY(),
      game.MIN_PLAYERS(),
      game.MAX_PLAYERS(),
      game.roundDuration(),
    ]);
    const t: Table = {
      address,
      game,
      entry,
      minPlayers,
      maxPlayers,
      log: (...a) => log(`[${label}]`, ...a),
      sealed: new Map(),
      joined: new Map(),
      collectTries: new Map(),
      last: "",
    };
    const joins =
      roundDuration <= HOUSE_JOIN_SECS
        ? "as soon as a round starts"
        : `${HOUSE_JOIN_SECS}s before the close`;
    t.log(
      `OddDoor ${address}, ${roundDuration}s rounds${house.length ? `, house players join ${joins}` : ""}`,
    );
    tables.push(t);
  }
  if (!tables.length)
    throw new Error(
      "No OddDoor contract found: deploy one or set ODDDOOR_ADDRESS",
    );

  const asPlayer = (t: Table, w: Wallet) =>
    t.game.connect(w as unknown as Parameters<OddDoor["connect"]>[0]);

  /** Fee overrides for the keeper's transactions: the suggested fees, with a tip of at least MIN_TIP. */
  const fees = async () => {
    const fd = await ethers.provider.getFeeData();
    const suggested = fd.maxPriorityFeePerGas ?? 0n;
    const tip = suggested > MIN_TIP ? suggested : MIN_TIP;
    // ethers suggests maxFeePerGas = 2 × base fee + tip; keep the base-fee headroom, raise the tip.
    const headroom = (fd.maxFeePerGas ?? 0n) - suggested;
    return { maxPriorityFeePerGas: tip, maxFeePerGas: headroom + tip };
  };

  const faucetPort = Number(process.env.FAUCET_PORT ?? 0);
  const faucetEnv = {
    amount: process.env.FAUCET_AMOUNT ?? "0.005",
    below: process.env.FAUCET_BELOW ?? "0.002",
    reserve: process.env.FAUCET_RESERVE ?? "0.003",
    daily: Number(process.env.FAUCET_DAILY ?? 20),
  };
  const faucet =
    faucetPort > 0
      ? createFaucet({
          clientId: WEB3AUTH_CLIENT_ID,
          amount: ethers.parseEther(faucetEnv.amount),
          below: ethers.parseEther(faucetEnv.below),
          reserve: ethers.parseEther(faucetEnv.reserve),
          daily: faucetEnv.daily,
          from: signer.address,
          computeAddress: (publicKey) => ethers.computeAddress(publicKey),
          getBalance: (address) => ethers.provider.getBalance(address),
          send: async (to, value, onHash) => {
            const tx = await signer.sendTransaction({
              to,
              value,
              ...(await fees()),
            });
            onHash(tx.hash);
            await tx.wait();
          },
          log: (...a) => log("[faucet]", ...a),
        })
      : undefined;
  if (faucet) {
    faucet.listen(faucetPort);
    log(
      `[faucet] port ${faucetPort}: ${faucetEnv.amount} ETH to each signed-in player holding under ${faucetEnv.below} ETH, ` +
        `once a day each, at most ${faucetEnv.daily} a day, always keeping ${faucetEnv.reserve} ETH`,
    );
  }

  const seal = async (t: Table, w: Wallet) => {
    const door = randomInt(DOORS);
    const enc = await fhevm
      .createEncryptedInput(t.address, w.address)
      .add8(door)
      .encrypt();
    t.sealed.set(w.address, {
      door,
      handle: enc.handles[0],
      proof: enc.inputProof,
      at: Date.now(),
    });
  };

  const warned = new Set<string>();

  /** Joins up to `need` house players to round r. Returns true if any join was sent. */
  const addHouse = async (t: Table, r: bigint, need: number) => {
    const sent = [];
    const fee = await fees();
    for (const w of house) {
      if (sent.length === need) break;
      if (await t.game.hasJoined(r, w.address)) continue;
      const balance = await ethers.provider.getBalance(w.address);
      if (balance < t.entry + fee.maxFeePerGas * JOIN_GAS) {
        const key = `${t.address}:${r}:${w.address}`;
        if (!warned.has(key)) {
          warned.add(key);
          t.log(
            `  house player ${w.address} is low on test ETH (${ethers.formatEther(balance)})`,
          );
        }
        continue;
      }
      if (!t.sealed.has(w.address)) await seal(t, w);
      const s = t.sealed.get(w.address)!;
      t.sealed.delete(w.address); // each encrypted pick is used once
      const tx = await asPlayer(t, w).join(s.handle, s.proof, {
        value: t.entry,
        ...fee,
      });
      sent.push({ w, tx, door: s.door });
    }
    for (const { w, tx, door } of sent) {
      try {
        const rc = await tx.wait();
        // Recorded only once mined, so a retried join can never replace the door that counts.
        if (!t.joined.has(r)) t.joined.set(r, new Map());
        t.joined.get(r)!.set(w.address, door);
        t.log(`  house player ${w.address} joined round ${r}: ${rc!.hash}`);
      } catch (e) {
        t.log(
          `  house player ${w.address} could not join round ${r}: ${firstLine(e)}`,
        );
      }
    }
    return sent.length > 0;
  };

  /**
   * One step towards collecting the house players' winnings and refunds from finished round r.
   * Returns true when it sent a transaction, and false once nothing is left to collect.
   */
  const collectStep = async (t: Table, r: bigint) => {
    const rd = await t.game.getRound(r);
    if (rd.status !== Status.Settled && rd.status !== Status.Cancelled)
      return false;
    const seats = t.joined.get(r) ?? new Map<string, number>();
    for (const [addr, door] of seats) {
      const w = house.find((h) => h.address === addr)!;
      if (rd.status === Status.Cancelled) {
        if (!(await t.game.refunded(r, addr))) {
          const rc = await (
            await asPlayer(t, w).refund(r, await fees())
          ).wait();
          t.log(`  house player ${addr} refunded from round ${r}: ${rc!.hash}`);
          return true;
        }
      } else if (
        // Settled. The keeper chose this door, so it knows whether it won: a losing house pick is
        // never decrypted, and requestClaim is only sent for a win.
        rd.winCount > 0n &&
        BigInt(door) === rd.winDoor &&
        !(await t.game.claimed(r, addr))
      ) {
        if (!(await t.game.claimRequested(r, addr))) {
          await (await asPlayer(t, w).requestClaim(r, await fees())).wait();
          t.log(`  house player ${addr} won round ${r}, claim requested`);
          return true;
        }
        const dec = await fhevm.publicDecrypt([
          await t.game.isWinnerHandle(r, addr),
        ]);
        const rc = await (
          await asPlayer(t, w).claim(
            r,
            dec.abiEncodedClearValues,
            dec.decryptionProof,
            await fees(),
          )
        ).wait();
        t.log(
          `  house player ${addr} claimed ${ethers.formatEther(rd.share)} ETH from round ${r}: ${rc!.hash}`,
        );
        return true;
      }
      seats.delete(addr); // collected, or a losing pick: nothing left for this player
    }
    t.joined.delete(r);
    return false;
  };

  // The steps of a pass, in order of urgency. Each returns true when it acted.

  /** 1. House players: only for a round that has started and is about to close short of the minimum. */
  const fillShort = async ({ t, r, rd }: View) => {
    const now = nowSecs();
    const closingShort =
      house.length > 0 &&
      rd.status === Status.Open &&
      rd.players > 0n &&
      rd.players < t.minPlayers &&
      now < rd.closeTime &&
      rd.closeTime - now <= HOUSE_JOIN_SECS;
    return closingShort && addHouse(t, r, Number(t.minPlayers - rd.players));
  };

  /** 2. Resolve once the timer has run out (or the round is full). */
  const resolveDue = async ({ t, r, rd }: View) => {
    const due =
      rd.players > 0n &&
      (nowSecs() >= rd.closeTime || rd.players >= t.maxPlayers);
    if (rd.status !== Status.Open || !due) return false;
    t.log(`resolving round ${r}`);
    const rc = await (await t.game.resolve(await fees())).wait();
    t.log(`  resolve ${rc!.hash}`);
    try {
      const h = fhevm.computeTransactionHCU(rc!);
      if (h.globalHCU > 0)
        t.log(
          `  HCU ${h.globalHCU.toLocaleString()}, longest chain ${h.maxHCUDepth.toLocaleString()}`,
        );
    } catch {
      // HCU accounting is informational only
    }
    const after = await t.game.getRound(r);
    if (after.status === Status.Cancelled)
      t.log(`  round ${r} cancelled (fewer than ${t.minPlayers} players)`);
    return true;
  };

  /** 3. Public decryption of the result, checked on-chain by finalizeRound. */
  const finalize = async ({ t, r, rd }: View) => {
    if (rd.status !== Status.Resolving) return false;
    const [doorH, countH] = await t.game.resultHandles(r);
    t.log(`  public decryption for round ${r}...`);
    const dec = await fhevm.publicDecrypt([doorH, countH]); // order must match finalizeRound
    const rc = await (
      await t.game.finalizeRound(
        dec.abiEncodedClearValues,
        dec.decryptionProof,
        await fees(),
      )
    ).wait();
    const done = await t.game.getRound(r);
    t.log(
      `  finalized ${rc!.hash}: door ${Number(done.winDoor) + 1}, picked by ${done.winCount}`,
    );
    return true;
  };

  /** 4. Collect the house players' winnings and refunds from finished rounds, a transaction at a time. */
  const collectFinished = async ({ t, r }: View) => {
    for (const past of [...t.joined.keys()]) {
      if (past >= r) continue;
      try {
        if (await collectStep(t, past)) return true;
      } catch (e) {
        const n = (t.collectTries.get(past) ?? 0) + 1;
        t.collectTries.set(past, n);
        t.log(
          `  collecting round ${past} failed (${n}/${MAX_COLLECT_TRIES}): ${firstLine(e)}`,
        );
        if (n >= MAX_COLLECT_TRIES) {
          t.joined.delete(past);
          t.log(`  gave up on round ${past}: use odd:claim or odd:refund`);
        }
      }
    }
    return false;
  };

  /** 5. While idle, keep a fresh encrypted pick ready for every house player at every table, one per pass. */
  const sealNext = async () => {
    for (const t of tables) {
      for (const w of house) {
        const s = t.sealed.get(w.address);
        if (s && Date.now() - s.at <= SEAL_MAX_AGE_MS) continue;
        await seal(t, w);
        return true;
      }
    }
    return false;
  };

  /** One pass over every table. Returns true when it acted, so the next pass runs at once. */
  const tick = async (): Promise<boolean> => {
    const views: View[] = [];
    for (const t of tables) {
      try {
        const r = await t.game.currentRound();
        const rd = await t.game.getRound(r);
        const state = `round ${r}: status ${rd.status}, ${rd.players} players`;
        if (state !== t.last) t.log((t.last = state));
        views.push({ t, r, rd });
      } catch (e) {
        t.log(`  ${firstLine(e)}`);
      }
    }
    // Step by step across the tables, so a house join never waits behind another table's reveal.
    for (const step of [fillShort, resolveDue, finalize, collectFinished]) {
      for (const v of views) {
        try {
          if (await step(v)) return true;
        } catch (e) {
          // Another caller may have raced us (RoundNotOpen / NotResolving), or the close is a moment
          // away (TimerRunning). The next pass reads the round again.
          v.t.log(`  ${firstLine(e)}`);
        }
      }
    }
    // Test ETH for players who signed in, before the idle work of sealing picks.
    if (faucet && (await faucet.next())) return true;
    return sealNext();
  };

  for (;;) {
    let acted = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      acted = await Promise.race([
        tick(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () =>
              reject(
                new Error(
                  `no answer for ${TICK_TIMEOUT_MS / 1000}s, polling again`,
                ),
              ),
            TICK_TIMEOUT_MS,
          );
        }),
      ]);
    } catch (e) {
      // A request hung, or sealing a pick failed; poll again. Duplicate transactions from an
      // abandoned pass revert on the contract's own checks.
      log(`  ${firstLine(e)}`);
    } finally {
      clearTimeout(timer);
    }
    if (!acted) await sleep(POLL_MS);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
