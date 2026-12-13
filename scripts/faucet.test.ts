/**
 * Tests for the faucet (scripts/faucet.ts), with fake balances, a fake clock and tokens signed by a
 * test key in place of Web3Auth's. Addresses come from the real ethers that the keeper uses.
 *
 *   cd contracts && npm ci && node --experimental-strip-types --test ../scripts/faucet.test.ts
 */
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import type { JsonWebKey } from "node:crypto";
import { createRequire } from "node:module";
import { test } from "node:test";
import { createFaucet, formatEth, ISSUER } from "./faucet.ts";
import type { FaucetOptions } from "./faucet.ts";

const require = createRequire(
  new URL("../contracts/package.json", import.meta.url),
);
const { computeAddress, SigningKey, Wallet } = require("ethers");

const CLIENT_ID = "test-client-id";
const ETH = 10n ** 18n;
const milli = (n: number) => (BigInt(n) * ETH) / 1000n;
const KEEPER = Wallet.createRandom().address as string;

const signer = generateKeyPairSync("ec", { namedCurve: "P-256" });
const stranger = generateKeyPairSync("ec", { namedCurve: "P-256" });
const jwk = {
  ...signer.publicKey.export({ format: "jwk" }),
  kid: "k1",
  alg: "ES256",
  use: "sig",
} as JsonWebKey;

const b64 = (value: unknown) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");

function player() {
  const wallet = Wallet.createRandom();
  const compressed: string = SigningKey.computePublicKey(
    wallet.publicKey,
    true,
  );
  return { address: wallet.address as string, key: compressed.slice(2) };
}

function token(
  publicKey: string,
  t: number,
  over: Record<string, unknown> = {},
  opts: { kid?: string; alg?: string; key?: typeof signer.privateKey } = {},
) {
  const header = b64({ alg: opts.alg ?? "ES256", kid: opts.kid ?? "k1" });
  const claims = b64({
    iat: Math.floor(t / 1000),
    aud: CLIENT_ID,
    iss: ISSUER,
    wallets: [
      {
        public_key: "ab".repeat(32),
        type: "web3auth_app_key",
        curve: "ed25519",
      },
      { public_key: publicKey, type: "web3auth_app_key", curve: "secp256k1" },
    ],
    userId: "player@example.com",
    exp: Math.floor(t / 1000) + 3600,
    ...over,
  });
  const signature = sign("sha256", Buffer.from(`${header}.${claims}`), {
    key: opts.key ?? signer.privateKey,
    dsaEncoding: "ieee-p1363",
  }).toString("base64url");
  return `${header}.${claims}.${signature}`;
}

function setup(over: Partial<FaucetOptions> = {}) {
  const state = {
    t: 1_800_000_000_000,
    balances: new Map<string, bigint>([[KEEPER.toLowerCase(), milli(100)]]),
    sent: [] as { to: string; value: bigint; hash: string }[],
    keyFetches: 0,
    logs: [] as string[],
    failSend: undefined as undefined | "before" | "after",
  };
  const faucet = createFaucet({
    clientId: CLIENT_ID,
    amount: milli(5),
    below: milli(2),
    reserve: milli(3),
    daily: 20,
    from: KEEPER,
    computeAddress: (k) => computeAddress(k),
    getBalance: async (a) => state.balances.get(a.toLowerCase()) ?? 0n,
    send: async (to, value, onHash) => {
      if (state.failSend === "before") throw new Error("insufficient funds");
      const hash = `0x${(state.sent.length + 1).toString(16).padStart(64, "0")}`;
      onHash(hash);
      if (state.failSend === "after") throw new Error("timeout waiting");
      state.sent.push({ to, value, hash });
      const id = to.toLowerCase();
      state.balances.set(id, (state.balances.get(id) ?? 0n) + value);
      const keeper = KEEPER.toLowerCase();
      state.balances.set(keeper, state.balances.get(keeper)! - value);
    },
    log: (...a) => state.logs.push(a.join(" ")),
    now: () => state.t,
    fetchKeys: async () => {
      state.keyFetches++;
      return { keys: [jwk] };
    },
    ...over,
  });
  return { faucet, state };
}

test("formatEth", () => {
  assert.equal(formatEth(milli(5)), "0.005");
  assert.equal(formatEth(ETH), "1");
  assert.equal(formatEth(0n), "0");
  assert.equal(formatEth(ETH + 1n), "1.000000000000000001");
});

