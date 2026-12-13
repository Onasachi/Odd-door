import type { Web3Auth } from "@web3auth/modal";
import { type EIP1193Provider, getAddress, numberToHex, SwitchChainError, UserRejectedRequestError } from "viem";
import { sepolia } from "viem/chains";
import { ChainNotConfiguredError, createConnector } from "wagmi";

/** The wagmi connector id for players who sign in with Google or email through Web3Auth. */
export const WEB3AUTH_CONNECTOR_ID = "web3auth";

const svg = (markup: string) => `data:image/svg+xml,${encodeURIComponent(markup)}`;
const ICON = svg(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#d9b76a" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3.5 7 8.5 6 8.5-6"/></svg>',
);
const ETH_LOGO = svg(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><path fill="#627eea" d="M16 3 8 16.4l8 4.7 8-4.7z"/><path fill="#8ea2f2" d="m8 18 8 11 8-11-8 4.7z"/></svg>',
);

type StorageItem = { "web3auth.connected": true };
type Web3AuthProperties = {
  /** The player's Web3Auth identity token, a signed JWT: it proves to the game's faucet which wallet is theirs. */
  getIdToken(): Promise<string>;
};

type Web3AuthParameters = {
  /** The project's client id from the MetaMask developer dashboard (Embedded Wallets). Public by design. */
  clientId: string;
  /** "sapphire_devnet" or "sapphire_mainnet": the dashboard project's environment. */
  network: string;
  rpcUrl: string;
};

/**
 * Sign in with Google, email and the other methods turned on in the Web3Auth (MetaMask Embedded Wallets)
 * dashboard, for a wallet that lives in the page: no browser extension needed.
 *
 * The SDK is large, so it loads on first use only: when the player picks this option, or when a sign-in
 * from an earlier visit is being restored. Everyone else never downloads it.
 */
