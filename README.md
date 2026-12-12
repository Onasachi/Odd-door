# Odd Door

[![CI](https://github.com/Onasachi/Odd-door/actions/workflows/ci.yml/badge.svg)](https://github.com/Onasachi/Odd-door/actions/workflows/ci.yml)

**Pick the door nobody else picks.** A confidential minority game on Sepolia, built with Zama FHE for the Zama Developer Program Season 5 (Confidential Gaming).

Every player pays a fixed entry and secretly picks one of five doors. The least-picked door that has at least one pick wins, and everyone on it splits the pot. Picks and the five door tallies stay encrypted for good; only the winning door and how many picked it are ever revealed.

**Why it needs FHE:** with public picks, everyone would copy whoever is on the smallest door and the game dies. Odd Door only works if nobody, not even the contract owner, can see the tallies while the round is open.

- Contract (Sepolia): [`0x4bb38063677DD1cd72f5f372e0E5c00Ab52E2241`](https://sepolia.etherscan.io/address/0x4bb38063677DD1cd72f5f372e0E5c00Ab52E2241), verified on [Sourcify](https://repo.sourcify.dev/11155111/0x4bb38063677DD1cd72f5f372e0E5c00Ab52E2241) and [Routescan](https://routescan.io/address/0x4bb38063677DD1cd72f5f372e0E5c00Ab52E2241?chainid=11155111)
- Round length: 5 minutes from the first join, or until 50 players
- [House players](#house-players) top up a round that is about to close with fewer than 3 players
- First deployment, the same code with 2-minute rounds, where the earlier test rounds under [Status](#status) were played: [`0x7FbA520d…0411`](https://sepolia.etherscan.io/address/0x7FbA520d7C7935300B750a64eaBBc77Af1500411)

## Rules

| | |
| --- | --- |
| Doors | 5, numbered 1 to 5 (0 to 4 in the contract) |
| Entry | 0.001 Sepolia ETH, paid with the encrypted pick in one transaction; one entry per wallet per round |
| Winner | The door with the fewest picks, counting only doors someone picked. Everyone on it shares the pot equally |
| Tie for fewest | One tied door wins at random, using Zama's on-chain encrypted randomness |
| Everyone on one door | That door wins and everyone gets their entry back |
| Fewer than 3 players | A minute before the close, [house players](#house-players) join to make 3. A round that still closes short cancels, and everyone can call `refund` |
| Pick of 5 or more | Counts for no door and can never win (bypassing the app only hurts you) |
| Uneven split | Leftover wei rolls into the next round's pot |
| Nobody picked a valid door | The whole pot rolls into the next round |
| Unclaimed winnings | Stay claimable; no deadline |

## House players

A round needs 3 players, and strangers rarely arrive within the same 5 minutes. So when a round is a minute from closing with 1 or 2 players, the keeper joins one or two house wallets to make 3. It never starts a round and never adds more players than the minimum needs.

- Each house player picks a door with `crypto.randomInt`, independently of the other, and seals it with the same encryption as everyone else. It cannot see anyone's pick, and nobody can see its pick.
- The keeper claims a house player's share only when its door won, so a losing house pick is never revealed. If a round with a house player in it is cancelled, the keeper takes the refund.
- House wallets: [`0x8f2f10ff37F58072E7AF3540F50745a3A524a8B7`](https://sepolia.etherscan.io/address/0x8f2f10ff37F58072E7AF3540F50745a3A524a8B7) and [`0x44ba207CB92c63052e9Bb6a9b2Ee16e072AA4E5E`](https://sepolia.etherscan.io/address/0x44ba207CB92c63052e9Bb6a9b2Ee16e072AA4E5E). Each entry costs them 0.001 Sepolia ETH; a win pays back like anyone's.

## What stays hidden

| Data | During the round | After the round |
| --- | --- | --- |
| Your pick | Only you can decrypt it | Still only you. A winner reveals only "I won" when claiming |
| Door tallies | Nobody, not even the owner | Never revealed |
| Tie-break random values | Nobody | Never revealed |
| Winning door and its pick count | Don't exist yet | Public, checked on-chain with the KMS decryption proof |
| Player count, pot, entry times | Public | Public |

**Deliberate leaks:** the player count and pot are public, and winners become visible when they're paid in ETH. A late joiner learns nothing useful from the count, because the tallies are encrypted.

**Known limits:**
- One person with several wallets can spread entries across doors and gain an edge, as any group that coordinates can in a minority game. Each entry costs the fee. House players don't coordinate: each picks independently at random.
- Whoever runs the house knows the house players' picks. In a round the house topped up, that plus the revealed door and count can give away another player's pick, but only after the round has closed, when it can no longer change anything.
- Tie-break: each door's sort key is `count × 8 + random(0..7)`. If two tied doors also draw the same random value, the lower-numbered door wins: a 1-in-8 chance per tied pair.
- A loser who calls `requestClaim` makes their own "not a winner" bit public. The app never offers it to losers: it checks your pick privately first.
- No house fee in the MVP.

## How it works

```
join(encPick)      for each door d: count[d] += (pick == d)        identical FHE work for every pick
resolve()          key[d] = count[d]·8 + rand(8), empty doors = max
                   one pass keeps the smallest key -> winDoor, winCount
                   makePubliclyDecryptable(winDoor, winCount)
  off-chain        publicDecrypt([winDoor, winCount]) -> cleartexts + KMS proof
finalizeRound()    FHE.checkSignatures(handles, cleartexts, proof), store result, open next round
requestClaim(r)    isWinner = (myPick == winDoor), makePubliclyDecryptable(isWinner)
  off-chain        publicDecrypt([isWinner])
claim(r)           checkSignatures, pay pot / winCount (pull payment, CEI, reentrancy guard)
refund(r)          cancelled rounds only
```

`FHE.checkSignatures` does not stop replays, so `finalizeRound` is guarded by the round status and `claim` by a `claimed` flag.

### Measured HCU

Computed from transaction receipts with the FHEVM plugin's `computeTransactionHCU`.

| Transaction | HCU | Longest chain | Where |
| --- | --- | --- | --- |
| `join` | 740,320 | 148,032 | Sepolia, [tx](https://sepolia.etherscan.io/tx/0x648aa2493abd50c096c11fd12972d57e8e58e2e022bccadc99967a2fb652bc85) (first join of a round; later joins 740,160) |
| `resolve` | 2,402,416 | 985,000 | Sepolia, [tx](https://sepolia.etherscan.io/tx/0x97c12777256f94f789139c35eee0536c630aade78186ab25f731cea8571e9753) |
| `requestClaim` | 55,000 | 55,000 | Sepolia, round 2 claim |

The limits are 20,000,000 HCU per transaction and 5,000,000 along the longest chain, so even `resolve` uses about 12% of the budget.

**Timings on Sepolia (12 December 2026):** setting up the FHE client took about 43 s once, encrypting one pick about 10 s, and each public decryption (result or claim) about 22 s. The round timer starts at the first join, so encrypt before joining: `odd:round` encrypts every pick first and then sends the joins together.

## Status

| Check | Where | Result |
| --- | --- | --- |
| 43 contract tests (rules, privacy, proofs, replays, payouts, dust, reentrancy, HCU) | Hardhat mock, CI | Passing |
| Encrypted `join` through Zama's relayer | Sepolia, first deployment | [Done](https://sepolia.etherscan.io/tx/0x648aa2493abd50c096c11fd12972d57e8e58e2e022bccadc99967a2fb652bc85) |
| Cancelled round (1 player) and `refund` | Sepolia, first deployment | [resolve](https://sepolia.etherscan.io/tx/0x771065c34727406478305aa5faf332196c6a83cd62f80f2cd39ff31faca59525), [refund](https://sepolia.etherscan.io/tx/0x24378ab93bbcb37d04875754ac6e58e0bc62015f197528fb48fff2687e29b738) |
| Keeper: resolve, public decryption, `finalizeRound`; then `odd:claim` | Local Hardhat node | Winner paid, second claim reverts |
| House players: 1 player + 2 house players; 1 player + 1 house player | Local Hardhat node | The first round played out and the keeper claimed the winning house player's 0.003 ETH; the second cancelled and the keeper took the house refund |
| House players, live: 1 player + 2 house players | Sepolia, round 0 | The player [joined](https://sepolia.etherscan.io/tx/0xe3eac79b3e8e37a7dfae8bacc930638833925ef4de80822de48fe89c71ab4422); 60 s before the close the keeper added house players [1](https://sepolia.etherscan.io/tx/0xbaf7d743a9a29aa7d66dae2c2dfbefe89525d2b63d7c01c88fb4e269e26e17c6) and [2](https://sepolia.etherscan.io/tx/0x0a4535aa242f926d7626ce2a5e02c8f0fc2880ecb101f9d53aa9804c42312146), then [resolved](https://sepolia.etherscan.io/tx/0x3435dbdf3ed5cdd5d790651f573996640aa76aabf20a45569f5361aeebac076b) and [finalized](https://sepolia.etherscan.io/tx/0xaa333441c995f43636372948e76419e4e19a61d687ab0f74075ef3bede04fb17) it: "door 2, picked by 1". The player won, checked their pick privately and [claimed](https://sepolia.etherscan.io/tx/0xd523a268616328f9a8e65be784cdd078762a751b438d8a3133c56175ff3dd3d3) the 0.003 ETH pot; the contract ended at 0. The two house picks lost and were never revealed |
| Full round, 3 wallets: picks 3, 3, 5 | Sepolia, first deployment, round 2 | Joins [1](https://sepolia.etherscan.io/tx/0xc0a7b4635bf21e49ee71774f7d859c318cf770b2ce023cabb9d3e7b0b3298285) [2](https://sepolia.etherscan.io/tx/0xf7afe3092127b5b599d3c871b2d65a8d0e52c5823d40da2bae99bec36d0e1c6e) [3](https://sepolia.etherscan.io/tx/0xa154b71e81ce650d8e99f4f84010b270889ca2110081509efc80aa451a31a7f7), keeper [resolve](https://sepolia.etherscan.io/tx/0x97c12777256f94f789139c35eee0536c630aade78186ab25f731cea8571e9753) and [finalizeRound](https://sepolia.etherscan.io/tx/0xe65f3e793ccf50c9fc670bb19aaf9178ef20e861a19be35eb5bfaa889c98ef4e): "door 5, picked by 1". The winner decrypted its own pick privately, then [claimed](https://sepolia.etherscan.io/tx/0xa6dc26d7be9c0d44063bbb69594812f968f43a85caf832b1cc5cdc688983f502) the 0.003 ETH pot; the contract ended at 0. The two door-3 picks were never revealed |

## Repo layout

```
contracts/   Hardhat project from Zama's fhevm-hardhat-template: OddDoor.sol, tests, deploy, odd:* tasks
app/         Next.js + wagmi + viem + Zama SDK: the live vault and solo practice
scripts/     keeper.ts: house players, then resolve -> publicDecrypt -> finalizeRound, so rounds never wait on a click
docs/        PLAN.md, the design
reference/   the approved 3D prototype the app's scene is ported from
```

## Run it

Requires Node 22.

### Contracts

```bash
cd contracts
npm ci
npx hardhat test                      # 43 mock-mode tests, incl. measured HCU
```

Deploy and play on Sepolia (put `DEPLOYER_KEY` in `contracts/.env`, see `.env.example`):

```bash
npx hardhat deploy --network sepolia --tags OddDoor     # ROUND_SECS=300 by default
npx hardhat --network sepolia odd:status
npx hardhat --network sepolia odd:join --door 3          # --wallet N uses DEMO_KEYS[N]; --signer N a local account
npx hardhat --network sepolia odd:round --doors 3,3,5    # deployer + DEMO_KEYS: encrypt all, then join together
npx hardhat --network sepolia odd:mypick --round 0       # privately decrypt your own pick
npx hardhat --network sepolia odd:resolve                # resolve + public decrypt + finalize
npx hardhat --network sepolia odd:claim --round 0
npx hardhat --network sepolia odd:refund --round 0
```

### Keeper

```bash
cd contracts && npx hardhat run ../scripts/keeper.ts --network sepolia
```

Put the house wallets' keys in `HOUSE_KEYS` in `contracts/.env`, comma-separated, to turn on house players; `HOUSE_JOIN_SECS` (default 60) sets how long before the close they join. The keeper reveals rounds and plays the house only while it runs, so keep it running while people play. Without it, players can still reveal a round from the app.

### App

```bash
cd app
npm install
npm run dev            # http://localhost:3000, MetaMask on Sepolia
```

`NEXT_PUBLIC_ODDDOOR_ADDRESS` overrides the contract address; `NEXT_PUBLIC_SEPOLIA_RPC_URL` the RPC.

From the lobby, open **Practice** to play a wallet-free round with six simulated rivals, or choose **Enter the vault** to play live. Click or tap a door on the semicircular stone platform, use its button, or press 1–5. The interactive 3D chamber uses WebGL2 and falls back to flat doors when needed. Connect a Sepolia wallet to seal your live choice. The app encrypts the pick in the browser and sends `join` with the entry. Press Escape in the arena to open the menu.

When the round closes, the keeper can handle the reveal or a player can trigger it from the vault. The **Round chronicle** lets entrants revisit prior rounds to check their picks privately, claim a share, or request a refund for a cancelled round.

In development, [`/preview`](http://localhost:3000/preview) stages the vault’s choose, sealed, reveal, and cancelled states without a wallet. [`/preview/legacy`](http://localhost:3000/preview/legacy) hosts the original 3D scene playground.

## What's next

- Pay entries and winnings in a confidential ERC-7984 token, so even winners and amounts stay hidden.
- Continuous back-to-back rounds and more doors (the 3D scene already takes the door count as a prop).
- An optional house fee.