test("pays a signed-in player once, from the derived address", async () => {
  const { faucet, state } = setup();
  const p = player();
  const tk = token(p.key, state.t);

  const first = await faucet.request({ idToken: tk, address: p.address });
  assert.deepEqual(first, {
    code: 202,
    reply: { status: "queued", amount: "0.005" },
  });
  // Asking again while queued changes nothing.
  assert.equal((await faucet.request({ idToken: tk })).reply.status, "queued");

  assert.equal(await faucet.next(), true);
  assert.equal(await faucet.next(), false);
  assert.equal(state.sent.length, 1);
  assert.equal(state.sent[0].to, p.address);
  assert.equal(state.sent[0].value, milli(5));

  // The balance has caught up: enough.
  assert.equal((await faucet.request({ idToken: tk })).reply.status, "enough");

  // While the RPC still shows the old balance, the transfer is reported as sent.
  state.balances.set(p.address.toLowerCase(), 0n);
  const sent = await faucet.request({ idToken: tk });
  assert.equal(sent.reply.status, "sent");
  assert.equal(sent.reply.hash, state.sent[0].hash);

  // Spent it all: no second transfer within 24 hours.
  state.t += 10 * 60_000;
  const limited = await faucet.request({ idToken: token(p.key, state.t) });
  assert.equal(limited.code, 429);
  assert.equal(limited.reply.status, "limited");
  assert.match(limited.reply.message!, /this wallet/i);

  // A day later, it can be paid again.
  state.t += 24 * 60 * 60_000;
  const again = await faucet.request({ idToken: token(p.key, state.t) });
  assert.equal(again.reply.status, "queued");
});

test("refuses tokens that are not this app's valid Web3Auth tokens", async () => {
  const { faucet, state } = setup();
  const p = player();
  const refused = async (body: unknown, code = 401) => {
    const answer = await faucet.request(body);
    assert.equal(answer.code, code, JSON.stringify(answer));
    assert.equal(answer.reply.status, "error");
  };
  await refused({});
  await refused({ idToken: "not.a.jwt" });
  await refused({
    idToken: token(p.key, state.t, {}, { key: stranger.privateKey }),
  });
  await refused({ idToken: token(p.key, state.t, { aud: "another-project" }) });
  await refused({
    idToken: token(p.key, state.t, { iss: "https://example.com" }),
  });
  await refused({ idToken: token(p.key, state.t, {}, { alg: "none" }) });
  await refused({ idToken: token(p.key, state.t, { wallets: [] }) });
  await refused({
    idToken: token(p.key, state.t, { exp: Math.floor(state.t / 1000) - 1 }),
  });
  // A valid token cannot fund another wallet.
  await refused(
    { idToken: token(p.key, state.t), address: player().address },
    403,
  );
  // A tampered payload breaks the signature.
  const [h, , s] = token(p.key, state.t).split(".");
  const forged = b64({
    aud: CLIENT_ID,
    iss: ISSUER,
    exp: 9e9,
    wallets: [
      {
        public_key: player().key,
        type: "web3auth_app_key",
        curve: "secp256k1",
      },
    ],
  });
  await refused({ idToken: `${h}.${forged}.${s}` });
  assert.equal(state.sent.length, 0);
  assert.equal(await faucet.next(), false);
});

test("accepts an audience list and an unknown key id refetches keys at most every 30 s", async () => {
  const { faucet, state } = setup();
  const p = player();
  const ok = await faucet.request({
    idToken: token(p.key, state.t, { aud: ["other", CLIENT_ID] }),
  });
  assert.equal(ok.reply.status, "queued");
  assert.equal(state.keyFetches, 1);
  await faucet.request({
    idToken: token(p.key, state.t, {}, { kid: "unknown" }),
  });
  await faucet.request({
    idToken: token(p.key, state.t, {}, { kid: "unknown" }),
  });
  assert.equal(state.keyFetches, 1);
  state.t += 30_000;
  await faucet.request({
    idToken: token(p.key, state.t, {}, { kid: "unknown" }),
  });
  assert.equal(state.keyFetches, 2);
});

test("a key server failure is a 503, not a crash", async () => {
  const { faucet, state } = setup({
    fetchKeys: async () => {
      throw new Error("down");
    },
  });
  const answer = await faucet.request({
    idToken: token(player().key, state.t),
  });
  assert.equal(answer.code, 503);
});

