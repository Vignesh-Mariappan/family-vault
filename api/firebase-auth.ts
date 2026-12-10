/**
 * Vercel Function: Firebase Auth reverse proxy. vercel.json rewrites
 * /__/auth/* and /__/firebase/* here. Self-contained on purpose: the package is
 * ESM, and a relative import in a function file can fail to resolve at runtime.
 *
 * Why: an installed app signs in by redirect, and a redirect only survives
 * browser storage partitioning when Firebase's auth handler is served from the
 * app's own origin. This forwards /__/auth/* and /__/firebase/* to the
 * project's <project>.firebaseapp.com host, as Firebase documents
 * ("Best practices for using signInWithRedirect", option 3). It reads the
 * project's existing VITE_FIREBASE_AUTH_DOMAIN at runtime; nothing is hard-coded.
 */

declare const process: { env: ProxyEnv };

/** Only these areas and file-like paths are forwarded: this is not an open proxy. */
const AREAS = new Set(["auth", "firebase"]);
const SAFE_PATH = /^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/;

/** Response headers that must not be copied (hop-by-hop, or invalid once fetch has decoded the body). */
const DROP_HEADERS = new Set(["connection", "content-encoding", "content-length", "keep-alive", "transfer-encoding", "set-cookie"]);

export interface ProxyEnv {
  FIREBASE_AUTH_PROXY_HOST?: string;
  VITE_FIREBASE_AUTH_DOMAIN?: string;
  VITE_FIREBASE_PROJECT_ID?: string;
}

/**
 * The Firebase host to forward to. VITE_FIREBASE_AUTH_DOMAIN normally is
 * <project>.firebaseapp.com. If someone points it at the app's own domain, use
 * the project's default host instead, or the proxy would call itself.
 */
export function upstreamHost(env: ProxyEnv, requestHost: string): string | null {
  const candidates = [env.FIREBASE_AUTH_PROXY_HOST, env.VITE_FIREBASE_AUTH_DOMAIN, env.VITE_FIREBASE_PROJECT_ID && `${env.VITE_FIREBASE_PROJECT_ID}.firebaseapp.com`];
  for (const raw of candidates) {
    const host = raw?.trim().replace(/^https?:\/\//, "").replace(/\/+$/, "").toLowerCase();
    if (host && host !== requestHost.toLowerCase() && /^[a-z0-9.-]+$/.test(host)) return host;
  }
  return null;
}

/**
 * Maps the rewritten request (/api/firebase-auth?area=auth&path=handler&...)
 * back to https://<host>/__/<area>/<path>?<original query>. Null if not allowed.
 */
export function upstreamUrl(requestUrl: string, host: string): URL | null {
  const url = new URL(requestUrl);
  const area = url.searchParams.get("area") ?? "";
  const path = url.searchParams.get("path") ?? "";
  if (!AREAS.has(area) || !SAFE_PATH.test(path) || path.split("/").some((seg) => seg === "." || seg === "..")) return null;
  const query = new URLSearchParams(url.searchParams);
  query.delete("area");
  query.delete("path");
  const target = new URL(`https://${host}/__/${area}/${path}`);
  target.search = query.toString();
  return target;
}

export function copyResponseHeaders(from: Headers): Headers {
  const out = new Headers();
  from.forEach((value, key) => {
    if (!DROP_HEADERS.has(key.toLowerCase())) out.set(key, value);
  });
  return out;
}

export async function proxyFirebaseAuth(request: Request, env: ProxyEnv, fetchImpl: typeof fetch = fetch): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") return new Response("Method not allowed", { status: 405 });
  const host = upstreamHost(env, new URL(request.url).host);
  if (!host) return new Response("Firebase auth domain is not configured", { status: 500 });
  const target = upstreamUrl(request.url, host);
  if (!target) return new Response("Not found", { status: 404 });

  const headers = new Headers();
  for (const name of ["accept", "accept-language", "user-agent", "if-none-match", "if-modified-since"]) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  const upstream = await fetchImpl(target, { method: request.method, headers, redirect: "manual" });
  return new Response(request.method === "HEAD" ? null : upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: copyResponseHeaders(upstream.headers),
  });
}

export function GET(request: Request) {
  return proxyFirebaseAuth(request, process.env);
}

export function HEAD(request: Request) {
  return proxyFirebaseAuth(request, process.env);
}
