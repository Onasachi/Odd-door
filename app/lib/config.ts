import type { Address } from "viem";

/** OddDoor on Sepolia (contracts/deployments/sepolia/OddDoor.json). */
export const ODDDOOR_ADDRESS = (process.env.NEXT_PUBLIC_ODDDOOR_ADDRESS ??
  "0x4bb38063677DD1cd72f5f372e0E5c00Ab52E2241") as Address;

/** The same contract with 1-minute rounds, for the quick match (contracts/deployments/sepolia/OddDoorQuick.json). */
export const QUICK_ADDRESS = (process.env.NEXT_PUBLIC_QUICK_ADDRESS ??
  "0x366473f3C822EF83EA34F616398085515c22f57D") as Address;

/** The live tables: the 5-minute vault, and the quick match that house players join as soon as you seal. */
export type LiveTableId = "vault" | "quick";
export const LIVE_TABLES: Record<LiveTableId, { address: Address; name: string }> = {
  vault: { address: ODDDOOR_ADDRESS, name: "Live vault" },
  quick: { address: QUICK_ADDRESS, name: "Quick match" },
};

export const SEPOLIA_RPC_URL =
  process.env.NEXT_PUBLIC_SEPOLIA_RPC_URL ?? "https://ethereum-sepolia-rpc.publicnode.com";

/**
 * Web3Auth (MetaMask Embedded Wallets) project, so players can sign in with Google or email instead of a
 * browser wallet. The client id is public: it ships to every browser, and the project's domain allowlist
 * decides where it works. Set NEXT_PUBLIC_WEB3AUTH_CLIENT_ID to "" to turn sign-in off.
 */
export const WEB3AUTH_CLIENT_ID = process.env.NEXT_PUBLIC_WEB3AUTH_CLIENT_ID ??
  "BDki-fjftPnhju1UGWUFA0LaMo2g1zFpnXbTTe-BiCJ12VHP29S8ZtB4BvS11tj3bzoMtpshXnd77rijRmcOa_M";
/** The dashboard project's environment: "sapphire_devnet" or "sapphire_mainnet". */
export const WEB3AUTH_NETWORK = process.env.NEXT_PUBLIC_WEB3AUTH_NETWORK ?? "sapphire_devnet";

export const DOORS = 5;
export const EXPLORER = "https://sepolia.etherscan.io";

/** Round status, as in OddDoor.Status. */
export const Status = { Open: 0, Resolving: 1, Settled: 2, Cancelled: 3 } as const;

/** One colour per door, same palette as the approved prototype. */
export const DOOR_COLORS = ["#e4572e", "#f2b134", "#3fa796", "#4c7bd9", "#b565d8", "#e87ea1", "#8fc24a", "#f28c38", "#52c3d6"];

export const VAULT_OAK_STAINS = ["#75483a", "#365c60", "#736044", "#4e5d3d", "#5a4763"] as const;
