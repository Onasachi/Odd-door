# Odd Door

A minority game for Zama Developer Program Season 5 (Confidential Gaming). Players each pay a fixed entry and secretly pick one of five doors. The least-picked door that has at least one pick wins, and everyone on it splits the pot. Picks and per-door tallies stay encrypted with Zama FHE; only the winning door and its count are ever revealed.

**Deadline:** submit Monday 14 December 2026 (hard cutoff 23:59 AOE = Tuesday 15 December 12:59 Lagos).

## Read first

- `docs/PLAN.md` is the source of truth: rules, edge cases, what stays hidden, contract design, frontend flow, schedule, tests, cut list, demo plan.
- `reference/door-scene-prototype.html` is the approved look and behaviour of the 3D round screen, written in plain three.js with a simulated round. Open it in a browser. Port it; do not ship it as is.

## Repo layout to create

```
contracts/   Hardhat project cloned from Zama's fhevm-hardhat-template (OddDoor.sol, tests, deploy)
app/         Next.js + wagmi + viem + React Three Fiber + Zama SDK
scripts/     keeper script (resolve -> publicDecrypt -> finalizeRound)
```

Git remote is GitHub: github.com/Onasachi/Odd-door (moved from the Bitbucket plan on 12 Dec 2026). Commit each step separately and push every commit.

## Build order

1. Clone `fhevm-hardhat-template` into `contracts/`, run its example tests.
2. `OddDoor.sol`: `join`, `resolve`, `finalizeRound` (PLAN 4.3 to 4.6), with mock-mode tests.
3. `requestClaim`, `claim`, `refund`, reentrancy guard, dust rollover, tests (full list in PLAN section 7).
4. Deploy to Sepolia, verify, measure HCU for one real join and one resolve.
5. `app/`: wallet connect, round screen, sealed pick, reveal, "Check my door", claim flow.
6. Port the prototype to `<DoorScene doors={5} />` in React Three Fiber, driven by real contract state. Keep the 2D card fallback.
7. Keeper script, README, full 5-wallet round on Sepolia.

## Rules that must hold

- Individual picks and the five tallies are never made publicly decryptable. Only `winDoor`, `winCount`, and a claimant's own `isWinner` are.
- `FHE.checkSignatures` does not stop replays: `finalizeRound` and `claim` need `settled` / `claimed` flags, and the handle order must match the decrypt call.
- Every `join` does identical FHE work whatever door is picked. An out-of-range pick matches no door.
- Payouts are pull-based, checks-effects-interactions, with a reentrancy guard.
- The UI never shows tallies, and never triggers the user-decrypt signature on page load, only from a tap.
- The 3D scene uses primitives only: no model files, no textures loaded from disk, DPR capped at 2, orbs as one instanced mesh.

## Verify, don't assume

The code in PLAN.md is a design sketch written from Zama's docs on 12 December 2026. Before relying on any name, check it against the installed versions of `@fhevm/solidity`, `@zama-fhe/sdk` and `@zama-fhe/react-sdk`: `FHE.fromExternal`, `FHE.randEuint8` with a bound, `FHE.makePubliclyDecryptable`, `FHE.checkSignatures`, `ZamaEthereumConfig`, `publicDecrypt`. HCU figures are estimates.

## If time runs short

Follow the cut list in PLAN section 7. Never cut encrypted picks, hidden tallies, or the single-door reveal.

## Not for Claude to do

The 3-minute video and voice must be recorded by the human (Season 5 rejects AI-generated video or voice). Sepolia private keys and RPC keys go in `.env`, never in the repo.
