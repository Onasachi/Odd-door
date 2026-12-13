# Running Odd Door on a server

Two containers: the **app** (`next start` on port 3000) and the **keeper** (`scripts/keeper.ts`). A proxy on the
same server serves the app over HTTPS; the keeper needs no incoming connections at all.

## Build

From the repo root (each image builds the code it runs: the app with `npm run build`, the keeper with
`hardhat compile`):

```sh
docker build -f deploy/Dockerfile --target app    -t odddoor-app .
docker build -f deploy/Dockerfile --target keeper -t odddoor-keeper .
```

On a small server, build with a memory-limited builder so the build cannot starve what already runs there:

```sh
docker buildx create --name small --driver docker-container --driver-opt memory=1200m --driver-opt memory-swap=2400m
docker buildx build --builder small --load -f deploy/Dockerfile --target app -t odddoor-app .
```

## Configure

`deploy/keeper.env`, readable only by root (`chmod 600`), never committed:

```sh
DEPLOYER_KEY=0x...        # pays for the keeper's transactions
HOUSE_KEYS=0x...,0x...    # the house wallets; empty turns house players off
# SEPOLIA_RPC_URL=...     # optional, as in contracts/.env
```

The other keeper settings (`HOUSE_JOIN_SECS`, `ODDDOOR_ADDRESS`, `KEEPER_POLL_MS`, `KEEPER_TICK_TIMEOUT_MS`) are
described in the main README. The app is built with the Sepolia addresses in `app/`; set the
`NEXT_PUBLIC_*` variables at build time to point it elsewhere.

`deploy/docker-compose.yml` puts the app on the external network `neighbours` (override with `PROXY_NETWORK`),
where the proxy reaches it as `odddoor:3000`. A Caddy site for it:

```
odddoor.example.com {
	header Strict-Transport-Security "max-age=31536000"
	header -Server
	reverse_proxy odddoor:3000
}
```

## Start

```sh
cd deploy
docker compose up -d odddoor     # the app
docker compose up -d keeper      # only once no other keeper runs
docker compose logs -f keeper
```

**Run one keeper at a time.** Two keepers would send transactions from the same wallets and get in each other's way.
The keeper keeps the house players' picks in memory: stop it between rounds, or collect an earlier house win
afterwards with `odd:claim` / `odd:refund` from that wallet.