test("does not pay a wallet that already has enough", async () => {
  const { faucet, state } = setup();
  const p = player();
  state.balances.set(p.address.toLowerCase(), milli(2));
  assert.deepEqual(await faucet.request({ idToken: token(p.key, state.t) }), {
    code: 200,
    reply: { status: "enough" },
  });
  assert.equal(await faucet.next(), false);
});

test("stops at the daily limit", async () => {
  const { faucet, state } = setup({ daily: 2 });
  for (let i = 0; i < 2; i++) {
    const answer = await faucet.request({
      idToken: token(player().key, state.t),
    });
    assert.equal(answer.reply.status, "queued");
  }
  const third = await faucet.request({ idToken: token(player().key, state.t) });
  assert.equal(third.code, 429);
  assert.match(third.reply.message!, /today/);
  assert.equal(third.reply.next, state.t + 24 * 60 * 60_000);
});

test("keeps the reserve, counting transfers still queued", async () => {
  const { faucet, state } = setup();
  // 0.0129 ETH: one 0.005 transfer leaves 0.0079; a second would leave 0.0029, under the 0.003 reserve.
  state.balances.set(KEEPER.toLowerCase(), 12_900_000_000_000_000n);
  assert.equal(
    (await faucet.request({ idToken: token(player().key, state.t) })).reply
      .status,
    "queued",
  );
  const second = await faucet.request({
    idToken: token(player().key, state.t),
  });
  assert.equal(second.code, 503);
  assert.equal(second.reply.status, "empty");
  assert.ok(state.logs.some((l) => l.includes("send it Sepolia ETH")));
});

test("rechecks the reserve before sending", async () => {
  const { faucet, state } = setup();
  const p = player();
  await faucet.request({ idToken: token(p.key, state.t) });
  state.balances.set(KEEPER.toLowerCase(), milli(4));
  assert.equal(await faucet.next(), true);
  assert.equal(state.sent.length, 0);
  // Dropped: asking again reports the empty faucet.
  assert.equal(
    (await faucet.request({ idToken: token(p.key, state.t) })).reply.status,
    "empty",
  );
});

test("a transfer that was never broadcast can be asked for again", async () => {
  const { faucet, state } = setup();
  const p = player();
  const tk = token(p.key, state.t);
  await faucet.request({ idToken: tk });
  state.failSend = "before";
  assert.equal(await faucet.next(), true);
  assert.equal(state.sent.length, 0);
  state.failSend = undefined;
  assert.equal((await faucet.request({ idToken: tk })).reply.status, "queued");
  await faucet.next();
  assert.equal(state.sent.length, 1);
});

test("a broadcast transfer that fails to confirm still counts as sent", async () => {
  const { faucet, state } = setup();
  const p = player();
  const tk = token(p.key, state.t);
  await faucet.request({ idToken: tk });
  state.failSend = "after";
  assert.equal(await faucet.next(), true);
  const answer = await faucet.request({ idToken: tk });
  assert.equal(answer.reply.status, "sent");
  assert.ok(answer.reply.hash);
});

test("simultaneous requests for one wallet queue one transfer", async () => {
  const { faucet, state } = setup();
  const p = player();
  const tk = token(p.key, state.t);
  const answers = await Promise.all(
    [1, 2, 3].map(() => faucet.request({ idToken: tk })),
  );
  assert.deepEqual(
    answers.map((a) => a.reply.status),
    ["queued", "queued", "queued"],
  );
  await faucet.next();
  assert.equal(await faucet.next(), false);
  assert.equal(state.sent.length, 1);
});

test("serves POST /faucet and GET /health over HTTP", async () => {
  const { faucet, state } = setup();
  const server = faucet.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const { port } = server.address() as { port: number };
  const base = `http://127.0.0.1:${port}`;
  try {
    const health = await fetch(`${base}/health`);
    assert.equal(health.status, 200);
    const p = player();
    const queued = await fetch(`${base}/faucet`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        idToken: token(p.key, state.t),
        address: p.address,
      }),
    });
    assert.equal(queued.status, 202);
    assert.deepEqual(await queued.json(), {
      status: "queued",
      amount: "0.005",
    });
    const bad = await fetch(`${base}/faucet`, { method: "POST", body: "{" });
    assert.equal(bad.status, 400);
    const big = await fetch(`${base}/faucet`, {
      method: "POST",
      body: "x".repeat(20_000),
    });
    assert.equal(big.status, 413);
    assert.equal((await fetch(`${base}/other`)).status, 404);
  } finally {
    server.close();
  }
});
