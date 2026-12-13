/**
 * The Odd Door faucet: free Sepolia ETH for players who sign in with Google or email.
 *
 * Signing in (Web3Auth) gives a player a new, empty wallet. The app sends the player's Web3Auth
 * identity token here, through app/app/api/faucet/route.ts on the keeper's server. The faucet checks
 * the token and queues a transfer from the keeper's wallet. The keeper sends queued transfers one at a
 * time between its own transactions (scripts/keeper.ts), so they never compete for its nonces.
 *
 * The token is a JWT that Web3Auth signs with ES256 (issuer https://api-auth.web3auth.io, keys at
 * /jwks). It counts only if its audience is the app's client ID, and the faucet pays the address of the
 * public key in its `wallets` claim: a token can only ever fund its own player's wallet.
 *
 * Limits: one transfer per wallet per 24 hours, only to a wallet holding less than `below`, at most
 * `daily` transfers per 24 hours in all, and never leaving less than `reserve` in the keeper's wallet,
 * which pays for the keeper's own transactions. The record is kept in memory: after a restart, the
 * balance check alone stops a wallet that still holds its test ETH from being paid again.
 *
 * No imports beyond Node: the keeper passes in its wallet and ethers' helpers, and the tests
 * (scripts/faucet.test.ts) pass in fakes.
 */
import { createPublicKey, verify } from "node:crypto";
import type { JsonWebKey, KeyObject } from "node:crypto";
import { createServer } from "node:http";
import type { Server } from "node:http";

export const ISSUER = "https://api-auth.web3auth.io";
const DAY_MS = 24 * 60 * 60_000;
/** For this long after a transfer, the faucet answers "sent" while the player's balance catches up. */
const SETTLE_MS = 3 * 60_000;
/** Web3Auth's keys are fetched again, for a token signed with an unknown key, at most this often. */
const KEYS_MS = 30_000;
/** A "the faucet is low" line in the log at most this often. */
const WARN_MS = 10 * 60_000;
const MAX_BODY = 16_384;

export type FaucetStatus =
  | "queued"
  | "sending"
  | "sent"
  | "enough"
  | "limited"
  | "empty"
  | "error";
export type FaucetReply = {
  status: FaucetStatus;
  /** ETH per transfer, e.g. "0.005". */
  amount?: string;
  hash?: string;
  /** When this wallet, or anyone if the daily limit is reached, can be paid again (ms since 1970). */
  next?: number;
  /** For the player, when the faucet will not pay. */
  message?: string;
};
export type FaucetAnswer = { code: number; reply: FaucetReply };

export type FaucetOptions = {
  /** The app's Web3Auth client ID: the audience a token must have. */
  clientId: string;
  /** Wei sent to each player. */
  amount: bigint;
  /** Only a wallet holding less than this many wei is paid. */
  below: bigint;
  /** The faucet never leaves the keeper's wallet with less than this many wei. */
  reserve: bigint;
  /** Transfers per rolling 24 hours, in all. */
  daily: number;
  /** The keeper's address: the transfers come from it. */
  from: string;
  /** The address of a secp256k1 public key, given as 0x-prefixed hex (compressed or not). */
  computeAddress: (publicKey: string) => string;
  getBalance: (address: string) => Promise<bigint>;
  /** Sends `value` wei from the keeper's wallet: calls onHash once broadcast, resolves once mined. */
  send: (
    to: string,
    value: bigint,
    onHash: (hash: string) => void,
  ) => Promise<void>;
  log: (...a: unknown[]) => void;
  now?: () => number;
  fetchKeys?: () => Promise<{ keys: JsonWebKey[] }>;
};

type Drip = {
  address: string;
  state: "queued" | "sending" | "sent";
  /** When it was queued, then when it was sent. */
  at: number;
  hash?: string;
};

type Claims = {
  iss?: unknown;
  aud?: unknown;
  exp?: unknown;
  wallets?: unknown;
};
type ClaimedWallet = { type?: unknown; curve?: unknown; public_key?: unknown };

/** A request the faucet turns down, with the answer for the player. */
class Refusal extends Error {
  answer: FaucetAnswer;
  constructor(code: number, reply: FaucetReply) {
    super(reply.message ?? reply.status);
    this.answer = { code, reply };
  }
}

/** Wei as a decimal string of ETH: 5000000000000000n -> "0.005". */
export function formatEth(wei: bigint) {
  const whole = wei / 10n ** 18n;
  const fraction = (wei % 10n ** 18n)
    .toString()
    .padStart(18, "0")
    .replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : `${whole}`;
}

const SIGN_IN_AGAIN =
  "Sign out and sign in again, and the game will send you test ETH.";
const PUBLIC_KEY = /^(0x)?([0-9a-f]{66}|[0-9a-f]{130})$/i;
const firstLine = (e: unknown) =>
  String((e as Error)?.message ?? e).split("\n")[0];

