# Odd Door: implementation plan for Zama Season 5

Dec 12, 2026 · @Onanike Samuel Chisom

## 1. At a glance

Odd Door fits the Season 5 window with room to spare: about 2 days of build with the 3D look, against roughly 2.5 for Quiet Land in plain 2D.

**Pitch:** pick the door nobody else picks. The crowd's least-picked door wins the pot, and nobody can see what anyone picked.

- **Round:** Zama Developer Program Season 5, Confidential Gaming (Special Bounty).
- **Deadline:** 14 December 2026, 23:59 AOE. In Lagos that is **Tuesday 15 December at 12:59**. Plan to submit on Monday night.
- **Prizes:** 5,000 cUSDT across up to three winners (2,500 / 1,500 / 1,000).
- **Clash to note:** your Celo Builder Showcase demo is the same Tuesday at 15:00.

Why it fits the judging:

- **Confidentiality design:** with public picks, everyone copies the smallest group and the game dies. That is exactly the judges' question, "would the game break if the state were public?"
- **Fairness:** ties are broken by Zama's on-chain encrypted randomness, and the result is checked on-chain with the decryption proof.
- **Gameplay:** one rule, one tap, short rounds, and it gets better with more players.

## 2. Game rules (MVP)

- **Doors:** 5, numbered 1 to 5 in the app (0 to 4 in the contract).
- **Joining:** you pay a fixed entry (0.001 Sepolia ETH) and submit your encrypted door in the same transaction. One entry per wallet per round.
- **Round length:** 2 minutes for the demo (set at deploy), or until 50 players, whichever comes first. After the timer, anyone can trigger the result.
- **Winner:** the door with the fewest picks wins, counting only doors that someone picked. Everyone on that door splits the pot equally.
- **Payout:** winners claim their share. Losers do nothing, and their pick is never revealed.

Edge cases:

| Case | Rule | Why |
| --- | --- | --- |
| Empty doors | Ignored. A door with 0 picks can't win. | Otherwise an empty door would "win" with nobody to pay. |
| Tie for fewest | One tied door wins at random, using on-chain encrypted randomness. | Keeps "reveal one door" true, and shows the fairness criterion. |
| Everyone on one door | That door wins and everyone gets their entry back. | It's the only picked door. |
| Fewer than 3 players | Round cancels at the timer and everyone withdraws their entry. | With 2 players, both always tie or both win, so nothing is at stake. |
| Invalid door (5 or more) | Counts for no door and can never win. | Someone bypassing the app only hurts themselves. |
| Pot doesn't divide evenly | Leftover wei rolls into the next round. | Keeps the maths in whole numbers. |
| Winner never claims | Share stays claimable; no deadline in the MVP. | Nothing to enforce for a demo. |

**Minimum players:** 3 to start, 5 or more for a good game. For the demo, keep 5 funded wallets ready.

## 3. What stays hidden and what is revealed

Only the result goes public. Every individual pick, and every door's tally, stays encrypted for good.

| Data | During the round | After the round |
| --- | --- | --- |
| Your pick | Only you can decrypt it | Still only you. Winners reveal theirs when they claim. |
| Door tallies (5 counters) | Nobody, not even the contract owner | Never revealed |
| Tie-break random values | Nobody | Never revealed |
| Winning door | Doesn't exist yet | Public, with an on-chain proof |
| How many picked the winning door | Doesn't exist yet | Public, needed to split the pot |
| Who won | Unknown | Each winner shows up when they claim, since the payout is visible |
| Number of players, pot size, entry times | Public | Public |

**Deliberate leaks, to state in the README:** player count and pot are public, and winners become visible when paid in ETH. A late joiner learns nothing from the count, because the tallies are encrypted.

**Known limit:** one person with several wallets can spread entries across doors. Each entry costs the fee, so it's a cost, not a free edge. Say so in the docs.

## 4. Contract design: `OddDoor.sol`

One contract runs one round at a time, so the whole game is encrypted counting plus one comparison pass.

### 4.1 Stack

- **Contracts:** Solidity with Zama's FHE library (`@fhevm/solidity`), started from the official `fhevm-hardhat-template`. Inherit `ZamaEthereumConfig`.
- **Network:** Sepolia, as Season 5 requires.
- **Repo:** Bitbucket under bitbucket.org/crackedstudios, same as the Quiet Land plan.

### 4.2 State

**Public:** round id, status (Open, Resolving, Settled, Cancelled), close time, player list, pot, clear winning door and winner count once settled, claimed flags.

**Encrypted:**

