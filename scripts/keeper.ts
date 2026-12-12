/**
 * Odd Door keeper. It watches the current round and
 *   1. adds house players when a round is about to close with 1 or 2 players, so it reaches the
 *      3-player minimum and plays out instead of being cancelled;
 *   2. pushes the round through resolve -> publicDecrypt([winDoor, winCount]) -> finalizeRound,
 *      so nobody has to press "Reveal";
 *   3. claims the house players' winnings (or refunds) from the rounds it joined them to.
 *
 * House players never start a round and only join as many as the minimum needs. Each one picks a
 * door with crypto.randomInt, independently of the others, and the pick is encrypted like anyone's:
 * a house player cannot see other picks, and nobody can see its pick.
 *
 * Run from contracts/ (uses its Hardhat + FHEVM plugin, DEPLOYER_KEY and HOUSE_KEYS from contracts/.env):
 *   cd contracts && npx hardhat run ../scripts/keeper.ts --network sepolia
 * Optional env:
 *   HOUSE_KEYS       comma-separated private keys of the house wallets; empty turns house players off
 *   HOUSE_JOIN_SECS  how many seconds before the close house players join (default 60)
 *   ODDDOOR_ADDRESS  defaults to the hardhat-deploy record
 *   KEEPER_POLL_MS   default 5000
 *   KEEPER_TICK_TIMEOUT_MS  abandon a pass that gets no answer for this long (default 120000)
 */
import { randomInt } from "node:crypto";
import type { Wallet } from "ethers";
import type { HardhatRuntimeEnvironment } from "hardhat/types";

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
const Status = { Open: 0n, Resolving: 1n, Settled: 2n, Cancelled: 3n };

const log = (...a: unknown[]) =>
  console.log(new Date().toISOString().slice(11, 19), ...a);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const firstLine = (e: unknown) => (e as Error).message.split("\n")[0];

/** A house player's pick, encrypted ahead of time: encrypting takes about 10 s on Sepolia. */
type Sealed = {
  door: number;
  handle: Uint8Array;
  proof: Uint8Array;
  at: number;
};

