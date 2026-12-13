"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ZamaProvider } from "@zama-fhe/react-sdk";
import { createConfig as createZamaConfig } from "@zama-fhe/react-sdk/wagmi";
import { sepolia as sepoliaFhe, type FheChain } from "@zama-fhe/sdk/chains";
import { web } from "@zama-fhe/sdk/web";
import { useState, type ReactNode } from "react";
import { http } from "viem";
import { sepolia } from "viem/chains";
import { createConfig, WagmiProvider } from "wagmi";
import { injected } from "wagmi/connectors";
import { SEPOLIA_RPC_URL, WEB3AUTH_CLIENT_ID, WEB3AUTH_NETWORK } from "@/lib/config";
import { web3Auth } from "@/lib/web3auth";

export const wagmiConfig = createConfig({
  chains: [sepolia],
  // Players sign in with Google or email (Web3Auth). Browser wallet extensions are left out: MetaMask's
  // site scanner flags the game's new addresses, so connecting MetaMask showed a phishing warning.
  // Without a Web3Auth client ID, the app falls back to browser wallets.
  connectors: WEB3AUTH_CLIENT_ID
    ? [web3Auth({ clientId: WEB3AUTH_CLIENT_ID, network: WEB3AUTH_NETWORK, rpcUrl: SEPOLIA_RPC_URL })]
    : [injected()],
  multiInjectedProviderDiscovery: !WEB3AUTH_CLIENT_ID,
  transports: { [sepolia.id]: http(SEPOLIA_RPC_URL) },
  // Defer store hydration until after render when switching game modes.
  ssr: true,
});

const fheChain = { ...sepoliaFhe, network: SEPOLIA_RPC_URL } as const satisfies FheChain;

export default function Providers({ children }: { children: ReactNode }) {
  const [queryClient] = useState(() => new QueryClient());
  const [zamaConfig] = useState(() =>
    createZamaConfig({ chains: [fheChain], wagmiConfig, relayers: { [fheChain.id]: web() } }),
  );
  return (
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        <ZamaProvider config={zamaConfig}>{children}</ZamaProvider>
      </QueryClientProvider>
    </WagmiProvider>
  );
}
