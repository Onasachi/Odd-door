# Odd Door

[![CI](https://github.com/Onasachi/Odd-door/actions/workflows/ci.yml/badge.svg)](https://github.com/Onasachi/Odd-door/actions/workflows/ci.yml)

**Pick the door nobody else picks.** Odd Door is a confidential minority game on Ethereum Sepolia, built with Zama's FHEVM for the Zama Developer Program Season 5 (Confidential Gaming).

> **This project is not audited, endorsed or operated by Zama. Use at your own risk.**

**Play it live: [odddoor.vercel.app](https://odddoor.vercel.app)** (mirror: [odddoor.5-222-2-40.sslip.io](https://odddoor.5-222-2-40.sslip.io)). Practice mode needs no wallet. For the live tables, sign in with Google or email: the game sends your new wallet free test ETH.

**Watch the demo: [2-minute video](https://youtu.be/Ph3HojKijyg)**, a full round on Sepolia from sign-in to the claimed prize.

Each round, every player pays 0.001 Sepolia ETH and secretly picks one of five doors. When the timer runs out, the least-picked door that has at least one pick wins, and everyone on it splits the pot. The picks and the five door tallies are encrypted on-chain and stay encrypted for good. The only things ever revealed are the winning door and how many players chose it.

There are two live tables. The **vault** has 5-minute rounds, so players can gather. The **quick match** has 1-minute rounds, and house players join as soon as you seal a door, so you can play a full round alone.

> **Why it needs FHE.** In a minority game, seeing the other picks is everything. If the tallies were public, every late joiner would copy the emptiest door and the game would collapse. Odd Door works because nobody can see the tallies while a round is open: not the other players, not the keeper, not whoever deployed the contract. Fully homomorphic encryption lets the contract count every pick and find the winning door without decrypting any of them.

| | |
| --- | --- |
| Network | Ethereum Sepolia testnet |
| Vault contract | [`0x4bb38063677DD1cd72f5f372e0E5c00Ab52E2241`](https://sepolia.etherscan.io/address/0x4bb38063677DD1cd72f5f372e0E5c00Ab52E2241), verified on [Sourcify](https://repo.sourcify.dev/11155111/0x4bb38063677DD1cd72f5f372e0E5c00Ab52E2241) and [Routescan](https://routescan.io/address/0x4bb38063677DD1cd72f5f372e0E5c00Ab52E2241?chainid=11155111) |
| Quick-match contract | [`0x366473f3C822EF83EA34F616398085515c22f57D`](https://sepolia.etherscan.io/address/0x366473f3C822EF83EA34F616398085515c22f57D): the same code with 1-minute rounds, verified on [Sourcify](https://repo.sourcify.dev/11155111/0x366473f3C822EF83EA34F616398085515c22f57D) |
| Entry | 0.001 Sepolia ETH per player per round |
| Round length | 5 minutes in the vault and 1 minute in the quick match, from the first entry; or as soon as 50 players have joined |
| Players | 3 to 50. [House players](#house-players) top up a round that would close short: a minute before the close in the vault, at once in the quick match |
| House fee | None: the whole pot goes to the winners |
| Earlier deployment | [`0x7FbA520d…0411`](https://sepolia.etherscan.io/address/0x7FbA520d7C7935300B750a64eaBBc77Af1500411): the same code with 2-minute rounds, where the first test rounds under [Status](#status) were played |

## Contents

- [For judges](#for-judges)
- [How to play](#how-to-play)
- [Rules](#rules)
- [How the pot is shared](#how-the-pot-is-shared)
- [House players](#house-players)
- [What stays hidden](#what-stays-hidden)
- [Fairness: randomness and verification](#fairness-randomness-and-verification)
- [How it works](#how-it-works)
- [Contract reference](#contract-reference)
- [The keeper](#the-keeper)
- [Run it yourself](#run-it-yourself)
- [Tests and CI](#tests-and-ci)
- [Status](#status)
- [Repo layout](#repo-layout)
- [Limits and what's next](#limits-and-whats-next)
- [Built with](#built-with)

## For judges

| Criterion | Where Odd Door answers it |
| --- | --- |
| Gameplay and UX | One decision per round: pick a door, seal it, wait for the reveal. A 3D vault with mouse, touch and keyboard controls, a wallet-free [practice mode](#practice-no-wallet), a 1-minute [quick match](#quick-match-a-full-round-alone) against house players, and every encryption, decryption and proof handled by the app behind a single button ([How to play](#how-to-play)) |
| Confidentiality design | Picks and tallies are encrypted end to end and never decrypted. Only the winning door and its count are revealed, and public tallies would break the game ([What stays hidden](#what-stays-hidden)) |
| Fairness | The game's only chance, the tie-break, uses Zama's on-chain encrypted randomness, and every result is decrypted with a KMS proof that the contract checks ([Fairness](#fairness-randomness-and-verification)) |
| Functionality | Playable now at [odddoor.vercel.app](https://odddoor.vercel.app). Full rounds played on Sepolia, from encrypted joins to verified results and paid claims, with every transaction linked ([Status](#status)). In the [quick match](#quick-match-a-full-round-alone), one person can play a whole round in about three minutes |
| Demo | A [2-minute video](https://youtu.be/Ph3HojKijyg) of a full quick-match round on Sepolia: sign-in, a sealed pick, the encrypted entry on Etherscan, the reveal and the claimed prize |
| Code quality | 40 contract tests covering the rules, privacy, proofs, replays, payouts and reentrancy; CI on every push; a [contract reference](#contract-reference) and this README |

## How to play

The app opens on a lobby with four choices: **Enter the vault** (the live game on Sepolia), **Quick match** (the live game with 1-minute rounds and house players), **Practice** (solo, no wallet) and the **Rulebook**.

### Practice: no wallet

1. Choose **Practice**.
2. Pick a door: click or tap it, use its button, or press **1** to **5**.
3. **Seal** your door. Six simulated rivals pick at random and the round is revealed at once, with every door's tally on the ledger. A live round never shows those tallies.

Practice follows the contract's rules, tie-break included. Nothing goes on-chain.

### A live round

You sign in with Google or email ([Web3Auth](https://docs.metamask.com/embedded-wallets/), MetaMask's embedded wallets), which gives you a wallet in the page with no extension. It needs a little Sepolia ETH, 0.001 for the entry plus gas, and the game sends a new wallet 0.005 ETH from its [faucet](#the-faucet). The app doesn't connect browser wallet extensions: MetaMask's site scanner flags new sites such as this one, so connecting MetaMask showed a phishing warning.

1. **Enter the vault** and **Sign in** (top right, or the main button once you choose a door). A new wallet starts empty, so the game sends it 0.005 Sepolia ETH (**Sending you test ETH**, about 15 seconds). If the game can't, for example after one top-up that day, the app shows **Add Sepolia ETH to play**, with **Copy wallet address** and a link to Google's free faucet; you can also send Sepolia ETH from a wallet you already have. Click your address in the top right to copy it at any time; the icon next to it signs you out.
2. **Choose a door**: click or tap it, use its button, or press 1 to 5.
3. **Seal this door.** The app encrypts your pick in the browser with Zama's SDK and sends it with the 0.001 ETH entry in one `join` transaction. Your door never leaves your device unencrypted. The app also remembers it in this browser, so it can show you your own pick.
4. **Wait for the close.** The 5-minute timer starts with the round's first entry, and anyone can join until it runs out. If the round is a minute from closing with fewer than 3 players, [house players](#house-players) join to make 3.
5. **The reveal.** When the timer runs out, the [keeper](#the-keeper) resolves the round, gets the result decrypted and finalizes it on-chain, usually within a minute, and the app waits for it. If the round isn't revealed 90 seconds after the close, for example with no keeper running, any connected player can do it: **Reveal the odd door** (or **Finish reveal**, if a reveal was started but not finished), or **Close the round** if it ended with fewer than 3 players.
6. **Check my door.** In the **Round chronicle**, open the round and tap **Check my door**. You sign one request in your wallet, with no transaction and no gas, and the app decrypts your pick on your device. Nobody else can.
7. **Claim your share.** If your door won, tap **Claim your share** and confirm two transactions, about 20 seconds apart. The share arrives in your wallet. Claiming makes it public that your wallet won, and the app tells you so before you confirm.
8. **Round cancelled?** Tap **Refund 0.001 ETH** to get your entry back.

The Round chronicle steps back through earlier rounds, so you can check a pick or claim a share at any time. There's no deadline.

### Quick match: a full round alone

**Quick match** is the same live game at a second table: its own copy of the contract, with 1-minute rounds. It's there so one person can play a whole round, or try the game in a few minutes.

1. Choose **Quick match** in the lobby, then sign in, choose a door and **Seal this door**, as in the vault.
2. Within seconds, two [house players](#house-players) join to make 3. They pick at random, sealed like you, and pay the same entry.
3. A minute after your entry the round closes, and the winning door is revealed within a minute.
4. **Check my door** and **Claim your share** work as in the vault.

Each table keeps its own rounds, pot and Round chronicle. House players join only while the [keeper](#the-keeper) runs; without it, a quick-match round with fewer than 3 players is cancelled and refundable, like any other.

**Controls.** Press **Escape** in the vault for the menu: Resume, Rulebook, Return to lobby, sound on or off, and a link to the contract. A live round keeps running while the menu is open. Menus also work with the arrow keys. The 3D chamber needs WebGL2; without it, the app shows flat doors with the same controls.

## Rules

| | |
| --- | --- |
| Doors | 5, numbered 1 to 5 in the app (0 to 4 in the contract) |
| Entry | 0.001 Sepolia ETH, paid with the encrypted pick in one transaction; one entry per wallet per round |
| Round length | 5 minutes in the vault, 1 minute in the quick match, starting with the first entry. A round with 50 players can be revealed at once |
| Winner | The door with the fewest picks, counting only doors someone picked. Everyone on it shares the pot equally |
| Tie for fewest | One tied door wins at random, using Zama's on-chain encrypted randomness |
| Everyone on one door | That door wins and everyone gets their entry back |
| Fewer than 3 players | House players join to make 3: a minute before the close in the vault, as soon as the round starts in the quick match. A round that still closes short is cancelled, and every player can take a refund |
| Pick of 5 or more | Counts for no door and can never win. Only possible by bypassing the app, and it only hurts the player who does it |
| Uneven split | Leftover wei rolls into the next round's pot |
| Nobody picked a valid door | The whole pot rolls into the next round |
| Unclaimed winnings | Stay claimable; no deadline |

## How the pot is shared

The contract is the vault. It holds every entry until the round is settled, and only two things move ETH out of it: a winner's claim and a refund from a cancelled round. It has no owner and no withdraw function.

**Each winner's share = pot ÷ number of players on the winning door.**

The pot is the round's entries (0.001 each) plus anything carried over from the round before. Only the players on the winning door are paid, and there is no house fee.

Examples, with nothing carried in:

| Players | Picks per door | Winning door | Each winner gets |
| --- | --- | --- | --- |
| 3 | 1, 1, 1 | One of the three, drawn at random | The whole 0.003 |
| 5 | 2, 2, 1 | The door with 1 pick | The whole 0.005 |
| 6 | 2, 2, 2 | One of the three, drawn at random | 0.006 ÷ 2 = 0.003 |
| 10 | 4, 3, 3 | One of the two 3-pick doors, drawn at random | 0.010 ÷ 3 = 0.003333… |
| 4 | All 4 on one door | That door | 0.001: their entry back |

- **Rounding.** Shares are computed in wei, the smallest unit of ETH, and rounded down. The few wei left over join the next round's pot, so nothing is lost. In the 10-player example, 1 wei rolls over.
- **Cancelled rounds.** Each player gets exactly their 0.001 back. Anything the round carried in from earlier moves on to the next round rather than to the refunders.
- **Getting paid.** Payouts are pulled, not pushed: each winner claims their own share (step 7 of [a live round](#a-live-round)). Shares stay claimable forever.
- **What's public.** After the reveal, anyone can see the winning door, how many players won and the size of each share. Who won only becomes visible as each winner claims.

## House players

A round needs 3 players, and strangers rarely arrive within the same 5 minutes. So when a vault round is a minute from closing with 1 or 2 players, the [keeper](#the-keeper) joins one or two house wallets to make 3. In the [quick match](#quick-match-a-full-round-alone), whose rounds last a minute, they join as soon as the first player seals a door. The keeper never starts a round and never adds more players than the minimum needs. A player testing alone still gets a real reveal and a real payout.

- Each house player picks a door with `crypto.randomInt`, independently of the other, and seals it with the same encryption as everyone else. It cannot see anyone's pick, and nobody can see its pick.
- To the contract, house players are ordinary players. They pay the entry, and a house player on the winning door takes a share like anyone. When you beat them, their entries are part of your winnings.
- The keeper claims a house player's share only when its door won, so a losing house pick is never revealed. If a round with a house player in it is cancelled, the keeper takes the refund.
- House players exist only while the keeper runs with `HOUSE_KEYS` set.
- Every round a house player joins costs it the 0.001 ETH entry, and it is paid a share when its door wins. The house wallets need a top-up of Sepolia ETH from time to time; one without enough for an entry plus gas sits out.
- House wallets: [`0x8f2f10ff37F58072E7AF3540F50745a3A524a8B7`](https://sepolia.etherscan.io/address/0x8f2f10ff37F58072E7AF3540F50745a3A524a8B7) and [`0x44ba207CB92c63052e9Bb6a9b2Ee16e072AA4E5E`](https://sepolia.etherscan.io/address/0x44ba207CB92c63052e9Bb6a9b2Ee16e072AA4E5E).

## What stays hidden

| Data | During the round | After the round |
| --- | --- | --- |
| Your pick | Only you can decrypt it | Still only you. A winner reveals only "I won" when claiming |
| Door tallies | Nobody, not even the deployer | Never revealed |
| Tie-break random values | Nobody | Never revealed |
| Winning door and its pick count | Don't exist yet | Public, checked on-chain with the KMS decryption proof |
| Player count, pot, entry times | Public | Public |

The app keeps your own pick in your browser's local storage so it can show it to you. It's never sent anywhere, and on another device **Check my door** decrypts it from the chain.

**Deliberate leaks:** the player count and pot are public, and winners become visible when they're paid in ETH. A late joiner learns nothing useful from the count, because the tallies are encrypted.

**Known limits:**
- One person with several wallets can spread entries across doors and gain an edge, as any group that coordinates can in a minority game. Each entry costs the fee. House players don't coordinate: each picks independently at random.
- Whoever runs the house knows the house players' picks. In a round the house topped up, that plus the revealed door and count can give away another player's pick, but only after the round has closed, when it can no longer change anything.
- Tie-break: if two tied doors also draw the same random value, the lower-numbered door wins: a 1-in-8 chance per tied pair.
- A loser who calls `requestClaim` makes their own "not a winner" bit public. The app never offers it to losers: it checks your pick privately first.

## Fairness: randomness and verification

- **The only chance in the game is the tie-break, and its randomness is generated on-chain.** `resolve` draws one encrypted value per door with `FHE.randEuint8(8)`, Zama's on-chain encrypted random number generator. Nobody can see or predict the values, not the keeper and not the deployer, and they are never decrypted. They can only decide between tied doors: each door's key is `count × 8 + random(0..7)`, so a door with fewer picks always has the smaller key.
- **Every result is verified on-chain.** `resolve` marks only the winning door and its count as publicly decryptable. Zama's KMS decrypts the two values and signs them, and `finalizeRound` accepts the result only if `FHE.checkSignatures` validates those signatures for exactly these two values, in this order. Forged values, a tampered proof, a swapped order and a replayed proof all revert, and the tests check each case.
- **Anyone can audit a round.** The contract's source is verified on Sourcify. Each round leaves `RoundResolving` and `RoundSettled` events, and its `finalizeRound` transaction carries the decryption proof. Every Sepolia round under [Status](#status) links its transactions.
- **Each player can check their own part.** **Check my door** decrypts your pick from the chain, so you can confirm the door you sealed and compare it with the winning door. A claim pays out only with a KMS proof that the claimant's door won.
- **What nobody can check is the hidden part, by design.** The tallies are never revealed, so the counts behind a result rest on Zama's FHE computation and the KMS's threshold decryption.
- **House players pick with `crypto.randomInt` off-chain, but they are players, not part of the game's chance.** Their picks are encrypted and counted like anyone's.

## How it works

### The pieces

| Piece | Role |
| --- | --- |
| `OddDoor.sol` | Holds the pot and the encrypted state: each player's pick, the five door tallies and the result. Runs the game with Zama's `FHE` library. Deployed twice on Sepolia: the vault (5-minute rounds) and the quick match (1-minute rounds) |
| Zama FHEVM coprocessors | Run the contract's `FHE` operations on the ciphertexts |
| Zama relayer and KMS | Verify each encrypted pick and return the input proof the contract checks. Decrypt only values the contract has marked publicly decryptable, with signatures the contract verifies. Re-encrypt a player's own pick for **Check my door**, after the player signs a request |
| Keeper (`scripts/keeper.ts`) | Serves both tables: tops up short rounds with house players, resolves, gets the result decrypted, finalizes, and collects the house's winnings. Also runs the [faucet](#the-faucet) that sends signed-in players test ETH |
| App (`app/`) | Next.js with wagmi and viem, Zama's React SDK for encryption and decryption, and a React Three Fiber vault |

### A round, step by step

```
Open ──(timer runs out, or 50 players)──► resolve()
                                            ├─ fewer than 3 players ──► Cancelled: refunds, next round opens
                                            └─ 3 or more ──► Resolving ──► finalizeRound() ──► Settled: claims, next round opens
```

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

### Encrypted state and who can read it

| Value | Type | Readable by |
| --- | --- | --- |
| Each player's pick | `euint8` | That player only (`FHE.allow`). The contract computes on it |
| The five door tallies | `euint16` | Nobody. Only the contract may compute on them, and they are never made decryptable |
| Tie-break values | `euint8` from `FHE.randEuint8(8)` | Nobody |
| Winning door and winner count | `euint8`, `euint16` | Everyone, once `resolve` marks them publicly decryptable |
| A claimant's "I won" bit | `ebool` | Everyone, once that player calls `requestClaim` |

### Design choices

- **Identical work for every pick.** `join` compares the pick with all five doors and adds each result to its tally, so every entry runs the same FHE operations whatever door it picks. A test checks that the sequence of FHE operations is identical for every pick, invalid ones included.
- **Out-of-range picks** match no door, so they count nowhere and can't win.
- **One reveal per round.** Only the winning door and its count are ever made publicly decryptable, and `finalizeRound` reads them in a fixed handle order.
- **Replays.** `FHE.checkSignatures` doesn't stop a valid proof from being reused, so `finalizeRound` is guarded by the round status and `claim` by a `claimed` flag.
- **Safe payouts.** Each winner pulls their own payout, following checks-effects-interactions, and `claim` and `refund` have a reentrancy guard. The tests attack both with a contract that re-enters when it is paid.
- **No admin.** No owner, no pause, no withdraw.

### Measured HCU

Computed from transaction receipts with the FHEVM plugin's `computeTransactionHCU`.

| Transaction | HCU | Longest chain | Where |
| --- | --- | --- | --- |
| `join` | 740,320 | 148,032 | Sepolia, [tx](https://sepolia.etherscan.io/tx/0x648aa2493abd50c096c11fd12972d57e8e58e2e022bccadc99967a2fb652bc85) (first join of a round; later joins 740,160) |
| `resolve` | 2,402,416 | 985,000 | Sepolia, [tx](https://sepolia.etherscan.io/tx/0x97c12777256f94f789139c35eee0536c630aade78186ab25f731cea8571e9753) |
| `requestClaim` | 55,000 | 55,000 | Sepolia, round 2 claim |

The limits are 20,000,000 HCU per transaction and 5,000,000 along the longest chain, so even `resolve` uses about 12% of the budget.

**Timings on Sepolia (12 December 2026):** setting up the FHE client took about 43 s once, encrypting one pick about 10 s, and each public decryption (result or claim) about 22 s. The round timer starts at the first join, so the command-line `odd:round` task encrypts every pick first and then sends the joins together.

## Contract reference

`contracts/contracts/OddDoor.sol`, Solidity 0.8.27, on Sepolia at [`0x4bb38063677DD1cd72f5f372e0E5c00Ab52E2241`](https://sepolia.etherscan.io/address/0x4bb38063677DD1cd72f5f372e0E5c00Ab52E2241) (the vault) and [`0x366473f3C822EF83EA34F616398085515c22f57D`](https://sepolia.etherscan.io/address/0x366473f3C822EF83EA34F616398085515c22f57D) (the quick match).

| Constant | Value |
| --- | --- |
| `DOORS` | 5 |
| `ENTRY` | 0.001 ether |
| `MIN_PLAYERS` | 3 |
| `MAX_PLAYERS` | 50 |
| `roundDuration` | 300 seconds in the vault and 60 in the quick match, set at deployment and immutable |

**Transactions**

| Function | Who calls it | What it does |
| --- | --- | --- |
| `join(externalEuint8 encPick, bytes inputProof)`, payable | A player | Enters the current round with an encrypted door (0 to 4) and exactly `ENTRY`. The first entry starts the timer |
| `resolve()` | Anyone | After the timer, or at 50 players. Cancels a round with fewer than 3 players; otherwise computes the encrypted winner and marks it publicly decryptable |
| `finalizeRound(bytes cleartexts, bytes proof)` | Anyone | Checks the KMS proof for `[winDoor, winCount]`, stores the result, sets the share and opens the next round |
| `requestClaim(uint256 r)` | A player in round `r` | Computes the caller's encrypted "I won" bit and marks it publicly decryptable |
| `claim(uint256 r, bytes cleartexts, bytes proof)` | That player | Checks the proof for the caller's bit and pays the share if it is true |
| `refund(uint256 r)` | A player in a cancelled round | Returns `ENTRY`, once |

**Reads**

| Function | Returns |
| --- | --- |
| `currentRound()` | The open round's id |
| `getRound(r)` | `status` (0 Open, 1 Resolving, 2 Settled, 3 Cancelled), `closeTime` (0 until the first entry), `players`, `pot`, `winDoor`, `winCount`, `share` |
| `resultHandles(r)` | The `winDoor` and `winCount` handles, in the order `finalizeRound` expects |
| `pickOf(r, player)` | The handle of a player's encrypted pick. Only that player can decrypt it |
| `isWinnerHandle(r, player)` | The handle of a claimant's "I won" bit |
| `tallyHandle(r, door)` | A tally's handle. Nobody can decrypt it; the privacy tests use it |
| `hasJoined`, `claimRequested`, `claimed`, `refunded` | Per round and player flags |

**Events:** `Joined(round, player, players, closeTime)`, `RoundResolving(round, winDoorHandle, winCountHandle)`, `RoundSettled(round, winDoor, winCount)`, `RoundCancelled(round, players)`, `RoundOpened(round, carriedIn)`, `ClaimRequested(round, player, isWinnerHandle)`, `Claimed(round, player, amount)`, `Refunded(round, player, amount)`.

**Errors:** `WrongEntry`, `RoundNotOpen`, `RoundClosed`, `RoundFull`, `AlreadyJoined`, `TimerRunning`, `NoPlayers`, `NotResolving`, `NotSettled`, `NotCancelled`, `NoWinners`, `NotPlayer`, `NotWinner`, `AlreadyRequested`, `NotRequested`, `AlreadyClaimed`, `AlreadyRefunded`, `TransferFailed`, `Reentrancy`.

## The keeper

`scripts/keeper.ts` keeps rounds moving at both tables without anyone pressing a button. Every few seconds it:

1. Adds house players to a round with 1 or 2 players once it is a minute from closing: in the 1-minute quick match, that is as soon as it starts.
2. Calls `resolve` once the timer has run out, or the round is full.
3. Gets `[winDoor, winCount]` publicly decrypted and calls `finalizeRound`.
4. Claims winning house shares and takes house refunds from finished rounds.
5. Sends free test ETH to players who signed in, from its own wallet ([the faucet](#the-faucet)).
6. Keeps a fresh encrypted pick ready for each house player at each table, since encrypting takes about 10 seconds on Sepolia.

One process serves both tables, a transaction at a time, because they share the keeper's wallet and the house wallets. Each pass takes the most urgent step first, so a house join never waits behind the other table's reveal. Every transaction tips at least 0.01 gwei: Sepolia's suggested tip can be a few wei, and in the first live quick match a house join with a 2-wei tip waited three blocks.

The keeper is a convenience, not a trusted party. Any player can take every step it takes, and the contract checks the decryption proof whoever submits it. It works only while its process runs: for the live app, that is a container on a server, which restarts on its own ([deploy/README.md](deploy/README.md)). It keeps the house players' picks in memory, so after a restart, collect an earlier house win with `odd:claim` or `odd:refund` from that wallet. A pass that gets no answer for 2 minutes is abandoned and the next one starts.

```bash
cd contracts
npx hardhat run ../scripts/keeper.ts --network sepolia
```

### The faucet

A wallet from signing in with Google or email starts empty, so the keeper sends it test ETH from the keeper's own wallet ([`scripts/faucet.ts`](scripts/faucet.ts)). As soon as a signed-in player with less than 0.002 ETH opens a live table, the app asks the faucet, which:

1. Checks the player's Web3Auth identity token: an ES256 JWT that Web3Auth signs, with the app's client ID as its audience. The faucet pays the address of the public key in the token, so a token can only fund its own player's wallet.
2. Queues 0.005 ETH, once per wallet per 24 hours, at most 20 transfers a day in all, and never below 0.003 ETH left in the keeper's wallet for its own transactions.
3. Sends it from the keeper's loop, between the keeper's own transactions, so the two never compete for the wallet's nonces.

The request asks the player for no signature: the token comes with the sign-in. The keeper is on no public network. The app on its server passes requests to it at `/api/faucet` ([`app/app/api/faucet/route.ts`](app/app/api/faucet/route.ts)), for that copy of the app and the one on Vercel. Keep the keeper's wallet topped up: when it runs low, the keeper's log says so, and players see a link to Google's faucet instead.

## Run it yourself

You need Node 22 (Hardhat 2 doesn't support Node 23) and npm. To play on Sepolia, you need a Google account or an email address, and a little Sepolia ETH; to deploy or run the keeper, a funded private key in `contracts/.env`.

### Contracts

```bash
cd contracts
npm ci
npx hardhat test          # 43 passing: the 40 Odd Door tests in FHE mock mode, plus 3 from the template's example contract
```

Deploy to Sepolia:

```bash
cp .env.example .env      # then set DEPLOYER_KEY
npx hardhat deploy --network sepolia --tags OddDoor        # the vault: 5-minute rounds; ROUND_SECS overrides
npx hardhat deploy --network sepolia --tags OddDoorQuick   # the quick match: 1-minute rounds; QUICK_ROUND_SECS overrides
```

The deployment records, with the exact compiler input, are saved in `contracts/deployments/sepolia/`. The tasks and the keeper read the addresses from them. Both contracts were verified with Sourcify's v2 API using that compiler input, because the Hardhat plugin still calls Sourcify's retired v1 API.

### Command-line tasks

| Task | What it does |
| --- | --- |
| `odd:status` | Prints the current round and the previous result |
| `odd:join --door 3` | Encrypts door 3 (1 to 5) and joins the current round |
| `odd:round --doors 3,3,5` | Encrypts picks for the deployer and each `DEMO_KEYS` wallet first, then sends all the joins together |
| `odd:resolve` | Resolves the round, publicly decrypts the result and finalizes it: the keeper's job, by hand |
| `odd:mypick --round 0` | Privately decrypts your own pick, as **Check my door** does |
| `odd:claim --round 0` | `requestClaim`, public decryption of your "I won" bit, then `claim` |
| `odd:refund --round 0` | Refunds your entry from a cancelled round |

Run them as `npx hardhat --network sepolia odd:status`. Every task accepts `--address` for another deployment: add `--address 0x366473f3C822EF83EA34F616398085515c22f57D` to play at the quick-match table. The player tasks accept `--wallet N` to act as the Nth `DEMO_KEYS` wallet, or `--signer N` for the Nth Hardhat account.

### Environment variables

In `contracts/.env`, which is gitignored. Never commit keys.

| Variable | Used by | Meaning |
| --- | --- | --- |
| `DEPLOYER_KEY` | Deploy, tasks, keeper | The key that deploys, pays for the keeper's transactions and plays as the default signer |
| `SEPOLIA_RPC_URL` | Everything | Sepolia RPC endpoint. Default: `https://ethereum-sepolia-rpc.publicnode.com` |
| `ETHERSCAN_API_KEY` | Verification | Optional |
| `DEMO_KEYS` | Tasks | Comma-separated keys for `--wallet N` and `odd:round` |
| `HOUSE_KEYS` | Keeper | Comma-separated keys of the house wallets. Empty turns house players off |
| `HOUSE_JOIN_SECS` | Keeper | How long before the close house players join. Default 60 |
| `ROUND_SECS` | Deploy | Vault round length in seconds. Default 300 |
| `QUICK_ROUND_SECS` | Deploy | Quick-match round length in seconds. Default 60 |
| `ODDDOOR_ADDRESS` | Keeper | Comma-separated table addresses. Default: the `OddDoor` and `OddDoorQuick` deployment records |
| `KEEPER_POLL_MS` | Keeper | Poll interval. Default 5000 |
| `KEEPER_TICK_TIMEOUT_MS` | Keeper | Abandons a pass that gets no answer for this long. Default 120000 |
| `FAUCET_PORT` | Keeper | Turns the [faucet](#the-faucet) on, serving the app on this port. The server's Compose file sets 8787 |
| `FAUCET_AMOUNT` | Keeper | ETH sent to each signed-in player. Default 0.005 |
| `FAUCET_BELOW` | Keeper | Only wallets holding less than this many ETH are paid. Default 0.002 |
| `FAUCET_DAILY` | Keeper | Transfers per 24 hours, in all. Default 20 |
| `FAUCET_RESERVE` | Keeper | ETH the faucet always leaves in the keeper's wallet. Default 0.003 |
| `WEB3AUTH_CLIENT_ID` | Keeper | The audience a faucet request's identity token must have. Default: the app's client ID |

### The app

```bash
cd app
npm ci
npm run dev        # http://localhost:3000
npm run build      # production build; every page is static, and /api/faucet is the one server route
```

| Variable | Meaning |
| --- | --- |
| `NEXT_PUBLIC_ODDDOOR_ADDRESS` | Vault contract address. Default: the Sepolia deployment above |
| `NEXT_PUBLIC_QUICK_ADDRESS` | Quick-match contract address. Default: the Sepolia deployment above |
| `NEXT_PUBLIC_SEPOLIA_RPC_URL` | Sepolia RPC endpoint. Default: `https://ethereum-sepolia-rpc.publicnode.com` |
| `NEXT_PUBLIC_WEB3AUTH_CLIENT_ID` | Client ID of the Web3Auth (MetaMask Embedded Wallets) project behind **Google or email**. Public by design. Default: the project this repo uses. Set it to an empty value to turn sign-in off and offer browser wallet extensions instead |
| `NEXT_PUBLIC_WEB3AUTH_NETWORK` | That project's environment: `sapphire_devnet` (default) or `sapphire_mainnet` |
| `NEXT_PUBLIC_FAUCET_URL` | Where the app asks the [faucet](#the-faucet) for test ETH. Default: `/api/faucet` on the server that runs the keeper. Empty turns it off |
| `FAUCET_UPSTREAM` | Server only: the keeper's faucet, for `/api/faucet` to pass requests to. Unset, the route answers that the faucet doesn't run there |
| `FAUCET_ORIGINS` | Server only: comma-separated origins allowed to call `/api/faucet`, besides `localhost`. Default: the Vercel and sslip.io addresses |

Sign-in with Google or email works only on domains in the Web3Auth project's allowlist (MetaMask developer dashboard, Project Settings, Domains); `localhost` works on devnet without it. The SDK loads only when a player signs in, or to restore an earlier sign-in.

To host it on Vercel, import the repo and set the project's Root Directory to `app`. The variables above are optional, because the defaults are the live contracts. Never give a hosting service the keeper's keys: the keeper runs on its own (see [deploy/README.md](deploy/README.md)).

The app talks only to Sepolia, where Zama's relayer runs. In development, [`/preview`](http://localhost:3000/preview) stages the vault's choose, sealed, reveal and cancelled states without a wallet, and [`/preview/legacy`](http://localhost:3000/preview/legacy) holds the original 3D scene playground. Neither page is served in production.

### A full round on your machine

Hardhat's FHE mock runs a whole round locally, with no Sepolia and no waiting on decryption. The app needs Sepolia, so this uses the command line:

```bash
cd contracts
npx hardhat node --network hardhat --no-deploy                        # terminal 1: local chain with mock FHE
ROUND_SECS=40 npx hardhat deploy --network localhost --tags OddDoor   # terminal 2
npx hardhat run ../scripts/keeper.ts --network localhost              # terminal 3
npx hardhat --network localhost odd:join --door 3 --signer 1          # terminal 2 again
npx hardhat --network localhost odd:join --door 3 --signer 2
npx hardhat --network localhost odd:join --door 5 --signer 3
# about 40 s after the first join, the keeper resolves and finalizes: "door 5, picked by 1"
npx hardhat --network localhost odd:claim --round 0 --signer 3        # the winner collects 0.003 ETH
```

## Tests and CI

`contracts/test/OddDoor.ts` runs 40 tests against Zama's FHE mock in Hardhat:

| Group | What it checks |
| --- | --- |
| join | The entry fee, one entry per wallet, the timer, no joins after the close or during the reveal, identical FHE work for every pick |
| privacy | A player can decrypt their own pick and nobody else can; nobody can decrypt a tally, before or after the round |
| winning door | A single pick beats a crowded door, empty doors never win, everyone on one door, out-of-range picks, ties over 16 rounds, a full 50-player round |
| resolve | The timer and player checks, cancelling a round with fewer than 3 players, no second resolve |
| finalizeRound | The real proof is accepted; forged values, a tampered proof, a swapped handle order and a replay are rejected |
| HCU | `join`, `resolve` and `requestClaim` stay well inside the HCU limits |
| claim | The winner takes the pot; a loser learns "false" and can't claim; the "I won" bit stays private until asked; replays and someone else's proof are rejected; an unclaimed share survives later rounds |
| pot accounting | Leftover wei, and the pot of a round with no valid pick, roll over |
| refund | Once per player, only for cancelled rounds; carried-in money moves on to the next round |
| reentrancy | A contract can't re-enter `claim` or `refund` when it is paid |

[CI](.github/workflows/ci.yml) runs on every push, in two jobs: the contracts (formatting, lint, compile, type check, tests, and the faucet's tests in `scripts/faucet.test.ts`) and the app (type check, lint, production build).

## Status

| Check | Where | Result |
| --- | --- | --- |
| 40 Odd Door contract tests (rules, privacy, proofs, replays, payouts, dust, reentrancy, HCU) | Hardhat FHE mock, CI | Passing |
| Encrypted `join` through Zama's relayer | Sepolia, first deployment | [Done](https://sepolia.etherscan.io/tx/0x648aa2493abd50c096c11fd12972d57e8e58e2e022bccadc99967a2fb652bc85) |
| Cancelled round (1 player) and `refund` | Sepolia, first deployment | [resolve](https://sepolia.etherscan.io/tx/0x771065c34727406478305aa5faf332196c6a83cd62f80f2cd39ff31faca59525), [refund](https://sepolia.etherscan.io/tx/0x24378ab93bbcb37d04875754ac6e58e0bc62015f197528fb48fff2687e29b738) |
| Keeper: resolve, public decryption, `finalizeRound`; then `odd:claim` | Local Hardhat node | Winner paid, second claim reverts |
| House players: 1 player + 2 house players; 1 player + 1 house player | Local Hardhat node | The first round played out and the keeper claimed the winning house player's 0.003 ETH; the second was cancelled and the keeper took the house refund |
| House players, live: 1 player + 2 house players | Sepolia, vault, round 0 | The player [joined](https://sepolia.etherscan.io/tx/0xe3eac79b3e8e37a7dfae8bacc930638833925ef4de80822de48fe89c71ab4422); 60 s before the close the keeper added house players [1](https://sepolia.etherscan.io/tx/0xbaf7d743a9a29aa7d66dae2c2dfbefe89525d2b63d7c01c88fb4e269e26e17c6) and [2](https://sepolia.etherscan.io/tx/0x0a4535aa242f926d7626ce2a5e02c8f0fc2880ecb101f9d53aa9804c42312146), then [resolved](https://sepolia.etherscan.io/tx/0x3435dbdf3ed5cdd5d790651f573996640aa76aabf20a45569f5361aeebac076b) and [finalized](https://sepolia.etherscan.io/tx/0xaa333441c995f43636372948e76419e4e19a61d687ab0f74075ef3bede04fb17) it: "door 2, picked by 1". The player won, checked their pick privately and [claimed](https://sepolia.etherscan.io/tx/0xd523a268616328f9a8e65be784cdd078762a751b438d8a3133c56175ff3dd3d3) the 0.003 ETH pot; the contract ended at 0. The two house picks lost and were never revealed |
| Quick match, live: 1 player + 2 house players | Sepolia, quick match, round 0 | The player [joined](https://sepolia.etherscan.io/tx/0xdd46a3457ed9801bc5462df85436096234d12c6167e3387d14eadc582d8c960c) alone and the keeper added house players [1](https://sepolia.etherscan.io/tx/0x2f86639b7095926163426a3dc54492956f55a5f6439a94ffdf3749c8e710d8bb) and [2](https://sepolia.etherscan.io/tx/0x5ad414470610a4a24034c0280d4a22724d9666ba7cc9b304419b5f3bca002c6f) at once, then [resolved](https://sepolia.etherscan.io/tx/0xcbe1f9b3ee1c5ec9eb05b686321e19d417121e65aa4ac392391270ffaa30c60f) and [finalized](https://sepolia.etherscan.io/tx/0x289b3f555881b93f928165a749c8d35798b9683d69dfa9d2a4b66ea8499cdb71) the round 36 seconds after the close: "door 2, picked by 1". A house player won and the keeper [claimed](https://sepolia.etherscan.io/tx/0xbe05b63da9ea570cf557108eda9dfc845113f89b59f9098b9e38f6c31d40a459) the 0.003 ETH pot; the player's pick was never revealed. The second house join offered a 2-wei tip and waited three blocks, landing 12 seconds before the close, so the keeper now tips at least 0.01 gwei |
| Quick match, live: everyone on one door | Sepolia, quick match, round 1 | With the new tip, both house joins ([1](https://sepolia.etherscan.io/tx/0x76d6e82ad00d2428089ec1609d74b92ea0b735086c47f4d7657a4c973ee78415), [2](https://sepolia.etherscan.io/tx/0xb93865c3a004036b863edb0a850aaf2f7bcf10cccd8ef474996d3500feb0771f)) landed in the block after the player's [join](https://sepolia.etherscan.io/tx/0x7c7f48c153a85036d68c6843406ab6050de043ecf087c9381d07c0ac77bbae87). [Resolve](https://sepolia.etherscan.io/tx/0x9c8693c1437a208bc3ae950e0c3469443a5489ba932f9811e63061cdd7fabe73) and [finalize](https://sepolia.etherscan.io/tx/0xd5733fa979c39f5640deb7b08a7c8f3a6d0b7294e43e191985accbfd4b0492f8): "door 1, picked by 3", so all three players won their 0.001 back. The player decrypted its pick privately and [claimed](https://sepolia.etherscan.io/tx/0x8b8a76c7fb1a09a97068e7cb640bdc0521a7f75ccc22d8b2dbe308e413472b62); the keeper claimed both house shares ([1](https://sepolia.etherscan.io/tx/0xd6035ed261e83852b4dcdbc5997553156c7590ac45fb4bae4ae5a55462e674f1), [2](https://sepolia.etherscan.io/tx/0xc9e3159b1b74188b68e16fef3396ee279b809706a9d4aa9df2f946b8f37d6698)). The table ended at 0 |
| Quick match from the browser: every step in the app | Sepolia, quick match, round 3 | A player [sealed a door](https://sepolia.etherscan.io/tx/0x04b64485de20d1ca8db3880f6eff52741abfaab61f8be24afa39386d07d8387e) in the app with MetaMask, and the keeper added house players [1](https://sepolia.etherscan.io/tx/0x8dace01e65dae90a08fca60a4499cb07eb3dc00bde5c14872eb5d40fbc4707e1) and [2](https://sepolia.etherscan.io/tx/0xf7f0b86a09745ae5454571e4cac89bf4ceef66c0710e9c7f032dcc10b0590e25). The player then took every remaining step with the app's buttons: [reveal](https://sepolia.etherscan.io/tx/0x059dd2fad239189c3f7da8e99f5a50c1ef02a73ccfac203620c9b5a0ba565751), [finish reveal](https://sepolia.etherscan.io/tx/0xd8faad5ea87873a589a3d7207d499cd0113a198ed6629225bbb569e6b0da164f) with the public decryption done in the browser ("door 2, picked by 1"), Check my door, the [claim request](https://sepolia.etherscan.io/tx/0x544749f280173c05677c2f530377dd4abb804614410d360f2ff9d97f25e63938) and the [claim](https://sepolia.etherscan.io/tx/0x37d39707c30441687260a20800f7a94468b7d771f511e87681dafc55ed5dedd7) of the 0.003 ETH pot. The house picks were never revealed. MetaMask sent the reveal, finish and claim request through its smart-account contract, so Etherscan lists them as `redeemDelegations` |
| Full round, 3 wallets: picks 3, 3, 5 | Sepolia, first deployment, round 2 | Joins [1](https://sepolia.etherscan.io/tx/0xc0a7b4635bf21e49ee71774f7d859c318cf770b2ce023cabb9d3e7b0b3298285) [2](https://sepolia.etherscan.io/tx/0xf7afe3092127b5b599d3c871b2d65a8d0e52c5823d40da2bae99bec36d0e1c6e) [3](https://sepolia.etherscan.io/tx/0xa154b71e81ce650d8e99f4f84010b270889ca2110081509efc80aa451a31a7f7), keeper [resolve](https://sepolia.etherscan.io/tx/0x97c12777256f94f789139c35eee0536c630aade78186ab25f731cea8571e9753) and [finalizeRound](https://sepolia.etherscan.io/tx/0xe65f3e793ccf50c9fc670bb19aaf9178ef20e861a19be35eb5bfaa889c98ef4e): "door 5, picked by 1". The winner decrypted its own pick privately, then [claimed](https://sepolia.etherscan.io/tx/0xa6dc26d7be9c0d44063bbb69594812f968f43a85caf832b1cc5cdc688983f502) the 0.003 ETH pot; the contract ended at 0. The two door-3 picks were never revealed |

## Repo layout

```
contracts/                         Hardhat project, started from Zama's fhevm-hardhat-template
  contracts/OddDoor.sol            the game
  contracts/test/ClaimAttacker.sol test-only contract that tries to re-enter claim and refund
  test/OddDoor.ts                  the 40 mock-mode tests
  deploy/deploy.ts                 the vault's deployment (ROUND_SECS, default 300)
  deploy/deployQuick.ts            the quick match's deployment (QUICK_ROUND_SECS, default 60)
  tasks/OddDoor.ts                 the odd:* command-line tasks
  deployments/sepolia/             both deployment records and the exact compiler input
app/                               Next.js app
  app/                             routes: / (lobby, both live tables, practice), /api/faucet and /preview (development only)
  components/App.tsx               lobby, menus, rulebook and sound toggle
  components/Game.tsx              a live table: wallet, encryption, reveal, Round chronicle, claims
  components/GameShell.tsx         the arena layout shared by live play and practice
  components/Practice.tsx          solo practice against simulated rivals
  components/Vault*.tsx            the 3D chamber, doors and pavement, and synthesized sound
  components/DoorScene.tsx         the original 3D scene, kept at /preview/legacy
  lib/                             contract addresses, ABI and settings
scripts/keeper.ts                  the keeper
scripts/faucet.ts                  the keeper's faucet: free test ETH for players who sign in, and its tests
deploy/                            Dockerfile, Compose file and notes for running the app and the keeper on a server
docs/PLAN.md                       the original design
reference/door-scene-prototype.html  the first 3D prototype
.github/workflows/ci.yml           CI
```

## Limits and what's next

Odd Door runs on a testnet and has not been audited. The privacy trade-offs are under [Known limits](#what-stays-hidden).

Next:
- Pay entries and winnings in a confidential ERC-7984 token, so even winners and amounts stay hidden.
- Continuous back-to-back rounds and more doors (the 3D scene already takes the door count as a parameter).
- An optional house fee.

## Built with

- Zama FHEVM: `@fhevm/solidity` 0.11.1, `@fhevm/hardhat-plugin` 0.4.2 and `@zama-fhe/relayer-sdk` 0.4.1 for the contracts; `@zama-fhe/sdk` and `@zama-fhe/react-sdk` 3.9.2 for the app.
- Solidity 0.8.27, Hardhat 2.28, hardhat-deploy 0.11, ethers 6.
- Next.js 16.5, React 19.3, wagmi 3.7, viem 2.58, three.js 0.187, React Three Fiber 9.8 and drei 10.7.
- `contracts/` started from Zama's [fhevm-hardhat-template](https://github.com/zama-ai/fhevm-hardhat-template) v0.4.1 and keeps its BSD 3-Clause Clear licence (`contracts/LICENSE`).
- Fonts: Cormorant Garamond, Alegreya SC, Cinzel, Figtree and Barlow Condensed, under the SIL Open Font License (licence files in `app/public/vault/fonts`).
