import type { Address } from "viem";

/** OddDoor on Sepolia (contracts/deployments/sepolia/OddDoor.json). */
export const ODDDOOR_ADDRESS = (process.env.NEXT_PUBLIC_ODDDOOR_ADDRESS ??
  "0x4bb38063677DD1cd72f5f372e0E5c00Ab52E2241") as Address;

export const SEPOLIA_RPC_URL =
  process.env.NEXT_PUBLIC_SEPOLIA_RPC_URL ?? "https://ethereum-sepolia-rpc.publicnode.com";

export const DOORS = 5;
export const EXPLORER = "https://sepolia.etherscan.io";

/** Round status, as in OddDoor.Status. */
export const Status = { Open: 0, Resolving: 1, Settled: 2, Cancelled: 3 } as const;

/** One colour per door, same palette as the approved prototype. */
export const DOOR_COLORS = ["#e4572e", "#f2b134", "#3fa796", "#4c7bd9", "#b565d8", "#e87ea1", "#8fc24a", "#f28c38", "#52c3d6"];

export const VAULT_OAK_STAINS = ["#75483a", "#365c60", "#736044", "#4e5d3d", "#5a4763"] as const;