async function main() {
  const { ethers, deployments, fhevm } = hre;
  await fhevm.initializeCLIApi();
  const address =
    process.env.ODDDOOR_ADDRESS ?? (await deployments.get("OddDoor")).address;
  const [signer] = await ethers.getSigners();
  const game = await ethers.getContractAt("OddDoor", address, signer);
  const [entry, minPlayers, maxPlayers] = await Promise.all([
    game.ENTRY(),
    game.MIN_PLAYERS(),
    game.MAX_PLAYERS(),
  ]);
  log(`keeper for OddDoor ${address} as ${signer.address}`);

  const house: Wallet[] = (process.env.HOUSE_KEYS ?? "")
    .split(",")
    .map((k) => k.trim())
    .filter(Boolean)
    .map((k) => new ethers.Wallet(k, ethers.provider));
  log(
    house.length
      ? `house players ${house.map((w) => w.address).join(", ")}, joining ${HOUSE_JOIN_SECS}s before the close`
      : "house players off (no HOUSE_KEYS)",
  );
  const asPlayer = (w: Wallet) =>
    game.connect(w as unknown as Parameters<typeof game.connect>[0]);

  const sealed = new Map<string, Sealed>();
  const seal = async (w: Wallet) => {
    const door = randomInt(DOORS);
    const enc = await fhevm
      .createEncryptedInput(address, w.address)
      .add8(door)
      .encrypt();
    sealed.set(w.address, {
      door,
      handle: enc.handles[0],
      proof: enc.inputProof,
      at: Date.now(),
    });
  };

  // Rounds this keeper joined house players to, with each one's door, so it can claim a win
  // without revealing a losing pick. Kept in memory: after a restart, use odd:claim / odd:refund.
  const joined = new Map<bigint, Map<string, number>>();
  const collectTries = new Map<bigint, number>();
  const warned = new Set<string>();

  /** Joins up to `need` house players to round r. Returns true if any join was sent. */
  const addHouse = async (r: bigint, need: number) => {
    const sent = [];
    for (const w of house) {
      if (sent.length === need) break;
      if (await game.hasJoined(r, w.address)) continue;
      const fee = (await ethers.provider.getFeeData()).maxFeePerGas ?? 0n;
      const balance = await ethers.provider.getBalance(w.address);
      if (balance < entry + fee * 1_500_000n) {
        if (!warned.has(`${r}:${w.address}`)) {
          warned.add(`${r}:${w.address}`);
          log(
            `  house player ${w.address} is low on test ETH (${ethers.formatEther(balance)})`,
          );
        }
        continue;
      }
      if (!sealed.has(w.address)) await seal(w);
      const s = sealed.get(w.address)!;
      sealed.delete(w.address); // each encrypted pick is used once
      const tx = await asPlayer(w).join(s.handle, s.proof, { value: entry });
      sent.push({ w, tx, door: s.door });
    }
    for (const { w, tx, door } of sent) {
      try {
        const rc = await tx.wait();
        // Recorded only once mined, so a retried join can never replace the door that counts.
        if (!joined.has(r)) joined.set(r, new Map());
        joined.get(r)!.set(w.address, door);
        log(`  house player ${w.address} joined round ${r}: ${rc!.hash}`);
      } catch (e) {
        log(
          `  house player ${w.address} could not join round ${r}: ${firstLine(e)}`,
        );
      }
    }
    return sent.length > 0;
  };

  /** Claims house winnings or refunds from a finished round. Returns false while it is unfinished. */
  const collect = async (r: bigint) => {
    const rd = await game.getRound(r);
    if (rd.status !== Status.Settled && rd.status !== Status.Cancelled)
      return false;
    for (const [addr, door] of joined.get(r) ?? []) {
      const w = house.find((h) => h.address === addr)!;
      if (!(await game.hasJoined(r, addr))) continue;
      if (rd.status === Status.Cancelled) {
        if (await game.refunded(r, addr)) continue;
        const rc = await (await asPlayer(w).refund(r)).wait();
        log(`  house player ${addr} refunded from round ${r}: ${rc!.hash}`);
        continue;
      }
      // Settled. The keeper chose this door, so it knows whether it won: a losing house pick is
      // never decrypted, and requestClaim is only sent for a win.
      if (rd.winCount === 0n || BigInt(door) !== rd.winDoor) continue;
      if (await game.claimed(r, addr)) continue;
      if (!(await game.claimRequested(r, addr)))
        await (await asPlayer(w).requestClaim(r)).wait();
      const dec = await fhevm.publicDecrypt([
        await game.isWinnerHandle(r, addr),
      ]);
      const rc = await (
        await asPlayer(w).claim(
          r,
          dec.abiEncodedClearValues,
          dec.decryptionProof,
        )
      ).wait();
      log(
        `  house player ${addr} claimed ${ethers.formatEther(rd.share)} ETH from round ${r}: ${rc!.hash}`,
      );
    }
    return true;
  };

  let last = "";
  /** One pass over the current round. Returns true when it acted, so the next pass runs at once. */
  const tick = async (): Promise<boolean> => {
    const r = await game.currentRound();
    const rd = await game.getRound(r);
    // Wall-clock, not the latest block: on an idle chain the block timestamp never advances.
    // If we are a little early, resolve reverts with TimerRunning and we retry on the next poll.
    const now = BigInt(Math.floor(Date.now() / 1000));
    const state = `round ${r}: status ${rd.status}, ${rd.players} players`;
    if (state !== last) log((last = state));

    // 1. House players: only for a round that has started and is about to close short of the minimum.
    const closingShort =
      rd.status === Status.Open &&
      rd.players > 0n &&
      rd.players < minPlayers &&
      now < rd.closeTime &&
      rd.closeTime - now <= HOUSE_JOIN_SECS;
    if (closingShort && house.length) {
      if (await addHouse(r, Number(minPlayers - rd.players))) return true;
    }

    // 2. Resolve once the timer has run out (or the round is full).
    const due =
      rd.players > 0n && (now >= rd.closeTime || rd.players >= maxPlayers);
    if (rd.status === Status.Open && due) {
      log(`resolving round ${r}`);
      const rc = await (await game.resolve()).wait();
      log(`  resolve ${rc!.hash}`);
      try {
        const h = fhevm.computeTransactionHCU(rc!);
        if (h.globalHCU > 0)
          log(
            `  HCU ${h.globalHCU.toLocaleString()}, longest chain ${h.maxHCUDepth.toLocaleString()}`,
          );
      } catch {
        // HCU accounting is informational only
      }
      const after = await game.getRound(r);
      if (after.status === Status.Cancelled)
        log(`  round ${r} cancelled (fewer than ${minPlayers} players)`);
      return true;
    }

    // 3. Public decryption of the result, checked on-chain by finalizeRound.
    if (rd.status === Status.Resolving) {
      const [doorH, countH] = await game.resultHandles(r);
      log(`  public decryption for round ${r}...`);
      const dec = await fhevm.publicDecrypt([doorH, countH]); // order must match finalizeRound
      const rc = await (
        await game.finalizeRound(dec.abiEncodedClearValues, dec.decryptionProof)
      ).wait();
      const done = await game.getRound(r);
      log(
        `  finalized ${rc!.hash}: door ${Number(done.winDoor) + 1}, picked by ${done.winCount}`,
      );
      return true;
    }

    // 4. Collect the house players' winnings and refunds from finished rounds.
    for (const past of [...joined.keys()]) {
      if (past >= r) continue;
      try {
        if (await collect(past)) joined.delete(past);
      } catch (e) {
        const n = (collectTries.get(past) ?? 0) + 1;
        collectTries.set(past, n);
        log(
          `  collecting round ${past} failed (${n}/${MAX_COLLECT_TRIES}): ${firstLine(e)}`,
        );
        if (n >= MAX_COLLECT_TRIES) {
          joined.delete(past);
          log(`  gave up on round ${past}: use odd:claim or odd:refund`);
        }
      }
    }

    // 5. While idle, keep a fresh encrypted pick ready for every house player.
    for (const w of house) {
      const s = sealed.get(w.address);
      if (!s || Date.now() - s.at > SEAL_MAX_AGE_MS) await seal(w);
    }
    return false;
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
      // Another caller may have raced us (RoundNotOpen / NotResolving), or a request hung; poll again.
      // Duplicate transactions from an abandoned pass revert on the contract's own checks.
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
