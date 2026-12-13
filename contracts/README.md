# Odd Door: contracts

The Hardhat project behind [Odd Door](../README.md), a confidential minority game on Sepolia built with Zama's FHEVM. The rules, what stays hidden, the design, the measured HCU and every live round are in the [main README](../README.md).

> **This project is not audited, endorsed or operated by Zama. Use at your own risk.**

## What's here

| Path | What it is |
| --- | --- |
| [`contracts/OddDoor.sol`](contracts/OddDoor.sol) | The game: encrypted `join`, `resolve`, `finalizeRound` with a KMS decryption proof, then `requestClaim` and `claim`, or `refund` for a cancelled round. See [Contract reference](../README.md#contract-reference) |
| [`test/OddDoor.ts`](test/OddDoor.ts) | The 40 Odd Door tests in FHE mock mode: rules, privacy, proofs, replays, payouts, dust, reentrancy and HCU |
| [`contracts/test/ClaimAttacker.sol`](contracts/test/ClaimAttacker.sol) | A test contract that re-enters `claim` and `refund` when it is paid |
| [`deploy/`](deploy) | Deploys the vault (5-minute rounds) and the quick match (1-minute rounds) |
| [`tasks/OddDoor.ts`](tasks/OddDoor.ts) | Command-line tasks: `odd:status`, `odd:join`, `odd:round`, `odd:resolve`, `odd:mypick`, `odd:claim`, `odd:refund` |
| [`deployments/sepolia/`](deployments/sepolia) | The Sepolia deployment records, with the exact compiler input |
| `FHECounter.sol`, with its tests and tasks | The example contract from Zama's fhevm-hardhat-template, which this folder started from |

## Run the tests

```bash
npm ci
npx hardhat test    # 43 passing: the 40 Odd Door tests, plus 3 for the template's example
```

To deploy, use the command-line tasks or set the environment variables, see [Run it yourself](../README.md#run-it-yourself).

## On Sepolia

| Contract | Address |
| --- | --- |
| Vault: 5-minute rounds | [`0x4bb38063677DD1cd72f5f372e0E5c00Ab52E2241`](https://sepolia.etherscan.io/address/0x4bb38063677DD1cd72f5f372e0E5c00Ab52E2241) |
| Quick match: 1-minute rounds | [`0x366473f3C822EF83EA34F616398085515c22f57D`](https://sepolia.etherscan.io/address/0x366473f3C822EF83EA34F616398085515c22f57D) |

Both are verified on Sourcify. This folder started as Zama's [fhevm-hardhat-template](https://github.com/zama-ai/fhevm-hardhat-template).