export function createFaucet(o: FaucetOptions) {
  const now = o.now ?? Date.now;
  const fetchKeys =
    o.fetchKeys ??
    (async () => {
      const response = await fetch(`${ISSUER}/jwks`, {
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok)
        throw new Error(`Web3Auth keys: HTTP ${response.status}`);
      return (await response.json()) as { keys: JsonWebKey[] };
    });
  const amount = formatEth(o.amount);
  const keys = new Map<string, KeyObject>();
  let keysAt = -Infinity;
  let loadingKeys: Promise<void> | undefined;
  let warnedAt = -Infinity;
  /** Transfers of the last 24 hours, queued or sent, by lower-case address. */
  const drips = new Map<string, Drip>();
  const queue: string[] = [];
  let gate: Promise<unknown> = Promise.resolve();

  /** Runs one decision at a time, so two requests for one wallet cannot both queue a transfer. */
  function exclusive<T>(task: () => Promise<T>): Promise<T> {
    const run = gate.then(task, task);
    gate = run.catch(() => undefined);
    return run;
  }

  /** Web3Auth's key with this id. Requests that arrive during a fetch of the keys wait for it. */
  async function keyFor(kid: string) {
    if (!keys.has(kid)) {
      if (!loadingKeys && now() - keysAt >= KEYS_MS) {
        keysAt = now();
        loadingKeys = (async () => {
          const { keys: list } = await fetchKeys();
          keys.clear();
          for (const jwk of list) {
            if (typeof jwk.kid === "string" && jwk.kty === "EC")
              keys.set(jwk.kid, createPublicKey({ key: jwk, format: "jwk" }));
          }
        })().finally(() => {
          loadingKeys = undefined;
        });
      }
      if (loadingKeys) await loadingKeys;
    }
    return keys.get(kid);
  }

  /** The address that a valid Web3Auth token for this app proves its holder owns. */
  async function owner(token: unknown): Promise<string> {
    const invalid = new Refusal(401, {
      status: "error",
      message: `The game couldn't check your sign-in. ${SIGN_IN_AGAIN}`,
    });
    if (typeof token !== "string" || token.length > MAX_BODY) throw invalid;
    const parts = token.split(".");
    if (parts.length !== 3) throw invalid;
    const [h, p, s] = parts;
    let header: { alg?: unknown; kid?: unknown };
    let claims: Claims;
    try {
      header = JSON.parse(Buffer.from(h, "base64url").toString("utf8"));
      claims = JSON.parse(Buffer.from(p, "base64url").toString("utf8"));
    } catch {
      throw invalid;
    }
    if (header?.alg !== "ES256" || typeof header.kid !== "string")
      throw invalid;
    let key: KeyObject | undefined;
    try {
      key = await keyFor(header.kid);
    } catch (e) {
      o.log(`could not load Web3Auth's keys: ${firstLine(e)}`);
      throw new Refusal(503, {
        status: "error",
        message:
          "The game couldn't check your sign-in just now. Try again in a minute.",
      });
    }
    const signed =
      key !== undefined &&
      verify(
        "sha256",
        Buffer.from(`${h}.${p}`),
        { key, dsaEncoding: "ieee-p1363" },
        Buffer.from(s, "base64url"),
      );
    if (!signed) throw invalid;
    const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (claims.iss !== ISSUER || !audience.includes(o.clientId)) throw invalid;
    if (typeof claims.exp !== "number" || claims.exp * 1000 <= now())
      throw new Refusal(401, {
        status: "error",
        message: `Your sign-in has expired. ${SIGN_IN_AGAIN}`,
      });
    const wallets: ClaimedWallet[] = Array.isArray(claims.wallets)
      ? claims.wallets
      : [];
    const wallet = wallets.find(
      (w) =>
        w?.type === "web3auth_app_key" &&
        w.curve === "secp256k1" &&
        typeof w.public_key === "string" &&
        PUBLIC_KEY.test(w.public_key),
    );
    if (!wallet) throw invalid;
    return o.computeAddress(
      `0x${(wallet.public_key as string).replace(/^0x/i, "")}`,
    );
  }

  function forgetOld() {
    for (const [id, drip] of drips) {
      if (drip.state === "sent" && now() - drip.at >= DAY_MS) drips.delete(id);
    }
  }

  function lowFunds(funds: bigint) {
    if (now() - warnedAt < WARN_MS) return;
    warnedAt = now();
    o.log(
      `the keeper's wallet ${o.from} holds ${formatEth(funds)} ETH: send it Sepolia ETH to keep the faucet going (it keeps ${formatEth(o.reserve)} ETH for the keeper)`,
    );
  }

  async function decide(address: string): Promise<FaucetAnswer> {
    const id = address.toLowerCase();
    forgetOld();
    const balance = await o.getBalance(address);
    const drip = drips.get(id);
    if (drip && drip.state !== "sent")
      return { code: 202, reply: { status: drip.state, amount } };
    if (balance >= o.below) return { code: 200, reply: { status: "enough" } };
    if (drip) {
      if (now() - drip.at < SETTLE_MS)
        return {
          code: 200,
          reply: { status: "sent", amount, hash: drip.hash },
        };
      return {
        code: 429,
        reply: {
          status: "limited",
          next: drip.at + DAY_MS,
          message: "This wallet has had its free test ETH for today.",
        },
      };
    }
    if (drips.size >= o.daily) {
      const oldest = Math.min(...[...drips.values()].map((d) => d.at));
      return {
        code: 429,
        reply: {
          status: "limited",
          next: oldest + DAY_MS,
          message: "The game has given out all of today's free test ETH.",
        },
      };
    }
    // Only decide() adds transfers and it runs one at a time, so none for this wallet appears
    // while the keeper's balance is read.
    const pending = [...drips.values()].filter(
      (d) => d.state !== "sent",
    ).length;
    const funds = await o.getBalance(o.from);
    if (funds - o.amount * BigInt(pending + 1) < o.reserve) {
      lowFunds(funds);
      return {
        code: 503,
        reply: {
          status: "empty",
          message: "The game's faucet is out of test ETH for now.",
        },
      };
    }
    drips.set(id, { address, state: "queued", at: now() });
    queue.push(id);
    o.log(`queued ${amount} ETH for ${address}`);
    return { code: 202, reply: { status: "queued", amount } };
  }

  /** Answers a request from the app: { idToken, address }. */
  async function request(body: unknown): Promise<FaucetAnswer> {
    try {
      const { idToken, address: claimed } = (
        body && typeof body === "object" ? body : {}
      ) as { idToken?: unknown; address?: unknown };
      const address = await owner(idToken);
      if (
        typeof claimed === "string" &&
        claimed.toLowerCase() !== address.toLowerCase()
      )
        throw new Refusal(403, {
          status: "error",
          message: `This sign-in is for a different wallet. ${SIGN_IN_AGAIN}`,
        });
      return await exclusive(() => decide(address));
    } catch (e) {
      if (e instanceof Refusal) return e.answer;
      throw e;
    }
  }

  /**
   * Sends the oldest queued transfer, if any, and waits until it is mined. The keeper calls this
   * between its own transactions. Returns true when it did something.
   */
  async function next(): Promise<boolean> {
    let id: string | undefined;
    let drip: Drip | undefined;
    while (!drip && (id = queue.shift()) !== undefined) {
      const found = drips.get(id);
      if (found?.state === "queued") drip = found;
    }
    if (!drip || id === undefined) return false;
    const queued = drip;
    queued.state = "sending";
    try {
      const [balance, funds] = await Promise.all([
        o.getBalance(queued.address),
        o.getBalance(o.from),
      ]);
      if (balance >= o.below) {
        drips.delete(id);
        o.log(
          `${queued.address} already holds ${formatEth(balance)} ETH, nothing sent`,
        );
        return true;
      }
      if (funds - o.amount < o.reserve) {
        drips.delete(id);
        lowFunds(funds);
        return true;
      }
      await o.send(queued.address, o.amount, (hash) => {
        queued.hash = hash;
      });
      o.log(`sent ${amount} ETH to ${queued.address}: ${queued.hash}`);
    } catch (e) {
      if (!queued.hash) {
        // Never broadcast: forget it, so the player's next request can queue it again.
        drips.delete(id);
        o.log(`could not send to ${queued.address}: ${firstLine(e)}`);
        return true;
      }
      o.log(
        `sent ${amount} ETH to ${queued.address} as ${queued.hash}, not confirmed yet: ${firstLine(e)}`,
      );
    }
    queued.state = "sent";
    queued.at = now();
    return true;
  }

  /** Serves POST /faucet (JSON in and out) and GET /health. */
  function listen(port: number, host = "0.0.0.0"): Server {
    const server = createServer((req, res) => {
      const respond = (code: number, body: unknown) => {
        if (res.headersSent) return;
        res.writeHead(code, {
          "content-type": "application/json",
          "cache-control": "no-store",
        });
        res.end(JSON.stringify(body));
      };
      if (req.method === "GET" && req.url === "/health")
        return respond(200, { ok: true, queued: queue.length });
      if (req.method !== "POST" || req.url !== "/faucet")
        return respond(404, { status: "error", message: "Not found" });
      const chunks: Buffer[] = [];
      let size = 0;
      req.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size <= MAX_BODY) chunks.push(chunk);
      });
      req.on("end", () => {
        if (size > MAX_BODY)
          return respond(413, {
            status: "error",
            message: "Request too large",
          });
        let body: unknown;
        try {
          body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        } catch {
          return respond(400, { status: "error", message: "Expected JSON" });
        }
        request(body).then(
          ({ code, reply }) => respond(code, reply),
          (e) => {
            o.log(`request failed: ${firstLine(e)}`);
            respond(500, {
              status: "error",
              message:
                "The game's faucet hit a problem. Try again in a minute.",
            });
          },
        );
      });
    });
    server.requestTimeout = 20_000;
    server.headersTimeout = 10_000;
    server.on("error", (e) => o.log(`server: ${firstLine(e)}`));
    server.listen(port, host);
    return server;
  }

  return { request, next, listen };
}