export function web3Auth({ clientId, network, rpcUrl }: Web3AuthParameters) {
  let sdk: Promise<Web3Auth> | undefined;
  let attached: { ethereum: EIP1193Provider; web3auth: Web3Auth; accountsChanged: (accounts: string[]) => void; chainChanged: (chainId: string) => void; ended: () => void } | undefined;

  function load() {
    sdk ??= (async () => {
      const { CHAIN_NAMESPACES, CONFIRMATION_STRATEGY, WALLET_CONNECTORS, Web3Auth, WEB3AUTH_NETWORK } = await import("@web3auth/modal");
      const chainId = numberToHex(sepolia.id);
      const web3auth = new Web3Auth({
        clientId,
        web3AuthNetwork: network === WEB3AUTH_NETWORK.SAPPHIRE_MAINNET ? WEB3AUTH_NETWORK.SAPPHIRE_MAINNET : WEB3AUTH_NETWORK.SAPPHIRE_DEVNET,
        chains: [{
          chainNamespace: CHAIN_NAMESPACES.EIP155,
          chainId,
          rpcTarget: rpcUrl,
          displayName: "Sepolia",
          blockExplorerUrl: "https://sepolia.etherscan.io",
          ticker: "ETH",
          tickerName: "Sepolia Ether",
          logo: ETH_LOGO,
          decimals: 18,
          isTestnet: true,
        }],
        defaultChainId: chainId,
        // Browser wallets are already offered by the game's own wallet list.
        multiInjectedProviderDiscovery: false,
        // A modalConfig replaces the SDK's default one, which must name the auth (sign-in) connector.
        // MetaMask stays out of this window: the game's own wallet list offers it.
        modalConfig: {
          hideWalletDiscovery: true,
          connectors: {
            [WALLET_CONNECTORS.AUTH]: { label: "Auth", showOnModal: true },
            [WALLET_CONNECTORS.METAMASK]: { label: "MetaMask", showOnModal: false },
          },
        },
        uiConfig: { appName: "Odd Door", mode: "dark", defaultLanguage: "en", primaryButton: "socialLogin", displayErrorsOnModal: true },
        // Every entry, claim and signature is shown to the player before it is signed.
        // (loginMode is required by the type; the SDK sets "plugin" itself.)
        walletServicesConfig: { confirmationStrategy: CONFIRMATION_STRATEGY.MODAL, loginMode: "plugin", whiteLabel: { showWidgetButton: false } },
        disableAnalytics: true,
      });
      await web3auth.init();
      return web3auth;
    })().catch((error: unknown) => {
      sdk = undefined;
      throw error;
    });
    return sdk;
  }

  const connected = (web3auth: Web3Auth) =>
    web3auth.connected ? ((web3auth.connection?.ethereumProvider ?? undefined) as unknown as EIP1193Provider | undefined) : undefined;

  function release() {
    if (!attached) return;
    attached.ethereum.removeListener("accountsChanged", attached.accountsChanged);
    attached.ethereum.removeListener("chainChanged", attached.chainChanged);
    attached.web3auth.removeListener("disconnected", attached.ended);
    attached = undefined;
  }

  return createConnector<EIP1193Provider | undefined, Web3AuthProperties, StorageItem>((config) => ({
    id: WEB3AUTH_CONNECTOR_ID,
    name: "Google or email",
    type: "web3auth",
    icon: ICON,

    async connect({ chainId, isReconnecting, withCapabilities } = {}) {
      let web3auth: Web3Auth;
      try {
        web3auth = await load();
        // Opens the sign-in window, or returns at once when a sign-in is still live.
        if (!isReconnecting) await web3auth.connect();
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (/closed the modal|popup.*closed|user closed/i.test(message)) throw new UserRejectedRequestError(error as Error);
        throw error;
      }
      const ethereum = connected(web3auth);
      if (!ethereum) throw new Error("Sign-in finished without a wallet. Try again.");

      const accounts = (await ethereum.request({ method: "eth_accounts" })).map((account) => getAddress(account));
      let currentChainId = Number(await ethereum.request({ method: "eth_chainId" }));
      if (chainId && chainId !== currentChainId && this.switchChain) {
        currentChainId = (await this.switchChain({ chainId }).catch(() => ({ id: currentChainId }))).id;
      }

      if (attached?.ethereum !== ethereum) {
        release();
        attached = {
          ethereum,
          web3auth,
          accountsChanged: this.onAccountsChanged.bind(this),
          chainChanged: this.onChainChanged.bind(this),
          ended: () => void this.onDisconnect(),
        };
        ethereum.on("accountsChanged", attached.accountsChanged);
        ethereum.on("chainChanged", attached.chainChanged);
        web3auth.on("disconnected", attached.ended);
      }
      await config.storage?.setItem("web3auth.connected", true);
      return {
        accounts: (withCapabilities ? accounts.map((address) => ({ address, capabilities: {} })) : accounts) as never,
        chainId: currentChainId,
      };
    },

    async disconnect() {
      release();
      await config.storage?.removeItem("web3auth.connected");
      const web3auth = await sdk?.catch(() => undefined);
      if (web3auth?.connected) await web3auth.logout().catch(() => undefined);
    },

    async getAccounts() {
      const ethereum = await this.getProvider();
      if (!ethereum) return [];
      return (await ethereum.request({ method: "eth_accounts" })).map((account) => getAddress(account));
    },

    async getChainId() {
      const ethereum = await this.getProvider();
      if (!ethereum) return config.chains[0].id;
      return Number(await ethereum.request({ method: "eth_chainId" }));
    },

    async getProvider() {
      if (!sdk) {
        if (typeof window === "undefined") return undefined;
        // On page load, start the SDK only to restore a sign-in from an earlier visit.
        if (!(await config.storage?.getItem("web3auth.connected"))) return undefined;
      }
      try {
        const ethereum = connected(await load());
        // An expired sign-in: stop loading the SDK on every visit.
        if (!ethereum) await config.storage?.removeItem("web3auth.connected");
        return ethereum;
      } catch {
        return undefined;
      }
    },

    async isAuthorized() {
      return Boolean(await this.getProvider());
    },

    async getIdToken() {
      const web3auth = await load();
      if (!web3auth.connected) throw new Error("Not signed in");
      const { idToken } = await web3auth.getAuthTokenInfo();
      if (!idToken) throw new Error("Web3Auth gave no identity token");
      return idToken;
    },

    async switchChain({ chainId }) {
      const chain = config.chains.find((option) => option.id === chainId);
      if (!chain) throw new SwitchChainError(new ChainNotConfiguredError());
      try {
        await (await load()).switchChain({ chainId: numberToHex(chainId) });
      } catch (error) {
        throw new SwitchChainError(error as Error);
      }
      config.emitter.emit("change", { chainId });
      return chain;
    },

    onAccountsChanged(accounts) {
      if (accounts.length === 0) void this.onDisconnect();
      else config.emitter.emit("change", { accounts: accounts.map((account) => getAddress(account)) });
    },

    onChainChanged(chain) {
      config.emitter.emit("change", { chainId: Number(chain) });
    },

    async onDisconnect() {
      release();
      config.emitter.emit("disconnect");
      await config.storage?.removeItem("web3auth.connected");
    },
  }));
}

/** The identity token of a player signed in with Google or email (the connector above). */
export function web3AuthIdToken(connector: unknown): Promise<string> {
  const signedIn = connector as (Partial<Web3AuthProperties> & { id?: string }) | undefined;
  if (signedIn?.id !== WEB3AUTH_CONNECTOR_ID || !signedIn.getIdToken) {
    return Promise.reject(new Error("Not signed in with Google or email"));
  }
  return signedIn.getIdToken();
}
