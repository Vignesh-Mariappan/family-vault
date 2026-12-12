import { describe, expect, it, vi } from "vitest";
import vercel from "../../vercel.json";
import { copyResponseHeaders, proxyFirebaseAuth, upstreamHost, upstreamUrl } from "../../api/firebase-auth";
import { resolveAuthDomain } from "@/lib/standalone";

const APP = "family.example.app";
const ENV = { VITE_FIREBASE_AUTH_DOMAIN: "demo-proj.firebaseapp.com", VITE_FIREBASE_PROJECT_ID: "demo-proj" };
const rewritten = (query: string) => `https://${APP}/api/firebase-auth?${query}`;

describe("resolveAuthDomain", () => {
  const https = { protocol: "https:", hostname: APP, host: APP };
  it("a browser tab keeps the configured firebaseapp.com domain (popup sign-in)", () => {
    expect(resolveAuthDomain("demo-proj.firebaseapp.com", false, https)).toBe("demo-proj.firebaseapp.com");
  });
  it("an installed app uses its own origin, so redirect sign-in survives storage partitioning", () => {
    expect(resolveAuthDomain("demo-proj.firebaseapp.com", true, https)).toBe(APP);
  });
  it("localhost has no proxy, so it keeps the configured domain even when installed", () => {
    expect(resolveAuthDomain("d.firebaseapp.com", true, { protocol: "http:", hostname: "localhost", host: "localhost:4173" })).toBe("d.firebaseapp.com");
  });
});

describe("Firebase auth proxy", () => {
  it("forwards to VITE_FIREBASE_AUTH_DOMAIN", () => {
    expect(upstreamHost(ENV, APP)).toBe("demo-proj.firebaseapp.com");
  });
  it("never proxies to itself, falling back to <project>.firebaseapp.com", () => {
    expect(upstreamHost({ ...ENV, VITE_FIREBASE_AUTH_DOMAIN: `https://${APP}/` }, APP)).toBe("demo-proj.firebaseapp.com");
  });
  it("reports missing configuration", () => {
    expect(upstreamHost({}, APP)).toBeNull();
  });

  it("maps the rewrite back to the handler URL with Firebase's own query intact", () => {
    const url = upstreamUrl(rewritten("apiKey=k&authType=signInViaRedirect&area=auth&path=handler&redirectUrl=https%3A%2F%2Fx%2Flogin"), "demo-proj.firebaseapp.com")!;
    expect(url.origin + url.pathname).toBe("https://demo-proj.firebaseapp.com/__/auth/handler");
    expect(url.searchParams.get("redirectUrl")).toBe("https://x/login");
    expect(url.searchParams.get("area")).toBeNull();
    expect(url.searchParams.get("path")).toBeNull();
  });
  it("supports nested files such as /__/firebase/init.json", () => {
    expect(upstreamUrl(rewritten("area=firebase&path=init.json"), "h.firebaseapp.com")!.pathname).toBe("/__/firebase/init.json");
  });
  it.each([
    ["area=../x&path=handler"],
    ["area=auth&path=../../etc/passwd"],
    ["area=auth&path=a/./b"],
    ["area=auth&path=https://evil.example"],
    ["area=auth&path="],
    ["area=storage&path=o"],
  ])("refuses %s (not an open proxy)", (q) => {
    expect(upstreamUrl(rewritten(q), "h.firebaseapp.com")).toBeNull();
  });

  it("drops headers that would corrupt the decoded body", () => {
    const out = copyResponseHeaders(new Headers({ "content-type": "text/html", "content-encoding": "gzip", "content-length": "10", "set-cookie": "a=b" }));
    expect([...out.keys()]).toEqual(["content-type"]);
  });

  it("streams the upstream response back", async () => {
    const fetchImpl = vi.fn(async () => new Response("<html>handler</html>", { status: 200, headers: { "content-type": "text/html", "content-encoding": "br" } }));
    const res = await proxyFirebaseAuth(new Request(rewritten("area=auth&path=handler&apiKey=k")), ENV, fetchImpl as unknown as typeof fetch);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("<html>handler</html>");
    expect(res.headers.get("content-encoding")).toBeNull();
    expect(String((fetchImpl.mock.calls[0] as unknown[])[0])).toBe("https://demo-proj.firebaseapp.com/__/auth/handler?apiKey=k");
  });
  it("rejects writes", async () => {
    const res = await proxyFirebaseAuth(new Request(rewritten("area=auth&path=handler"), { method: "POST", body: "x" }), ENV);
    expect(res.status).toBe(405);
  });
});

describe("vercel.json routing", () => {
  const [proxy, spa] = vercel.rewrites;
  const spaPattern = new RegExp(`^${spa.source.replace(/^\/\(/, "/(")}$`);
  it("sends /__/auth and /__/firebase to the proxy before the SPA fallback", () => {
    expect(proxy.source).toBe("/__/:area(auth|firebase)/:path*");
    expect(proxy.destination).toBe("/api/firebase-auth?area=:area&path=:path*");
  });
  it.each(["/__/auth/handler", "/__/auth/iframe.js", "/__/firebase/init.json", "/api/firebase-auth", "/assets/index-x.js", "/pdfjs/6.5.438/wasm/openjpeg.wasm", "/sw.js", "/manifest.webmanifest"])(
    "does not serve index.html for %s",
    (path) => expect(spaPattern.test(path)).toBe(false)
  );
  it.each(["/", "/profile", "/categories/alice/personal", "/login"])("serves the app for %s", (path) => expect(spaPattern.test(path)).toBe(true));
});