| Field | Type | Who may decrypt |
| --- | --- | --- |
| `count[round][5]` | `euint16` | Nobody, ever |
| `pick[round][player]` | `euint8` | That player only |
| `winDoor[round]` | `euint8` | Everyone, after resolve |
| `winCount[round]` | `euint16` | Everyone, after resolve |
| `isWinner[round][player]` | `ebool` | Everyone, only if that player asks to claim |

### 4.3 Functions

1. `join(externalEuint8 encPick, bytes inputProof)` payable: checks the entry fee, open status, timer and one entry per wallet, then adds the pick to the tallies.
2. `resolve()`: after the timer. With fewer than 3 players it cancels; otherwise it finds the winning door and marks the result publicly decryptable.
3. `finalizeRound(bytes cleartexts, bytes proof)`: checks the proof with `FHE.checkSignatures`, stores the clear door and count, and opens the next round.
4. `requestClaim()`: a winner's first step. Computes `isWinner` against the now-public door and marks it publicly decryptable.
5. `claim(bytes cleartexts, bytes proof)`: checks the proof, pays `pot / winCount`, sets `claimed`.
6. `refund()`: for cancelled rounds, returns the entry.

### 4.4 Join: tally an encrypted pick

The contract can't read the pick, so it adds 1 to the matching door and 0 to the other four. Every join does identical work whatever door was chosen.

```solidity
euint8 p = FHE.fromExternal(encPick, inputProof);
for (uint8 d = 0; d < 5; d++) {
    ebool hit = FHE.eq(p, d);
    count[r][d] = FHE.add(count[r][d], FHE.select(hit, ONE16, ZERO16));
    FHE.allowThis(count[r][d]);
}
pick[r][msg.sender] = p;
FHE.allowThis(p);
FHE.allow(p, msg.sender);
```

`ONE16` and `ZERO16` are encrypted constants made once with `FHE.asEuint16`. A pick of 5 or more matches no door, which is the invalid-door rule.

### 4.5 Resolve: find the least-picked door

Each door gets a sort key: its count times 8, plus a random 0 to 7 for the tie-break. Empty doors get the maximum key so they can't win. Then a single pass keeps the smallest key.

```solidity
euint16 best = MAX16; euint8 bestDoor = FHE.asEuint8(0);
for (uint8 d = 0; d < 5; d++) {
    euint16 noise = FHE.asEuint16(FHE.randEuint8(8));
    euint16 key = FHE.add(FHE.shl(count[r][d], 3), noise);
    key = FHE.select(FHE.eq(count[r][d], 0), MAX16, key);
    ebool lower = FHE.lt(key, best);
    best = FHE.select(lower, key, best);
    bestDoor = FHE.select(lower, FHE.asEuint8(d), bestDoor);
}
winDoor[r] = bestDoor;
winCount[r] = FHE.shr(best, 3);
FHE.allowThis(winDoor[r]); FHE.allowThis(winCount[r]);
FHE.makePubliclyDecryptable(winDoor[r]);
FHE.makePubliclyDecryptable(winCount[r]);
emit RoundResolving(r, winDoor[r], winCount[r]);
```

If two tied doors also draw the same random value, the lower-numbered door wins. That's a 1-in-8 chance per tied pair; say so in the README. The bound for `randEuint8` must be a power of two, which is why it's 8.

### 4.6 Decrypting only the result

Zama's current flow has no on-chain callback. It's three steps:

1. `resolve` marks `winDoor` and `winCount` publicly decryptable and emits their handles.
2. The app or a small keeper script calls the SDK's `publicDecrypt` on `[winDoor, winCount]`, in that order, and gets the clear values plus a proof.
3. Anyone sends `finalizeRound` with them. The contract rebuilds the handle list in the same order and calls `FHE.checkSignatures(handles, cleartexts, proof)`. The check doesn't stop replays, so a `settled` flag is required.

Claims use the same three steps on one handle, `isWinner`, computed as `FHE.eq(pick[r][msg.sender], winDoorClear)`. The app decrypts your own pick privately first, so only winners ever ask to claim and losers stay hidden.

### 4.7 HCU budget

Zama allows 20,000,000 HCU per transaction (5,000,000 along the longest chain). My estimate, using the same per-operation costs as the Quiet Land plan:

- **Join:** about 15 encrypted operations, well under 1 million HCU.
- **Resolve:** about 35 operations, roughly 2 million HCU.
- **Claim request:** 1 comparison.

That's about a tenth of a Quiet Land turn. Measure a real join and resolve on Sepolia on day 1 anyway.

## 5. Entry fee and pot on Sepolia

The pot is plain Sepolia ETH held by the contract, paid out by pull, not push.

