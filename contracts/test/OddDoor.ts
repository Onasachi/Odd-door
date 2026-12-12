import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { time } from "@nomicfoundation/hardhat-network-helpers";
import { FhevmType } from "@fhevm/hardhat-plugin";
import { expect } from "chai";
import { ethers, fhevm } from "hardhat";
import { ClaimAttacker, ClaimAttacker__factory, OddDoor, OddDoor__factory } from "../types";

const ROUND_SECS = 120;
const ENTRY = ethers.parseEther("0.001");
const Status = { Open: 0n, Resolving: 1n, Settled: 2n, Cancelled: 3n };

describe("OddDoor (mock mode)", function () {
  let signers: HardhatEthersSigner[];
  let game: OddDoor;
  let addr: string;

  before(async function () {
    signers = await ethers.getSigners();
  });

  beforeEach(async function () {
    if (!fhevm.isMock) {
      console.warn("OddDoor tests run in FHEVM mock mode only");
      this.skip();
    }
    const factory = (await ethers.getContractFactory("OddDoor")) as OddDoor__factory;
    game = (await factory.deploy(ROUND_SECS)) as OddDoor;
    addr = await game.getAddress();
  });

  // ------------------------------------------------------------ helpers

  async function encPick(player: HardhatEthersSigner, door: number) {
    return fhevm.createEncryptedInput(addr, player.address).add8(door).encrypt();
  }

  async function join(player: HardhatEthersSigner, door: number, value: bigint = ENTRY) {
    const enc = await encPick(player, door);
    return game.connect(player).join(enc.handles[0], enc.inputProof, { value });
  }

  /** Every signer from index `offset` joins with the given doors. */
  async function joinAll(doors: number[], offset = 1) {
    for (let i = 0; i < doors.length; i++) {
      await (await join(signers[offset + i], doors[i])).wait();
    }
  }

  async function resolveAndDecrypt() {
    const r = await game.currentRound();
    await time.increase(ROUND_SECS);
    await (await game.resolve()).wait();
    const [doorH, countH] = await game.resultHandles(r);
    return { r, doorH, countH, dec: await fhevm.publicDecrypt([doorH, countH]) };
  }

  /** Plays a full round with `doors` and returns the verified result. */
  async function playRound(doors: number[]) {
    await joinAll(doors);
    const { r, dec } = await resolveAndDecrypt();
    await (await game.finalizeRound(dec.abiEncodedClearValues, dec.decryptionProof)).wait();
    const round = await game.getRound(r);
    expect(round.status).to.eq(Status.Settled);
    return { r, winDoor: Number(round.winDoor), winCount: Number(round.winCount) };
  }

  /** requestClaim -> publicDecrypt(isWinner) -> claim, as the app will do it. */
  async function requestAndDecrypt(player: HardhatEthersSigner, r: bigint) {
    await (await game.connect(player).requestClaim(r)).wait();
    const h = await game.isWinnerHandle(r, player.address);
    return { h, dec: await fhevm.publicDecrypt([h]) };
  }

  async function claimFor(player: HardhatEthersSigner, r: bigint) {
    const { dec } = await requestAndDecrypt(player, r);
    return game.connect(player).claim(r, dec.abiEncodedClearValues, dec.decryptionProof);
  }

  // ------------------------------------------------------------ join

  describe("join", function () {
    it("accepts an encrypted pick, starts the timer and grows the pot", async function () {
      await expect(join(signers[1], 2)).to.emit(game, "Joined");
      const round = await game.getRound(0);
      expect(round.players).to.eq(1);
      expect(round.pot).to.eq(ENTRY);
      expect(round.closeTime).to.be.gt(0);
      expect(await ethers.provider.getBalance(addr)).to.eq(ENTRY);
    });

    it("reverts on a wrong entry fee", async function () {
      await expect(join(signers[1], 0, ENTRY - 1n)).to.be.revertedWithCustomError(game, "WrongEntry");
      await expect(join(signers[1], 0, ENTRY + 1n)).to.be.revertedWithCustomError(game, "WrongEntry");
      await expect(join(signers[1], 0, 0n)).to.be.revertedWithCustomError(game, "WrongEntry");
    });

    it("reverts when the same wallet joins twice", async function () {
      await (await join(signers[1], 0)).wait();
      await expect(join(signers[1], 3)).to.be.revertedWithCustomError(game, "AlreadyJoined");
    });

    it("reverts after the timer", async function () {
      await (await join(signers[1], 0)).wait();
      await time.increase(ROUND_SECS);
      await expect(join(signers[2], 1)).to.be.revertedWithCustomError(game, "RoundClosed");
    });

    it("reverts once the round is resolving", async function () {
      await joinAll([0, 1, 2]);
      await time.increase(ROUND_SECS);
      await (await game.resolve()).wait();
      // currentRound is still the resolving round until finalizeRound
      await expect(join(signers[9], 1)).to.be.revertedWithCustomError(game, "RoundNotOpen");
    });

    it("does identical FHE work whatever door is picked", async function () {
      // Fingerprint = the ordered list of coprocessor operations (event topic0s) the join emits.
      const prints: string[] = [];
      const gas: bigint[] = [];
      for (let d = 0; d < 7; d++) {
        const rc = await (await join(signers[1 + d], d)).wait();
        prints.push(rc!.logs.map((l) => l.topics[0]).join(","));
        gas.push(rc!.gasUsed);
      }
      // The first join also pays for writing closeTime and the first tally handles; compare the rest.
      expect(prints[1].split(",").length).to.be.gt(10); // coprocessor ops are really in the receipt
      expect(new Set(prints.slice(1)).size, "FHE op sequence differs by door").to.eq(1);
      // Gas may differ only by calldata: random ciphertext handles/proofs have a varying number of zero bytes.
      const rest = gas.slice(1);
      const spread = rest.reduce((a, b) => (a > b ? a : b)) - rest.reduce((a, b) => (a < b ? a : b));
      expect(spread, `gas per door: ${rest.join(", ")}`).to.be.lte(200n);
    });
  });

  // ------------------------------------------------------------ privacy

  describe("privacy", function () {
    it("a player can decrypt their own pick, and nobody else can", async function () {
      const [, alice, bob] = signers;
      await (await join(alice, 3)).wait();
      const h = await game.pickOf(0, alice.address);

      expect(await fhevm.userDecryptEuint(FhevmType.euint8, h, addr, alice)).to.eq(3n);
      await expect(fhevm.userDecryptEuint(FhevmType.euint8, h, addr, bob)).to.be.rejected;
      await expect(fhevm.publicDecrypt([h])).to.be.rejected;
    });

    it("nobody can decrypt a tally, not even the deployer, before or after the round", async function () {
      const [deployer, alice] = signers;
      await joinAll([0, 0, 1, 2]);
      const t0 = await game.tallyHandle(0, 0);
      expect(t0).to.not.eq(ethers.ZeroHash);

      await expect(fhevm.userDecryptEuint(FhevmType.euint16, t0, addr, deployer)).to.be.rejected;
      await expect(fhevm.userDecryptEuint(FhevmType.euint16, t0, addr, alice)).to.be.rejected;
      await expect(fhevm.publicDecrypt([t0])).to.be.rejected;

      const { dec } = await resolveAndDecrypt();
      await (await game.finalizeRound(dec.abiEncodedClearValues, dec.decryptionProof)).wait();
      for (let d = 0; d < 5; d++) {
        await expect(fhevm.publicDecrypt([await game.tallyHandle(0, d)])).to.be.rejected;
      }
    });
  });

  // ------------------------------------------------------------ resolve: who wins

  describe("winning door", function () {
    it("a single-pick door beats a crowded door", async function () {
      const res = await playRound([0, 0, 0, 1, 1, 4]);
      expect(res).to.include({ winDoor: 4, winCount: 1 });
    });

    it("empty doors never win", async function () {
      // Doors 2, 3 and 4 are empty; door 1 is the least-picked door that was picked.
      const res = await playRound([0, 0, 0, 1, 1]);
      expect(res).to.include({ winDoor: 1, winCount: 2 });
    });

    it("everyone on one door: that door wins and each player gets their entry back", async function () {
      const res = await playRound([2, 2, 2, 2]);
      expect(res).to.include({ winDoor: 2, winCount: 4 });
      expect((await game.getRound(res.r)).share).to.eq(ENTRY);
      for (let i = 1; i <= 4; i++) {
        await expect(claimFor(signers[i], res.r)).to.changeEtherBalance(signers[i], ENTRY);
      }
      expect(await ethers.provider.getBalance(addr)).to.eq(0n);
    });

    it("a pick of 5 or more counts for no door and never wins", async function () {
      // If the invalid picks counted, door 7 (one pick) would be the minority.
      const res = await playRound([7, 0, 0, 1, 1, 1, 255]);
      expect(res).to.include({ winDoor: 0, winCount: 2 });
    });

    it("all picks out of range: settles with a count of 0 (no winner)", async function () {
      const res = await playRound([5, 6, 200]);
      expect(res.winCount).to.eq(0);
    });

    it("tied doors: the winner is always a tied door, and over many rounds both win", async function () {
      this.timeout(120_000);
      const seen = new Map<number, number>();
      for (let i = 0; i < 16; i++) {
        const res = await playRound([0, 3, 0, 3, 1, 1, 1]); // doors 0 and 3 tie on 2, door 1 has 3
        expect([0, 3]).to.include(res.winDoor);
        expect(res.winCount).to.eq(2);
        seen.set(res.winDoor, (seen.get(res.winDoor) ?? 0) + 1);
      }
      console.log(`      tie-break over 16 rounds: ${JSON.stringify(Object.fromEntries(seen))}`);
      expect(seen.size, "both tied doors should win at least once").to.eq(2);
    });

    it("a full round (50 players) can resolve before the timer, and a 51st join reverts", async function () {
      this.timeout(120_000);
      const doors = Array.from({ length: 50 }, (_, i) => (i < 49 ? i % 4 : 4)); // door 4 gets one pick
      await joinAll(doors);
      await expect(join(signers[51], 0)).to.be.revertedWithCustomError(game, "RoundFull");
      await (await game.resolve()).wait(); // no time.increase
      const [doorH, countH] = await game.resultHandles(0);
      const dec = await fhevm.publicDecrypt([doorH, countH]);
      await (await game.finalizeRound(dec.abiEncodedClearValues, dec.decryptionProof)).wait();
      const round = await game.getRound(0);
      expect(round.winDoor).to.eq(4);
      expect(round.winCount).to.eq(1);
    });
  });

  // ------------------------------------------------------------ resolve: lifecycle

  describe("resolve", function () {
    it("reverts while the timer runs and with no players", async function () {
      await expect(game.resolve()).to.be.revertedWithCustomError(game, "NoPlayers");
      await joinAll([0, 1, 2]);
      await expect(game.resolve()).to.be.revertedWithCustomError(game, "TimerRunning");
    });

    it("fewer than 3 players: the round cancels and the next one opens", async function () {
      await joinAll([0, 1]);
      await time.increase(ROUND_SECS);
      await expect(game.resolve()).to.emit(game, "RoundCancelled").withArgs(0, 2);
      expect((await game.getRound(0)).status).to.eq(Status.Cancelled);
      expect(await game.currentRound()).to.eq(1);
      await expect(join(signers[1], 0)).to.emit(game, "Joined"); // same wallet can play the new round
    });

    it("cannot be called twice", async function () {
      await joinAll([0, 1, 2]);
      await time.increase(ROUND_SECS);
      await (await game.resolve()).wait();
      await expect(game.resolve()).to.be.revertedWithCustomError(game, "RoundNotOpen");
    });
  });

  // ------------------------------------------------------------ finalizeRound

  describe("finalizeRound", function () {
    beforeEach(async function () {
      await joinAll([0, 0, 1, 2, 2]);
    });

    it("rejects a call before resolve", async function () {
      await expect(game.finalizeRound("0x", "0x")).to.be.revertedWithCustomError(game, "NotResolving");
    });

    it("accepts the real proof, stores the result and opens the next round", async function () {
      const { dec } = await resolveAndDecrypt();
      await expect(game.finalizeRound(dec.abiEncodedClearValues, dec.decryptionProof))
        .to.emit(game, "RoundSettled")
        .withArgs(0, 1, 1);
      expect(await game.currentRound()).to.eq(1);
      expect((await game.getRound(1)).status).to.eq(Status.Open);
    });

    it("rejects forged cleartexts", async function () {
      const { dec } = await resolveAndDecrypt();
      const forged = ethers.AbiCoder.defaultAbiCoder().encode(["uint8", "uint16"], [3, 1]);
      await expect(game.finalizeRound(forged, dec.decryptionProof)).to.be.reverted;
    });

    it("rejects a tampered proof", async function () {
      const { dec } = await resolveAndDecrypt();
      const p = ethers.getBytes(dec.decryptionProof);
      p[p.length - 10] ^= 0xff;
      await expect(game.finalizeRound(dec.abiEncodedClearValues, ethers.hexlify(p))).to.be.reverted;
      await expect(game.finalizeRound(dec.abiEncodedClearValues, "0x")).to.be.reverted;
    });

    it("rejects a proof made for the wrong handle order", async function () {
      const { doorH, countH } = await resolveAndDecrypt();
      const swapped = await fhevm.publicDecrypt([countH, doorH]);
      await expect(game.finalizeRound(swapped.abiEncodedClearValues, swapped.decryptionProof)).to.be.reverted;
    });

    it("rejects a second call with the same valid proof (replay)", async function () {
      const { dec } = await resolveAndDecrypt();
      await (await game.finalizeRound(dec.abiEncodedClearValues, dec.decryptionProof)).wait();
      await expect(game.finalizeRound(dec.abiEncodedClearValues, dec.decryptionProof)).to.be.revertedWithCustomError(
        game,
        "NotResolving",
      );
    });
  });

  // ------------------------------------------------------------ HCU

  describe("HCU", function () {
    it("join, resolve and requestClaim stay well inside the per-transaction limits", async function () {
      const LIMIT = 20_000_000,
        DEPTH = 5_000_000;
      const j = await (await join(signers[1], 4)).wait();
      await joinAll([0, 0, 1], 2);
      const jHcu = fhevm.computeTransactionHCU(j!);
      await time.increase(ROUND_SECS);
      const res = await (await game.resolve()).wait();
      const rHcu = fhevm.computeTransactionHCU(res!);
      const [doorH, countH] = await game.resultHandles(0);
      const dec = await fhevm.publicDecrypt([doorH, countH]);
      await (await game.finalizeRound(dec.abiEncodedClearValues, dec.decryptionProof)).wait();
      const c = await (await game.connect(signers[1]).requestClaim(0)).wait();
      const cHcu = fhevm.computeTransactionHCU(c!);
      for (const [name, h] of [
        ["join", jHcu],
        ["resolve", rHcu],
        ["requestClaim", cHcu],
      ] as const) {
        console.log(`      ${name}: ${h.globalHCU.toLocaleString()} HCU, depth ${h.maxHCUDepth.toLocaleString()}`);
        expect(h.globalHCU).to.be.lt(LIMIT);
        expect(h.maxHCUDepth).to.be.lt(DEPTH);
      }
    });
  });

  // ------------------------------------------------------------ claim

  describe("claim", function () {
    // signers 1..5 pick [0, 0, 1, 1, 4]: door 4 wins with one pick, signer 5 is the winner.
    let r: bigint;
    beforeEach(async function () {
      ({ r } = await playRound([0, 0, 1, 1, 4]));
    });

    it("the winner takes the whole pot", async function () {
      const winner = signers[5];
      expect((await game.getRound(r)).share).to.eq(ENTRY * 5n);
      await expect(claimFor(winner, r)).to.changeEtherBalance(winner, ENTRY * 5n);
      expect(await game.claimed(r, winner.address)).to.eq(true);
      expect(await ethers.provider.getBalance(addr)).to.eq(0n);
    });

    it("a loser who requests a claim learns false and cannot claim", async function () {
      const loser = signers[1];
      const { dec } = await requestAndDecrypt(loser, r);
      expect(dec.clearValues[(await game.isWinnerHandle(r, loser.address)) as `0x${string}`]).to.eq(false);
      await expect(
        game.connect(loser).claim(r, dec.abiEncodedClearValues, dec.decryptionProof),
      ).to.be.revertedWithCustomError(game, "NotWinner");
    });

    it("isWinner is not decryptable until the player asks", async function () {
      expect(await game.isWinnerHandle(r, signers[5].address)).to.eq(ethers.ZeroHash);
    });

    it("rejects a second claim (replay of a valid proof)", async function () {
      const winner = signers[5];
      const { dec } = await requestAndDecrypt(winner, r);
      await (await game.connect(winner).claim(r, dec.abiEncodedClearValues, dec.decryptionProof)).wait();
      await expect(
        game.connect(winner).claim(r, dec.abiEncodedClearValues, dec.decryptionProof),
      ).to.be.revertedWithCustomError(game, "AlreadyClaimed");
    });

    it("rejects forged cleartexts and a tampered proof", async function () {
      const loser = signers[1];
      const { dec } = await requestAndDecrypt(loser, r);
      const forgedTrue = ethers.AbiCoder.defaultAbiCoder().encode(["bool"], [true]);
      await expect(game.connect(loser).claim(r, forgedTrue, dec.decryptionProof)).to.be.reverted;
      const p = ethers.getBytes(dec.decryptionProof);
      p[p.length - 10] ^= 0xff;
      await expect(game.connect(loser).claim(r, dec.abiEncodedClearValues, ethers.hexlify(p))).to.be.reverted;
    });

    it("rejects someone else's proof (wrong handle)", async function () {
      const [winner, loser] = [signers[5], signers[1]];
      const { dec: winnerDec } = await requestAndDecrypt(winner, r);
      await (await game.connect(loser).requestClaim(r)).wait();
      await expect(game.connect(loser).claim(r, winnerDec.abiEncodedClearValues, winnerDec.decryptionProof)).to.be
        .reverted;
    });

    it("guards the claim steps", async function () {
      await expect(game.connect(signers[5]).claim(r, "0x", "0x")).to.be.revertedWithCustomError(game, "NotRequested");
      await expect(game.connect(signers[9]).requestClaim(r)).to.be.revertedWithCustomError(game, "NotPlayer");
      await expect(game.connect(signers[1]).requestClaim(r + 1n)).to.be.revertedWithCustomError(game, "NotSettled");
      await (await game.connect(signers[5]).requestClaim(r)).wait();
      await expect(game.connect(signers[5]).requestClaim(r)).to.be.revertedWithCustomError(game, "AlreadyRequested");
      await expect(game.connect(signers[1]).refund(r)).to.be.revertedWithCustomError(game, "NotCancelled");
    });

    it("an unclaimed share stays claimable after later rounds", async function () {
      await playRound([1, 1, 2]); // round r+1 plays out in the meantime
      await expect(claimFor(signers[5], r)).to.changeEtherBalance(signers[5], ENTRY * 5n);
    });
  });

  describe("pot accounting", function () {
    it("dust rolls into the next round's pot", async function () {
      // 7 players, door 0 wins with 3 picks: 7_000_000_000_000_000 / 3 leaves 1 wei.
      const { r } = await playRound([0, 0, 0, 1, 1, 1, 1]);
      const round = await game.getRound(r);
      expect(round.share).to.eq((ENTRY * 7n) / 3n);
      expect((await game.getRound(r + 1n)).pot).to.eq(1n);

      for (let i = 1; i <= 3; i++) await (await claimFor(signers[i], r)).wait();
      expect(await ethers.provider.getBalance(addr)).to.eq(1n); // only the carried dust is left

      // Next round: pot = dust + entries, and the winner's share includes the dust.
      const next = await playRound([2, 3, 3]);
      expect((await game.getRound(next.r)).pot).to.eq(ENTRY * 3n + 1n);
      await expect(claimFor(signers[1], next.r)).to.changeEtherBalance(signers[1], ENTRY * 3n + 1n);
      expect(await ethers.provider.getBalance(addr)).to.eq(0n);
    });

    it("a round where no valid door was picked rolls its whole pot over", async function () {
      const { r } = await playRound([5, 6, 7]);
      await expect(game.connect(signers[1]).requestClaim(r)).to.be.revertedWithCustomError(game, "NoWinners");
      expect((await game.getRound(r + 1n)).pot).to.eq(ENTRY * 3n);
    });
  });

  // ------------------------------------------------------------ refund

  describe("refund", function () {
    it("fewer than 3 players: the round cancels and each player gets their entry back once", async function () {
      await joinAll([0, 1]);
      await time.increase(ROUND_SECS);
      await (await game.resolve()).wait();
      for (const p of [signers[1], signers[2]]) {
        await expect(game.connect(p).refund(0)).to.changeEtherBalance(p, ENTRY);
        await expect(game.connect(p).refund(0)).to.be.revertedWithCustomError(game, "AlreadyRefunded");
      }
      await expect(game.connect(signers[3]).refund(0)).to.be.revertedWithCustomError(game, "NotPlayer");
      expect(await ethers.provider.getBalance(addr)).to.eq(0n);
    });

    it("a cancelled round passes its carried-in pot on, not to the refunders", async function () {
      await playRound([5, 6, 7]); // round 0: no winner, 3 entries carry into round 1
      await joinAll([0]);
      await time.increase(ROUND_SECS);
      await (await game.resolve()).wait(); // round 1 cancels with 1 player
      expect((await game.getRound(2)).pot).to.eq(ENTRY * 3n);
      await expect(game.connect(signers[1]).refund(1)).to.changeEtherBalance(signers[1], ENTRY);
    });

    it("refund before a round is cancelled reverts", async function () {
      await joinAll([0]);
      await expect(game.connect(signers[1]).refund(0)).to.be.revertedWithCustomError(game, "NotCancelled");
    });
  });

  // ------------------------------------------------------------ reentrancy

  describe("reentrancy", function () {
    async function deployAttacker() {
      const f = (await ethers.getContractFactory("ClaimAttacker")) as ClaimAttacker__factory;
      const a = (await f.deploy(addr)) as ClaimAttacker;
      return { a, aAddr: await a.getAddress() };
    }
    const reentrancySel = () => game.interface.getError("Reentrancy")!.selector;

    it("a winner contract cannot re-enter claim or refund when paid", async function () {
      const { a, aAddr } = await deployAttacker();
      await joinAll([0, 0, 1, 1]);
      const enc = await fhevm.createEncryptedInput(addr, aAddr).add8(4).encrypt();
      await (await a.join(enc.handles[0], enc.inputProof, { value: ENTRY })).wait();
      const { r, dec: res } = await resolveAndDecrypt();
      await (await game.finalizeRound(res.abiEncodedClearValues, res.decryptionProof)).wait();
      expect((await game.getRound(r)).winDoor).to.eq(4);

      await (await a.requestClaim(r)).wait();
      const dec = await fhevm.publicDecrypt([await game.isWinnerHandle(r, aAddr)]);
      await expect(a.claim(r, dec.abiEncodedClearValues, dec.decryptionProof)).to.changeEtherBalance(aAddr, ENTRY * 5n);

      expect(await a.payments()).to.eq(1n);
      expect((await a.reentryError()).slice(0, 10)).to.eq(reentrancySel());
      expect(await ethers.provider.getBalance(addr)).to.eq(0n);
    });

    it("a refunding contract cannot re-enter refund", async function () {
      const { a, aAddr } = await deployAttacker();
      await joinAll([0]);
      const enc = await fhevm.createEncryptedInput(addr, aAddr).add8(1).encrypt();
      await (await a.join(enc.handles[0], enc.inputProof, { value: ENTRY })).wait();
      await time.increase(ROUND_SECS);
      await (await game.resolve()).wait();

      await expect(a.refund(0)).to.changeEtherBalance(aAddr, ENTRY);
      expect(await a.payments()).to.eq(1n);
      expect((await a.reentryError()).slice(0, 10)).to.eq(reentrancySel());
      expect(await ethers.provider.getBalance(addr)).to.eq(ENTRY); // signer 1's entry is still owed
    });
  });
});
