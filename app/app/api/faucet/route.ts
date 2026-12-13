/**
 * Passes a player's request for free test ETH to the game's faucet, which runs in the keeper on the
 * same server (scripts/faucet.ts) and checks the player's Web3Auth sign-in itself. Only that server
 * sets FAUCET_UPSTREAM (deploy/docker-compose.yml): the keeper is on a private network with this app
 * and nothing else. Other copies of the app, such as the one on Vercel, send players here
 * (NEXT_PUBLIC_FAUCET_URL), so this route answers them across origins.
 */

const MAX_BODY = 16_384;
const ORIGINS = new Set(
  (process.env.FAUCET_ORIGINS ?? "https://odddoor.vercel.app,https://odddoor.5-222-2-40.sslip.io")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean),
);
const LOCAL = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

function cors(request: Request): Record<string, string> {
  const origin = request.headers.get("origin");
  if (!origin || !(ORIGINS.has(origin) || LOCAL.test(origin))) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "content-type",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  };
}

/** The request body as text, or undefined past MAX_BODY bytes. */
async function readBody(request: Request) {
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY) return undefined;
  const reader = request.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export function OPTIONS(request: Request) {
  return new Response(null, { status: 204, headers: cors(request) });
}

export async function POST(request: Request) {
  const headers = { ...cors(request), "Cache-Control": "no-store" };
  const upstream = process.env.FAUCET_UPSTREAM;
  if (!upstream) {
    return Response.json({ status: "error", message: "The game's faucet doesn't run here." }, { status: 404, headers });
  }
  const body = await readBody(request);
  if (body === undefined) {
    return Response.json({ status: "error", message: "Request too large." }, { status: 413, headers });
  }
  try {
    const reply = await fetch(upstream, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
    });
    return new Response(await reply.text(), {
      status: reply.status,
      headers: { ...headers, "Content-Type": "application/json" },
    });
  } catch {
    return Response.json(
      { status: "error", message: "The game's faucet isn't answering. Try again in a minute." },
      { status: 502, headers },
    );
  }
}