- **Entry:** a constant `ENTRY = 0.001 ether`, checked with `msg.value == ENTRY` in `join`. Pot for the round is `ENTRY * players` plus any carried dust.
- **Payout:** `share = pot / winCount`, paid in `claim` with a checks-effects-interactions order (set `claimed` first, then `call` the value) and a reentrancy guard.
- **Dust:** `pot - share * winCount` moves into the next round's pot when it opens.
- **Cancelled round:** each player calls `refund()` for their entry.
- **No house fee:** none in the MVP. Mention it as a later option in the docs.
- **Funding for the demo:** 5 test wallets with a little Sepolia ETH each, from a faucet. Each needs the entry plus gas for join and claim.

**Stretch:** pay entries and winnings in a confidential token (ERC-7984, the standard cUSDT is built on). Then even winners and amounts stay hidden, which closes the biggest deliberate leak in section 3.

## 6. Frontend flow

One screen does most of the work: five doors, a countdown and a pot.

- **Stack:** Next.js with wagmi and viem, React Three Fiber for the 3D scene, plus Zama's SDK (`@zama-fhe/sdk` and `@zama-fhe/react-sdk`) for encrypting the pick and for decryption. Host on Vercel.
- **Round screen:** five large doors, the countdown, players joined and the pot. No tallies are shown, because none exist in the clear.
- **Pick:** tap a door, then Confirm. The app encrypts the door with the SDK, sends `join` with the entry, and shows "Your door is sealed". Your chosen door stays highlighted only on your screen.
- **Timer ends:** a "Reveal the odd door" button runs `resolve`, waits for public decryption, then sends `finalizeRound`. A small keeper script can do the same so the demo never waits on a click.
- **Result:** the winning door swings open with how many picked it. Every other door stays shut, which is the point.
- **Did I win:** a "Check my door" button decrypts your own pick privately (one EIP-712 signature the first time; trigger it from a tap, never on page load) and compares it with the winning door on your device.
- **Claim:** winners see "Claim your share", which runs `requestClaim`, the public decryption and `claim` in sequence, with one progress state.
- **Wallets:** MetaMask or any injected wallet on Sepolia. For the demo, keep 5 browser profiles with funded test wallets.

### 6.1 The 3D look

The round screen is one small 3D scene: five doors in an arc on a floating stone platform, built from simple shapes so it stays light on phones.

- **Library:** React Three Fiber (three.js for React) with `@react-three/drei` for helpers. No game engine, no imported models.
- **Style:** low-poly and flat-shaded. Each door is a box frame plus a hinged panel, in five distinct colours, with soft ambient light and one warm key light. A simple, clean look, not realism.
- **Selecting:** tap a door and it glows and tilts slightly toward you. After Confirm, a lock icon seals it.
- **Players:** the joined count appears as small anonymous orbs drifting on the platform, one per player. They show the crowd without hinting at doors.
- **Reveal:** the winning door swings open on its hinge with light spilling out, and the count floats above it. The other four stay shut.
- **Camera:** fixed, with a gentle parallax when you drag or tilt the phone. No free camera to get lost in.

How it stays scalable:

- **One component, door count as a prop:** `<DoorScene doors={5} />` lays the doors out on an arc, so 7 or 9 doors later needs no rework.
- **Light on devices:** primitive shapes only, shared materials, device pixel ratio capped at 2, and drei's `AdaptiveDpr` to lower resolution on slow phones. Aim for a page under 1 MB of 3D code and no texture files.
- **Orbs:** drawn as one instanced mesh, so 50 players cost about the same as 5.
- **Fallback:** if WebGL isn't available, show the same five doors as flat 2D cards. The game logic doesn't depend on the scene.

## 7. Build schedule (Sat 12 to Tue 15 December)

The contract is done by Sunday midday, which leaves Monday for the UI polish, video and submission.

**Saturday 12 (this evening): contract core**

1. Clone `fhevm-hardhat-template`, push to a new Bitbucket repo, run its example tests.
2. Write `OddDoor.sol`: `join`, `resolve`, `finalizeRound`.
3. Mock-mode tests for joining and for the winning door (list below).

**Sunday 13: finish contract, deploy, start the app**

4. `requestClaim`, `claim`, `refund`, the reentrancy guard and dust rollover, plus tests.
5. Deploy to Sepolia. Measure one real join and one resolve.
6. Next.js app: wallet connect, round screen, sealed pick, reveal. Build the 3D door scene with placeholder data in parallel with the contract work.

**Monday 14: claim flow, polish, submit**

7. "Check my door" and the claim flow in the app; the door-opening animation and the 2D fallback; the keeper script.
8. Play a full 5-wallet round on Sepolia, including a tie and a cancelled round.
9. README: rules, what is hidden and why, the deliberate leaks, architecture, how to run, contract address, measured HCU.
10. Record the 3-minute video yourself (Season 5 rejects AI-generated video or voice).
11. Post on X introducing Odd Door.
12. Submit the form on Monday night.

