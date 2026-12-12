import { fakeStorageFetch } from "../src/test/fakeFirebase";
import { fakeHouseholdFetch } from "../src/test/fakeHouseholdApi";
import { fakeMembershipFetch } from "../src/test/fakeMembershipApi";
import { seedDemo } from "./seed";

seedDemo();

// No server in demo mode: pretend the invite email (api/send-invite.ts) went
// out, and run membership changes and moves (api/membership.ts, api/household.ts)
// on the fake directly. Download URLs serve placeholder bytes, so Download and
// Share work too.
const realFetch = window.fetch.bind(window);
window.fetch = (input, init) => {
  if (String(input) === "/api/send-invite") return Promise.resolve(new Response(JSON.stringify({ sent: true }), { status: 200 }));
  if (String(input) === "/api/membership") return fakeMembershipFetch(init);
  if (String(input) === "/api/household") return fakeHouseholdFetch(init);
  const storageObject = fakeStorageFetch(String(input));
  if (storageObject) return Promise.resolve(storageObject);
  return realFetch(input, init);
};

await import("../src/main");
