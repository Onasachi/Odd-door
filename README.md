# Odd Door

**Pick the door nobody else picks.** A confidential minority game on Sepolia, built with Zama FHE for the Zama Developer Program Season 5 (Confidential Gaming).

Every player pays a fixed entry and secretly picks one of five doors. The least-picked door that has at least one pick wins, and everyone on it splits the pot. Picks and the five door tallies stay encrypted for good; only the winning door and how many picked it are ever revealed.

**Why it needs FHE:** with public picks, everyone would copy whoever is on the smallest door and the game dies. Odd Door only works if nobody, not even the contract owner, can see the tallies while the round is open.

- Contract (Sepolia): [`0x7FbA520d7C7935300B750a64eaBBc77Af1500411`](https://sepolia.etherscan.io/address/0x7FbA520d7C7935300B750a64eaBBc77Af1500411), verified on [Sourcify](https://repo.sourcify.dev/contracts/full_match/11155111/0x7FbA520d7C7935300B750a64eaBBc77Af1500411/) and [Routescan](https://routescan.io/address/0x7FbA520d7C7935300B750a64eaBBc77Af1500411?chainid=11155111)
- Round length: 2 minutes from the first join, or until 50 players

## Rules

| | |
| --- | --- |
| Doors | 5, numbered 1 to 5 (0 to 4 in the contract) |
| Entry | 0.001 Sepolia ETH, paid with the encrypted pick in one transaction; one entry per wallet per round |
| Winner | The door with the fewest picks, counting only doors someone picked. Everyone on it shares the pot equally |
| Tie for fewest | One tied door wins at random, using Zama's on-chain encrypted randomness |
| Everyone on one door | That door wins and everyone gets their entry back |
| Fewer than 3 players | The round cancels and everyone can call `refund` |
| Pick of 5 or more | Counts for no door and can never win (bypassing the app only hurts you) |
| Uneven split | Leftover wei rolls into the next round's pot |
| Nobody picked a valid door | The whole pot rolls into the next round |
| Unclaimed winnings | Stay claimable; no deadline |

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
- One person with several wallets can spread entries across doors. Each entry costs the fee, so it's a cost, not a free edge.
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

### Measured HCU (Hardhat FHEVM mock, `computeTransactionHCU`)

| Transaction | HCU | Longest chain |
| --- | --- | --- |
| `join` | 740,320 | 148,032 |
| `resolve` | 2,402,416 | 985,000 |
| `requestClaim` | 55,000 | 55,000 |

The limits are 20,000,000 HCU per transaction and 5,000,000 along the longest chain.

## Repo layout

```
contracts/   Hardhat project from Zama's fhevm-hardhat-template: OddDoor.sol, tests, deploy, odd:* tasks
app/         Next.js + wagmi + viem + React Three Fiber + Zama SDK: the round screen
scripts/     keeper.ts: resolve -> publicDecrypt -> finalizeRound, so rounds never wait on a click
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
npx hardhat deploy --network sepolia --tags OddDoor     # ROUND_SECS=120 by default
npx hardhat --network sepolia odd:status
npx hardhat --network sepolia odd:join --door 3          # --wallet N uses DEMO_KEYS[N]
npx hardhat --network sepolia odd:resolve                # resolve + public decrypt + finalize
npx hardhat --network sepolia odd:claim --round 0
npx hardhat --network sepolia odd:refund --round 0
```

### Keeper

```bash
cd contracts && npx hardhat run ../scripts/keeper.ts --network sepolia
```

### App

```bash
cd app
npm install
npm run dev            # http://localhost:3000, MetaMask on Sepolia
```

`NEXT_PUBLIC_ODDDOOR_ADDRESS` overrides the contract address; `NEXT_PUBLIC_SEPOLIA_RPC_URL` the RPC.

## What's next

- Pay entries and winnings in a confidential ERC-7984 token, so even winners and amounts stay hidden.
- Continuous back-to-back rounds and more doors (the 3D scene already takes the door count as a prop).
- An optional house fee.
