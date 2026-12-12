import { FhevmType } from "@fhevm/hardhat-plugin";
import { task, types } from "hardhat/config";
import type { HardhatRuntimeEnvironment } from "hardhat/types";

/**
 * Odd Door CLI. Examples (Sepolia):
 *   npx hardhat --network sepolia odd:status
 *   npx hardhat --network sepolia odd:join --door 3 --wallet 0
 *   npx hardhat --network sepolia odd:round --doors 3,3,5   (deployer + DEMO_KEYS join together)
 *   npx hardhat --network sepolia odd:resolve        (resolve -> publicDecrypt -> finalizeRound)
 *   npx hardhat --network sepolia odd:mypick --round 0 --wallet 0   (decrypt your own pick)
 *   npx hardhat --network sepolia odd:claim --round 0 --wallet 0
 *   npx hardhat --network sepolia odd:refund --round 0 --wallet 0
 * --wallet N picks the N-th key from DEMO_KEYS (comma-separated, in .env); default is DEPLOYER_KEY.
 * --signer N picks the N-th configured Hardhat account instead (handy on localhost).
 * Every task prints the HCU of the FHE transactions it sends.
 */

const STATUS = ["Open", "Resolving", "Settled", "Cancelled"];

async function setup(hre: HardhatRuntimeEnvironment, address: string | undefined, wallet: number, signerIndex = 0) {
  const { ethers, deployments, fhevm } = hre;
  await fhevm.initializeCLIApi();
  const addr = address ?? (await deployments.get("OddDoor")).address;
  let signer = (await ethers.getSigners())[signerIndex];
  if (wallet >= 0) {
    const keys = (process.env.DEMO_KEYS ?? "")
      .split(",")
      .map((k) => k.trim())
      .filter(Boolean);
    if (!keys[wallet]) throw new Error(`DEMO_KEYS has no wallet #${wallet}`);
    signer = new ethers.Wallet(keys[wallet], ethers.provider) as never;
  }
  const game = await ethers.getContractAt("OddDoor", addr, signer);
  return { game, addr, signer };
}

function hcu(hre: HardhatRuntimeEnvironment, label: string, receipt: unknown) {
  try {
    const info = hre.fhevm.computeTransactionHCU(receipt as never);
    console.log(`  HCU ${label}: total ${info.globalHCU.toLocaleString()}, depth ${info.maxHCUDepth.toLocaleString()}`);
  } catch (e) {
    console.log(`  HCU ${label}: unavailable (${(e as Error).message})`);
  }
}

task("odd:status", "Prints the current round")
  .addOptionalParam("address", "OddDoor address")
  .setAction(async (a, hre) => {
    const { game, addr } = await setup(hre, a.address, -1);
    const r = await game.currentRound();
    const rd = await game.getRound(r);
    const now = (await hre.ethers.provider.getBlock("latest"))!.timestamp;
    console.log(
      `OddDoor ${addr}  round ${r}: ${STATUS[Number(rd.status)]}, ${rd.players} players, pot ${hre.ethers.formatEther(rd.pot)} ETH`,
    );
    if (rd.closeTime > 0n) console.log(`  closes in ${Number(rd.closeTime) - now}s`);
    if (r > 0n) {
      const prev = await game.getRound(r - 1n);
      const result =
        prev.status === 2n
          ? prev.winCount > 0n
            ? `door ${Number(prev.winDoor) + 1} picked by ${prev.winCount}, share ${hre.ethers.formatEther(prev.share)} ETH`
            : "no valid door was picked; the pot rolled over"
          : "";
      console.log(`  previous round: ${STATUS[Number(prev.status)]}${result ? `, ${result}` : ""}`);
    }
  });

task("odd:join", "Joins the current round with an encrypted door (1-5)")
  .addOptionalParam("address", "OddDoor address")
  .addParam("door", "Door number as shown in the app, 1 to 5", undefined, types.int)
  .addOptionalParam("wallet", "Index into DEMO_KEYS", -1, types.int)
  .addOptionalParam("signer", "Index into the configured Hardhat accounts", 0, types.int)
  .setAction(async (a, hre) => {
    const { game, addr, signer } = await setup(hre, a.address, a.wallet, a.signer);
    const enc = await hre.fhevm
      .createEncryptedInput(addr, await signer.getAddress())
      .add8(a.door - 1)
      .encrypt();
    const tx = await game.join(enc.handles[0], enc.inputProof, { value: await game.ENTRY() });
    console.log(`join tx ${tx.hash}`);
    hcu(hre, "join", await tx.wait());
  });

