import { seedDemo } from "./seed";

seedDemo();

// No server in demo mode: pretend the invite email (api/send-invite.ts) went out.
const realFetch = window.fetch.bind(window);
window.fetch = (input, init) =>
  String(input) === "/api/send-invite" ? Promise.resolve(new Response(JSON.stringify({ sent: true }), { status: 200 })) : realFetch(input, init);

await import("../src/main");
