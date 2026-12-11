import { db } from "../src/test/fakeFirebase";
import { seedDemo } from "./seed";

seedDemo();

// No server in demo mode: pretend the invite email (api/send-invite.ts) went
// out, and do a member removal (api/remove-member.ts) on the fake directly.
const ok = (body: object) => Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
const realFetch = window.fetch.bind(window);
window.fetch = (input, init) => {
  if (String(input) === "/api/send-invite") return ok({ sent: true });
  if (String(input) === "/api/remove-member") {
    const { uid } = JSON.parse(String(init?.body)) as { uid: string };
    const familyId = db.get(`users/${uid}`)?.familyId as string;
    const family = db.get(`families/${familyId}`)!;
    db.update(`families/${familyId}`, { members: (family.members as string[]).filter((m) => m !== uid) });
    db.set(`families/${uid}_solo`, { createdBy: uid, members: [uid], invites: [] });
    db.update(`users/${uid}`, { familyId: `${uid}_solo`, role: "Admin" });
    return ok({ removed: true, emailed: true, linksRevoked: true });
  }
  return realFetch(input, init);
};

await import("../src/main");
