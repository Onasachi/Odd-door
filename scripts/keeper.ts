/**
 * Odd Door keeper: watches the current round and pushes it through
 *   resolve -> publicDecrypt([winDoor, winCount]) -> finalizeRound
 * so a demo never waits on someone pressing "Reveal".
 *
 * Run from contracts/ (uses its Hardhat + FHEVM plugin and DEPLOYER_KEY from contracts/.env):
 *   cd contracts && npx hardhat run ../scripts/keeper.ts --network sepolia
 * Optional env: ODDDOOR_ADDRESS (defaults to the hardhat-deploy record), KEEPER_POLL_MS (default 5000).
 */
import type { HardhatRuntimeEnvironment } from "hardhat/types";

// `hardhat run` injects the runtime environment as a global. Importing "hardhat" here would be
// resolved relative to this file, outside contracts/, where it is not installed.
const hre = (globalThis as unknown as { hre: HardhatRuntimeEnvironment }).hre;

const POLL_MS = Number(process.env.KEEPER_POLL_MS ?? 5000);
const Status = { Open: 0n, Resolving: 1n, Settled: 2n, Cancelled: 3n };

const log = (...a: unknown[]) =>
  console.log(new Date().toISOString().slice(11, 19), ...a);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const { ethers, deployments, fhevm } = hre;
  await fhevm.initializeCLIApi();
  const address =
    process.env.ODDDOOR_ADDRESS ?? (await deployments.get("OddDoor")).address;
  const [signer] = await ethers.getSigners();
  const game = await ethers.getContractAt("OddDoor", address, signer);
  log(`keeper for OddDoor ${address} as ${signer.address}`);

  let last = "";
  for (;;) {
    try {
      const r = await game.currentRound();
      const rd = await game.getRound(r);
      // Wall-clock, not the latest block: on an idle chain the block timestamp never advances.
      // If we are a little early, resolve reverts with TimerRunning and we retry on the next poll.
      const now = BigInt(Math.floor(Date.now() / 1000));
      const state = `round ${r}: status ${rd.status}, ${rd.players} players`;
      if (state !== last) log((last = state));

      const due =
        rd.players > 0n &&
        (now >= rd.closeTime || rd.players >= (await game.MAX_PLAYERS()));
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
          log(`  round ${r} cancelled (fewer than 3 players)`);
        continue;
      }
      if (rd.status === Status.Resolving) {
        const [doorH, countH] = await game.resultHandles(r);
        log(`  public decryption for round ${r}...`);
        const dec = await fhevm.publicDecrypt([doorH, countH]); // order must match finalizeRound
        const rc = await (
          await game.finalizeRound(
            dec.abiEncodedClearValues,
            dec.decryptionProof,
          )
        ).wait();
        const done = await game.getRound(r);
        log(
          `  finalized ${rc!.hash}: door ${Number(done.winDoor) + 1}, picked by ${done.winCount}`,
        );
        continue;
      }
    } catch (e) {
      // Another caller may have raced us (RoundNotOpen / NotResolving); just poll again.
      log(`  ${(e as Error).message.split("\n")[0]}`);
    }
    await sleep(POLL_MS);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
