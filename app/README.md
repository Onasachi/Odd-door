# Odd Door: app

The web app for [Odd Door](../README.md), live at [odddoor.vercel.app](https://odddoor.vercel.app). It's built with Next.js, wagmi and viem, Zama's React SDK for encryption and decryption, React Three Fiber for the 3D vault, and Web3Auth for signing in with Google or email.

> **This project is not audited, endorsed or operated by Zama. Use at your own risk.**

## What's here

| Path | What it is |
| --- | --- |
| [`components/Game.tsx`](components/Game.tsx) | A live table: encrypts the pick in the browser and joins, then the reveal, **Check my door** (private decryption of your own pick) and the claim, with `@zama-fhe/react-sdk` |
| [`components/Providers.tsx`](components/Providers.tsx) | wagmi, the Zama SDK on Sepolia, and sign-in with Google or email |
| [`components/DoorScene.tsx`](components/DoorScene.tsx) and the `Vault*` components | The 3D vault |
| [`components/DoorCards.tsx`](components/DoorCards.tsx) | The door picker; without WebGL it becomes the flat 2D doors |
| [`components/Practice.tsx`](components/Practice.tsx) | Practice mode, with no wallet |
| [`app/api/faucet/route.ts`](app/api/faucet/route.ts) | Passes a signed-in player's request for test ETH to the keeper's faucet |
| [`lib/`](lib) | Contract addresses and ABI, the faucet client and the Web3Auth connector |

## Run it

```bash
npm ci
npm run dev        # http://localhost:3000
npm run build
```

The environment variables are optional, because the defaults are the live contracts. They're listed under [The app](../README.md#the-app) in the main README.