task("odd:round", "Joins several wallets at once: encrypts every pick first, then sends the joins back-to-back")
  .addOptionalParam("address", "OddDoor address")
  .addParam("doors", "Comma-separated doors 1-5: the first for DEPLOYER_KEY, then one per DEMO_KEYS wallet")
  .setAction(async (a, hre) => {
    const { ethers, deployments, fhevm } = hre;
    const t0 = Date.now();
    const secs = () => ((Date.now() - t0) / 1000).toFixed(1);
    await fhevm.initializeCLIApi();
    console.log(`FHE API ready after ${secs()}s`);
    const addr = a.address ?? (await deployments.get("OddDoor")).address;
    const doors = String(a.doors)
      .split(",")
      .map((d) => Number(d.trim()));
    const keys = (process.env.DEMO_KEYS ?? "")
      .split(",")
      .map((k) => k.trim())
      .filter(Boolean);
    const [deployer] = await ethers.getSigners();
    const wallets = [deployer, ...keys.map((k) => new ethers.Wallet(k, ethers.provider))];
    if (doors.length > wallets.length) throw new Error(`${doors.length} doors but only ${wallets.length} wallets`);

    // 1) Encrypt everything first: the round timer starts at the first join, and encryption is the slow part.
    const encs = [];
    for (let i = 0; i < doors.length; i++) {
      const who = await wallets[i].getAddress();
      encs.push(
        await fhevm
          .createEncryptedInput(addr, who)
          .add8(doors[i] - 1)
          .encrypt(),
      );
      console.log(`encrypted a pick for ${who} after ${secs()}s`);
    }

    // 2) Send the joins back-to-back (different senders, so they can share a block), then wait for all.
    const game = await ethers.getContractAt("OddDoor", addr);
    const entry = await game.ENTRY();
    const txs = [];
    for (let i = 0; i < doors.length; i++) {
      const w = wallets[i] as unknown as Parameters<typeof game.connect>[0];
      txs.push(await game.connect(w).join(encs[i].handles[0], encs[i].inputProof, { value: entry }));
    }
    for (const tx of txs) {
      const rc = await tx.wait();
      console.log(`join ${tx.from} ${tx.hash} block ${rc?.blockNumber} status ${rc?.status}`);
    }
    const r = await game.currentRound();
    const rd = await game.getRound(r);
    console.log(`round ${r}: ${rd.players} players, pot ${ethers.formatEther(rd.pot)} ETH, all sent by ${secs()}s`);
  });

task("odd:resolve", "Resolves the round, publicly decrypts the result and finalizes it (keeper flow)")
  .addOptionalParam("address", "OddDoor address")
  .setAction(async (a, hre) => {
    const { game } = await setup(hre, a.address, -1);
    const r = await game.currentRound();
    let rd = await game.getRound(r);
    if (rd.status === 0n) {
      const tx = await game.resolve();
      console.log(`resolve tx ${tx.hash}`);
      hcu(hre, "resolve", await tx.wait());
      rd = await game.getRound(r);
      if (rd.status === 3n) return console.log(`round ${r} cancelled (fewer than 3 players)`);
    }
    const [doorH, countH] = await game.resultHandles(r);
    console.log("public decryption...");
    const dec = await hre.fhevm.publicDecrypt([doorH, countH]);
    const tx = await game.finalizeRound(dec.abiEncodedClearValues, dec.decryptionProof);
    console.log(`finalizeRound tx ${tx.hash}`);
    await tx.wait();
    rd = await game.getRound(r);
    console.log(
      `round ${r}: door ${Number(rd.winDoor) + 1} picked by ${rd.winCount}, share ${hre.ethers.formatEther(rd.share)} ETH`,
    );
  });

task("odd:mypick", "Privately decrypts your own pick (what the app's 'Check my door' does)")
  .addOptionalParam("address", "OddDoor address")
  .addParam("round", "Round id", undefined, types.int)
  .addOptionalParam("wallet", "Index into DEMO_KEYS", -1, types.int)
  .addOptionalParam("signer", "Index into the configured Hardhat accounts", 0, types.int)
  .setAction(async (a, hre) => {
    const { game, addr, signer } = await setup(hre, a.address, a.wallet, a.signer);
    const me = await signer.getAddress();
    const h = await game.pickOf(a.round, me);
    if (h === hre.ethers.ZeroHash) return console.log(`${me} did not join round ${a.round}`);
    // User decryption: signs an EIP-712 request; only this wallet is allowed to decrypt its pick.
    const door = await hre.fhevm.userDecryptEuint(FhevmType.euint8, h, addr, signer as never);
    console.log(`${me} picked door ${Number(door) + 1} in round ${a.round}`);
  });

task("odd:claim", "requestClaim -> publicDecrypt(isWinner) -> claim")
  .addOptionalParam("address", "OddDoor address")
  .addParam("round", "Round id", undefined, types.int)
  .addOptionalParam("wallet", "Index into DEMO_KEYS", -1, types.int)
  .addOptionalParam("signer", "Index into the configured Hardhat accounts", 0, types.int)
  .setAction(async (a, hre) => {
    const { game, signer } = await setup(hre, a.address, a.wallet, a.signer);
    const me = await signer.getAddress();
    if (!(await game.claimRequested(a.round, me))) {
      const tx = await game.requestClaim(a.round);
      hcu(hre, "requestClaim", await tx.wait());
    }
    const dec = await hre.fhevm.publicDecrypt([await game.isWinnerHandle(a.round, me)]);
    const tx = await game.claim(a.round, dec.abiEncodedClearValues, dec.decryptionProof);
    console.log(`claim tx ${tx.hash}`);
    await tx.wait();
  });

task("odd:refund", "Refunds an entry from a cancelled round")
  .addOptionalParam("address", "OddDoor address")
  .addParam("round", "Round id", undefined, types.int)
  .addOptionalParam("wallet", "Index into DEMO_KEYS", -1, types.int)
  .addOptionalParam("signer", "Index into the configured Hardhat accounts", 0, types.int)
  .setAction(async (a, hre) => {
    const { game } = await setup(hre, a.address, a.wallet, a.signer);
    const tx = await game.refund(a.round);
    console.log(`refund tx ${tx.hash}`);
    await tx.wait();
  });