**Tuesday 15 morning:** buffer only. The deadline is 12:59 Lagos, and the Celo showcase is at 15:00.

**Tests (Hardhat mock mode):**

- A single-pick door beats a crowded door.
- Empty doors never win.
- Tied doors: the winner is one of the tied doors, and over many runs both win.
- Everyone on one door: that door wins and each player gets their entry back.
- Fewer than 3 players: round cancels and refunds work.
- A pick of 5 or more never wins.
- A player can decrypt their own pick and nobody else's; nobody can decrypt a tally.
- `finalizeRound` and `claim` reject a wrong proof, a wrong handle order and a second call.
- Wrong entry fee, joining twice and joining after the timer all revert.

**Cut list if you fall behind:** drop the keeper script, drop the phone-tilt parallax and orb drift, drop refunds (block `resolve` until 3 players), and drop the random tie-break (lowest tied door wins). Keep encrypted picks, the hidden tallies and the single-door reveal.

## 8. Demo plan (3-minute video)

1. **0:00 to 0:20:** you on camera. "Pick the door nobody else picks. On a public chain this game can't exist, because everyone would copy the smallest group."
2. **0:20 to 1:10:** five browser windows join one round. Each picks a door; each screen says "sealed". Show the block explorer: the join transactions carry only encrypted handles.
3. **1:10 to 1:50:** the timer ends. Reveal: one door swings open, "Door 4, picked by 1". The other four stay shut. Point out that even you, the developer, can't see the other tallies.
4. **1:50 to 2:30:** the winner taps "Check my door", then claims. Show the payout on the explorer, and the proof check in `finalizeRound`.
5. **2:30 to 3:00:** what's encrypted and why, the on-chain random tie-break, and what's next (confidential-token pots, continuous rounds).

Rehearse on Sepolia, not mock mode: public decryption can take a little while, so cut the waiting in the edit if needed.

## 9. Odd Door vs Quiet Land

Odd Door is about half the work and much lower risk. Quiet Land has deeper gameplay if you have the time.

|  | Odd Door | Quiet Land |
| --- | --- | --- |
| Core FHE work | Count 5 doors, one minimum pass | 15-plot buy loop, rent routing, balances every turn |
| Estimated HCU per transaction | Under 1M (join), about 2M (resolve) | About 9 to 10M per turn |
| Transactions per player | 1 to join, 2 more only if you win | 8 turns plus ledger reads |
| Contract functions | 6 | 6, with turn order and idle-player skip |
| App screens | 1 main screen | Lobby, board, results |
| On-chain randomness | Tie-break | Event draw every move |
| Players needed for a demo | 5 wallets, one 2-minute round | 3 wallets, a full 8-round game |
| Estimated build time | About 2 days, 3D scene included | About 2.5 days |
| Main risk | Gameplay is simple; judges may want more depth | Time and HCU per turn |
| Fit with "would it break if public?" | Very clear: copy the smallest group | Very clear: walk around owned land |

**My suggestion:** build Odd Door for Season 5, since it leaves Monday free for the video and polish, which judges also score. Keep Quiet Land for after the deadline or a later round.

## 10. Submission checklist and risks

- [ ] `OddDoor.sol` deployed and verified on Sepolia, address in the README
- [ ] App live, and a full round playable end to end on Sepolia
- [ ] README: rules, what is hidden and why, deliberate leaks, architecture, how to run
- [ ] Tests passing, with how to run them
- [ ] 3-minute video pitch, recorded by you in person
- [ ] X post introducing Odd Door
- [ ] Form sent before 14 Dec 23:59 AOE (Tue 15 Dec 12:59 Lagos)

Risks and open questions:

- **Gameplay depth:** judges score fun. A live round with 5 people is the best answer; continuous back-to-back rounds help too.
- **Decryption waits on Sepolia:** reveal and claim each need a public decryption. Show clear waiting states and rehearse on the real network.
- **HCU and gas:** my numbers are estimates. Measure on Sunday.
- **Exact SDK and helper names:** check `publicDecrypt` and the encrypt helpers against the template version you clone.
- **Repo host:** the Season 5 page doesn't say a GitHub link is needed, but confirm the form accepts Bitbucket.

Sources, read on 12 December 2026: [Season 5: Confidential Gaming](https://www.zama.org/post/zama-developer-program-mainnet-season-5-confidential-gaming), [Zama developer hub](https://www.zama.org/programs/developer-program), [FHE operations](https://docs.zama.org/protocol/solidity-guides/smart-contract/operations), [public decryption](https://docs.zama.org/protocol/solidity-guides/smart-contract/oracle).
