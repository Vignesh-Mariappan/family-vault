import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment } from "@firebase/rules-unit-testing";
import {
  arrayRemove,
  arrayUnion,
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  query,
  runTransaction,
  setDoc,
  setLogLevel,
  updateDoc,
  where,
  type Firestore,
} from "firebase/firestore";
import { deleteObject, getBytes, list, listAll, ref, uploadBytes, type FirebaseStorage } from "firebase/storage";

/*
 * The Raman family: maya (Admin), arjun (Member); dave@example.com is invited.
 * The Other family: zed (Admin). Each test starts from this seed.
 */
let env: RulesTestEnvironment;

/** A well-formed password vault (the values are placeholders: rules can't check the crypto). */
const b64 = (bytes: number, fill = 1) => Buffer.alloc(bytes, fill).toString("base64");
const wrapped = (fill = 2) => ({ iv: b64(12, fill), data: b64(48, fill) });
const VAULT = {
  version: 1,
  kdf: { name: "PBKDF2", hash: "SHA-256", iterations: 600_000 },
  salt: b64(16),
  wrappedDekByPassphrase: wrapped(2),
  wrappedDekByRecovery: wrapped(3),
  entries: [] as unknown[],
};
const ENTRY = { id: "p1", iv: b64(12, 4), ciphertext: b64(64, 5), createdAt: "2026-12-11T00:00:00.000Z", updatedAt: "2026-12-11T00:00:00.000Z" };

const PROFILE = { displayName: "", nickName: "" };
const seed = async () => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore() as unknown as Firestore;
    await setDoc(doc(db, "families/raman"), { createdBy: "maya", members: ["maya", "arjun"], invites: ["dave@example.com"] });
    await setDoc(doc(db, "users/maya"), { ...PROFILE, email: "maya@example.com", role: "Admin", familyId: "raman", documents: {}, passwords: [] });
    await setDoc(doc(db, "users/arjun"), { ...PROFILE, email: "arjun@example.com", role: "Member", familyId: "raman", documents: { PERSONAL: [] } });
    await setDoc(doc(db, "families/other"), { createdBy: "zed", members: ["zed"], invites: [] });
    await setDoc(doc(db, "users/zed"), { ...PROFILE, email: "zed@example.com", role: "Admin", familyId: "other" });
    const storage = ctx.storage() as unknown as FirebaseStorage;
    await uploadBytes(ref(storage, "documents/arjun/PERSONAL/d1/passport.pdf"), new Uint8Array([1, 2, 3]));
  });
};

const as = (uid: string, email = `${uid}@example.com`, verified = true) => {
  const ctx = env.authenticatedContext(uid, { email, email_verified: verified });
  return { db: ctx.firestore() as unknown as Firestore, storage: ctx.storage() as unknown as FirebaseStorage };
};
const anon = () => {
  const ctx = env.unauthenticatedContext();
  return { db: ctx.firestore() as unknown as Firestore, storage: ctx.storage() as unknown as FirebaseStorage };
};

beforeAll(async () => {
  setLogLevel("silent"); // the denials below are expected
  env = await initializeTestEnvironment({
    projectId: "demo-familyvault",
    firestore: { rules: readFileSync("firestore.rules", "utf8"), host: "127.0.0.1", port: 8080 },
    storage: { rules: readFileSync("storage.rules", "utf8"), host: "127.0.0.1", port: 9199 },
  });
});
afterAll(() => env?.cleanup());
beforeEach(async () => {
  await env.clearFirestore();
  await env.clearStorage();
  await seed();
});

describe("users/{uid}", () => {
  it("you can read yourself and your family, not other families or anonymously", async () => {
    const { db } = as("arjun");
    await assertSucceeds(getDoc(doc(db, "users/arjun")));
    await assertSucceeds(getDoc(doc(db, "users/maya")));
    await assertFails(getDoc(doc(db, "users/zed")));
    await assertFails(getDoc(doc(anon().db, "users/arjun")));
  });

  it("you can change your own documents, categories and nickname", async () => {
    const { db } = as("arjun");
    const me = doc(db, "users/arjun");
    await assertSucceeds(updateDoc(me, { "documents.PERSONAL": arrayUnion({ id: "d1", title: "Passport" }) }));
    await assertSucceeds(updateDoc(me, { "documents.c_x": deleteField() }));
    await assertSucceeds(updateDoc(me, { customCategories: [{ id: "c_1", title: "Insurance" }] }));
    await assertSucceeds(updateDoc(me, { nickName: "AJ" }));
  });

  it("nobody can make themselves Admin, switch family or change their email", async () => {
    const { db } = as("arjun");
    const me = doc(db, "users/arjun");
    await assertFails(updateDoc(me, { role: "Admin" }));
    await assertFails(updateDoc(me, { familyId: "other" }));
    await assertFails(updateDoc(me, { email: "maya@example.com" }));
    await assertFails(setDoc(me, { email: "arjun@example.com", role: "Admin", familyId: "raman" }));
  });

  it("nobody can change another member's record, or delete or list records", async () => {
    const { db } = as("maya"); // even the Admin
    await assertFails(updateDoc(doc(db, "users/arjun"), { "documents.PERSONAL": [] }));
    await assertFails(updateDoc(doc(db, "users/arjun"), { role: "Admin" }));
    await assertFails(deleteDoc(doc(db, "users/arjun")));
    await assertFails(deleteDoc(doc(as("arjun").db, "users/arjun")));
    await assertFails(getDocs(collection(db, "users")));
  });
});

describe("users/{uid}.passwords (legacy: passwords now live in vaults/{uid})", () => {
  const legacy = [{ id: "p1", website: "bank", username: "m", password: "U2FsdGVkX1...", notes: "" }];
  const seedLegacy = () =>
    env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore() as unknown as Firestore, "users/maya"), { passwords: legacy });
    });

  it("can't be added to, changed or created any more", async () => {
    const db = as("arjun").db; // has no passwords field
    await assertFails(updateDoc(doc(db, "users/arjun"), { passwords: arrayUnion({ id: "p1" }) }));
    await assertFails(updateDoc(doc(db, "users/arjun"), { passwords: [] }));
    await seedLegacy();
    const maya = as("maya").db;
    await assertFails(updateDoc(doc(maya, "users/maya"), { passwords: arrayUnion({ id: "p2" }) }));
    await assertFails(updateDoc(doc(maya, "users/maya"), { passwords: [] }));
  });

  it("other fields still change while the legacy list is there", async () => {
    await seedLegacy();
    await assertSucceeds(updateDoc(doc(as("maya").db, "users/maya"), { nickName: "M", "documents.PERSONAL": [] }));
  });

  it("the move: one transaction writes the vault and deletes the old list", async () => {
    await seedLegacy();
    const db = as("maya").db;
    await assertSucceeds(setDoc(doc(db, "vaults/maya"), VAULT));
    await assertSucceeds(
      runTransaction(db, async (tx) => {
        await tx.get(doc(db, "users/maya"));
        await tx.get(doc(db, "vaults/maya"));
        tx.update(doc(db, "vaults/maya"), { entries: [ENTRY], legacyNotice: true });
        tx.update(doc(db, "users/maya"), { passwords: deleteField() });
      })
    );
    // Nobody else can delete it for them.
    await seedLegacy();
    await assertFails(updateDoc(doc(as("arjun").db, "users/maya"), { passwords: deleteField() }));
  });
});

describe("vaults/{uid}: a member's password vault, theirs alone", () => {
  const seedVault = () =>
    env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore() as unknown as Firestore, "vaults/arjun"), { ...VAULT, entries: [ENTRY] });
    });

  it("the owner creates, reads, adds entries, re-wraps and deletes it", async () => {
    const db = as("arjun").db;
    const mine = doc(db, "vaults/arjun");
    await assertSucceeds(getDoc(mine)); // before it exists: the app listens from the start
    await assertSucceeds(setDoc(mine, VAULT));
    await assertSucceeds(getDoc(mine));
    await assertSucceeds(updateDoc(mine, { entries: [ENTRY] }));
    await assertSucceeds(updateDoc(mine, { salt: b64(16, 7), wrappedDekByPassphrase: wrapped(9), kdf: { ...VAULT.kdf, iterations: 1_000_000 } }));
    await assertSucceeds(updateDoc(mine, { legacyNotice: true }));
    await assertSucceeds(updateDoc(mine, { legacyNotice: deleteField() }));
    await assertSucceeds(deleteDoc(mine));
  });

  it("a family member can't read, create, change or delete it (not even the Admin)", async () => {
    await seedVault();
    const maya = as("maya").db;
    await assertFails(getDoc(doc(maya, "vaults/arjun")));
    await assertFails(updateDoc(doc(maya, "vaults/arjun"), { entries: [] }));
    await assertFails(deleteDoc(doc(maya, "vaults/arjun")));
    await assertFails(setDoc(doc(maya, "vaults/newcomer"), VAULT));
    await assertFails(getDocs(collection(maya, "vaults")));
  });

  it("a stranger or an anonymous visitor gets nothing", async () => {
    await seedVault();
    for (const db of [as("zed").db, anon().db]) {
      await assertFails(getDoc(doc(db, "vaults/arjun")));
      await assertFails(updateDoc(doc(db, "vaults/arjun"), { entries: [] }));
      await assertFails(deleteDoc(doc(db, "vaults/arjun")));
    }
  });

  it("must stay well-formed: both wrapped keys, a strong key derivation, nothing extra", async () => {
    const mine = doc(as("arjun").db, "vaults/arjun");
    const { wrappedDekByRecovery: _dropped, ...noRecovery } = VAULT;
    await assertFails(setDoc(mine, noRecovery));
    await assertFails(setDoc(mine, { ...VAULT, kdf: { ...VAULT.kdf, iterations: 100_000 } }));
    await assertFails(setDoc(mine, { ...VAULT, kdf: { ...VAULT.kdf, hash: "SHA-1" } }));
    await assertFails(setDoc(mine, { ...VAULT, salt: b64(8) }));
    await assertFails(setDoc(mine, { ...VAULT, version: 2 }));
    await assertFails(setDoc(mine, { ...VAULT, passwords: [] }));
    await assertFails(setDoc(mine, { ...VAULT, wrappedDekByPassphrase: { iv: b64(12), data: "" } }));
    await assertFails(setDoc(mine, { ...VAULT, entries: {} }));
    await assertFails(setDoc(mine, { ...VAULT, legacyNotice: false }));
    await seedVault();
    await assertFails(updateDoc(mine, { wrappedDekByPassphrase: deleteField() }));
    await assertFails(updateDoc(mine, { "kdf.iterations": 1 }));
  });
});

describe("first sign-in, not invited (services/auth.service.ts completeSignIn)", () => {
  it("creates an Admin profile, then the family", async () => {
    const { db } = as("newbie");
    await assertSucceeds(setDoc(doc(db, "users/newbie"), { ...PROFILE, email: "newbie@example.com", role: "Admin", familyId: "fam_new" }));
    await assertSucceeds(setDoc(doc(db, "families/fam_new"), { createdBy: "newbie", members: ["newbie"], invites: [] }));
  });

  it("cannot claim Admin of an existing family", async () => {
    await assertFails(setDoc(doc(as("newbie").db, "users/newbie"), { ...PROFILE, email: "newbie@example.com", role: "Admin", familyId: "raman" }));
  });

  it("cannot create someone else's profile, or one with another email", async () => {
    const { db } = as("newbie");
    await assertFails(setDoc(doc(db, "users/victim"), { ...PROFILE, email: "newbie@example.com", role: "Admin", familyId: "f2" }));
    await assertFails(setDoc(doc(db, "users/newbie"), { ...PROFILE, email: "maya@example.com", role: "Admin", familyId: "f2" }));
  });

  it("cannot create a family with other members, invites or another creator", async () => {
    const { db } = as("newbie");
    await setDoc(doc(db, "users/newbie"), { ...PROFILE, email: "newbie@example.com", role: "Admin", familyId: "f2" });
    await assertFails(setDoc(doc(db, "families/f2"), { createdBy: "newbie", members: ["newbie", "maya"], invites: [] }));
    await assertFails(setDoc(doc(db, "families/f2"), { createdBy: "newbie", members: ["newbie"], invites: ["x@example.com"] }));
    await assertFails(setDoc(doc(db, "families/f2"), { createdBy: "maya", members: ["newbie"], invites: [] }));
    await assertFails(setDoc(doc(db, "families/f3"), { createdBy: "newbie", members: ["newbie"], invites: [] })); // not their familyId
  });
});

describe("first sign-in, invited", () => {
  const joinRaman = (db: Firestore) =>
    updateDoc(doc(db, "families/raman"), { members: arrayUnion("dave"), invites: arrayRemove("dave@example.com") });

  it("finds the inviting family, joins it, then creates a Member profile", async () => {
    const { db } = as("dave", "dave@example.com");
    const found = await assertSucceeds(getDocs(query(collection(db, "families"), where("invites", "array-contains", "dave@example.com"))));
    expect(found.docs.map((d) => d.id)).toEqual(["raman"]);
    await assertSucceeds(joinRaman(db));
    await assertSucceeds(setDoc(doc(db, "users/dave"), { ...PROFILE, email: "dave@example.com", role: "Member", familyId: "raman" }));
    await assertSucceeds(getDoc(doc(db, "families/raman")));
  });

  it("Google may return the email in mixed case", async () => {
    const { db } = as("dave", "Dave@Example.com");
    await assertSucceeds(joinRaman(db));
  });

  it("cannot search for other families' invites", async () => {
    const { db } = as("dave", "dave@example.com");
    await assertFails(getDocs(collection(db, "families")));
    await assertFails(getDocs(query(collection(db, "families"), where("invites", "array-contains", "someone@example.com"))));
  });

  it("cannot join uninvited, with an unverified email, or once they have a profile", async () => {
    await assertFails(joinRaman(as("dave", "eve@example.com").db));
    await assertFails(joinRaman(as("dave", "dave@example.com", false).db));
    await assertFails(
      updateDoc(doc(as("zed", "dave@example.com").db, "families/raman"), { members: arrayUnion("zed"), invites: arrayRemove("dave@example.com") })
    );
  });

  it("cannot bring anyone else in, remove members or keep the invite", async () => {
    const { db } = as("dave", "dave@example.com");
    const fam = doc(db, "families/raman");
    await assertFails(updateDoc(fam, { members: arrayUnion("dave", "mallory"), invites: arrayRemove("dave@example.com") }));
    await assertFails(updateDoc(fam, { members: ["dave"], invites: [] }));
    await assertFails(updateDoc(fam, { members: arrayUnion("dave") }));
  });

  it("cannot create a Member profile for a family that hasn't added them", async () => {
    await assertFails(setDoc(doc(as("dave", "dave@example.com").db, "users/dave"), { ...PROFILE, email: "dave@example.com", role: "Member", familyId: "raman" }));
  });
});

describe("families/{id}", () => {
  it("members can read their family; others cannot", async () => {
    await assertSucceeds(getDoc(doc(as("arjun").db, "families/raman")));
    await assertFails(getDoc(doc(as("zed").db, "families/raman")));
    await assertFails(getDoc(doc(anon().db, "families/raman")));
  });

  it("the Admin adds and removes invites", async () => {
    const fam = doc(as("maya").db, "families/raman");
    await assertSucceeds(updateDoc(fam, { invites: arrayUnion("eve@example.com") }));
    await assertSucceeds(updateDoc(fam, { invites: arrayRemove("dave@example.com") }));
  });

  it("a Member cannot invite, and an Admin cannot invite into another family", async () => {
    await assertFails(updateDoc(doc(as("arjun").db, "families/raman"), { invites: arrayUnion("eve@example.com") }));
    await assertFails(updateDoc(doc(as("zed").db, "families/raman"), { invites: arrayUnion("eve@example.com") }));
  });

  it("linkRevocation is server-only: no client, not even an Admin, sets or clears it", async () => {
    const fam = doc(as("maya").db, "families/raman");
    await assertFails(updateDoc(fam, { linkRevocation: null }));
    await assertFails(updateDoc(fam, { linkRevocation: { id: "x", folders: [] } }));
    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore() as unknown as Firestore, "families/raman"), { linkRevocation: { id: "r1", folders: ["documents/arjun/"] } });
    });
    await assertFails(updateDoc(fam, { linkRevocation: deleteField() }));
    // Everyday Admin edits still work while it's set, and members can read it.
    await assertSucceeds(updateDoc(fam, { invites: arrayUnion("eve@example.com") }));
    await assertSucceeds(getDoc(doc(as("arjun").db, "families/raman")));
  });

  it("the Admin names the family, renames it and resets it to the default", async () => {
    const fam = doc(as("maya").db, "families/raman");
    await assertSucceeds(updateDoc(fam, { name: "The Ramans" }));
    await assertSucceeds(updateDoc(fam, { name: "x".repeat(40) }));
    await assertSucceeds(updateDoc(fam, { name: deleteField() }));
  });

  it("the family name: Admin only, a trimmed string of 1-40 characters", async () => {
    await assertFails(updateDoc(doc(as("arjun").db, "families/raman"), { name: "Arjun's" }));
    await assertFails(updateDoc(doc(as("zed").db, "families/raman"), { name: "Zed's" }));
    const fam = doc(as("maya").db, "families/raman");
    await assertFails(updateDoc(fam, { name: "" }));
    await assertFails(updateDoc(fam, { name: "   " }));
    await assertFails(updateDoc(fam, { name: " The Ramans" }));
    await assertFails(updateDoc(fam, { name: "x".repeat(41) }));
    await assertFails(updateDoc(fam, { name: 42 }));
    await assertFails(updateDoc(fam, { name: "Ramans", members: arrayUnion("zed") }));
  });

  it("an invited user joining a named family still works", async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore() as unknown as Firestore, "families/raman"), { name: "The Ramans" });
    });
    await assertSucceeds(
      updateDoc(doc(as("dave").db, "families/raman"), { members: arrayUnion("dave"), invites: arrayRemove("dave@example.com") })
    );
  });

  it("even the Admin cannot change members or the creator, or delete the family (server only)", async () => {
    const fam = doc(as("maya").db, "families/raman");
    await assertFails(updateDoc(fam, { members: arrayRemove("arjun") }));
    await assertFails(updateDoc(fam, { members: arrayUnion("zed") }));
    await assertFails(updateDoc(fam, { createdBy: "arjun" }));
    await assertFails(deleteDoc(fam));
  });

  it("the old documents subcollection is closed", async () => {
    await assertFails(getDoc(doc(as("maya").db, "families/raman/documents/x")));
    await assertFails(setDoc(doc(as("maya").db, "families/raman/documents/x"), { title: "x" }));
  });
});

describe("after the server removes a member (api/membership.ts)", () => {
  // The Admin SDK's writes, which bypass rules: arjun moves into a vault of his own.
  const removeArjun = () =>
    env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore() as unknown as Firestore;
      await updateDoc(doc(db, "families/raman"), { members: ["maya"] });
      await setDoc(doc(db, "families/arjun_solo"), { createdBy: "arjun", members: ["arjun"], invites: [] });
      await updateDoc(doc(db, "users/arjun"), { familyId: "arjun_solo", role: "Admin" });
    });

  it("the removed member loses the family, and keeps their own vault", async () => {
    await removeArjun();
    const { db, storage } = as("arjun");
    await assertFails(getDoc(doc(db, "families/raman")));
    await assertFails(getDoc(doc(db, "users/maya")));
    await assertSucceeds(getDoc(doc(db, "families/arjun_solo")));
    await assertSucceeds(getDoc(doc(db, "users/arjun")));
    await assertSucceeds(getBytes(ref(storage, "documents/arjun/PERSONAL/d1/passport.pdf")));
    // As the Admin of their own vault they can invite people there.
    await assertSucceeds(updateDoc(doc(db, "families/arjun_solo"), { invites: arrayUnion("friend@example.com") }));
  });

  it("the family loses the removed member's records and files", async () => {
    await removeArjun();
    const { db, storage } = as("maya");
    await assertFails(getDoc(doc(db, "users/arjun")));
    await assertFails(getBytes(ref(storage, "documents/arjun/PERSONAL/d1/passport.pdf")));
  });
});

describe("Storage documents/{owner}/...", () => {
  const FILE = "documents/arjun/PERSONAL/d1/passport.pdf";

  it("the owner uploads, reads and deletes their files", async () => {
    const { storage } = as("arjun");
    await assertSucceeds(uploadBytes(ref(storage, "documents/arjun/PERSONAL/d2/a.pdf"), new Uint8Array([1])));
    await assertSucceeds(getBytes(ref(storage, FILE)));
    await assertSucceeds(deleteObject(ref(storage, FILE)));
  });

  it("family members can read, but not upload into or delete from someone else's folder", async () => {
    const { storage } = as("maya");
    await assertSucceeds(getBytes(ref(storage, FILE)));
    await assertFails(uploadBytes(ref(storage, "documents/arjun/PERSONAL/d9/x.pdf"), new Uint8Array([1])));
    await assertFails(deleteObject(ref(storage, FILE)));
  });

  it("other families and anonymous visitors get nothing", async () => {
    await assertFails(getBytes(ref(as("zed").storage, FILE)));
    await assertFails(getBytes(ref(anon().storage, FILE)));
    await assertFails(uploadBytes(ref(anon().storage, "documents/anon/x.pdf"), new Uint8Array([1])));
  });

  it("nobody can list a folder, not even its owner: files are reached by the path in their record", async () => {
    await assertFails(listAll(ref(as("arjun").storage, "documents/arjun")));
    await assertFails(list(ref(as("arjun").storage, "documents/arjun/PERSONAL/d1")));
    await assertFails(listAll(ref(as("maya").storage, "documents/arjun")));
    await assertFails(listAll(ref(as("zed").storage, "documents/arjun")));
  });

  it("nothing outside documents/ is readable or writable", async () => {
    await assertFails(uploadBytes(ref(as("arjun").storage, "public/x.txt"), new Uint8Array([1])));
  });
});

describe("households/{familyId}: the family's shared vault", () => {
  const seedHousehold = () =>
    env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore() as unknown as Firestore, "households/raman"), { documents: { HOME: [] }, passwords: [] });
      await uploadBytes(ref(ctx.storage() as unknown as FirebaseStorage, "household/raman/HOME/h1/deed.pdf"), new Uint8Array([1]));
    });

  it("any member creates it with content only, and any member reads and edits it", async () => {
    const arjun = as("arjun").db;
    await assertSucceeds(setDoc(doc(arjun, "households/raman"), {}));
    await assertSucceeds(updateDoc(doc(arjun, "households/raman"), { "documents.HOME": [], customCategories: [] }));
    const maya = as("maya").db;
    await assertSucceeds(getDoc(doc(maya, "households/raman")));
    await assertSucceeds(updateDoc(doc(maya, "households/raman"), { "documents.HOME": [] }));
  });

  it("shared passwords are retired: nobody adds or changes them; only an Admin deletes the list", async () => {
    const arjun = as("arjun").db;
    await assertFails(setDoc(doc(arjun, "households/raman"), { passwords: [] }));
    await seedHousehold(); // has the old list
    const maya = as("maya").db;
    for (const db of [arjun, maya]) {
      await assertFails(updateDoc(doc(db, "households/raman"), { passwords: arrayUnion({ id: "p1" }) }));
      await assertFails(updateDoc(doc(db, "households/raman"), { passwords: [{ id: "x" }] }));
    }
    // Documents still change while the old list is there.
    await assertSucceeds(updateDoc(doc(arjun, "households/raman"), { "documents.HOME": [] }));
    await assertFails(updateDoc(doc(arjun, "households/raman"), { passwords: deleteField() }));
    await assertFails(updateDoc(doc(as("zed").db, "households/raman"), { passwords: deleteField() }));
    // The Admin moves them into their own vault and deletes the list, in one transaction.
    await assertSucceeds(setDoc(doc(maya, "vaults/maya"), VAULT));
    await assertSucceeds(
      runTransaction(maya, async (tx) => {
        await tx.get(doc(maya, "households/raman"));
        await tx.get(doc(maya, "vaults/maya"));
        tx.update(doc(maya, "vaults/maya"), { entries: [ENTRY], legacyNotice: true });
        tx.update(doc(maya, "households/raman"), { passwords: deleteField() });
      })
    );
  });

  it("a member can read it before it exists (Home listens to it from the start)", async () => {
    await assertSucceeds(getDoc(doc(as("arjun").db, "households/raman")));
    await assertFails(getDoc(doc(as("zed").db, "households/raman")));
  });

  it("only content fields: nothing that looks like membership", async () => {
    await seedHousehold();
    const db = as("arjun").db;
    await assertFails(updateDoc(doc(db, "households/raman"), { members: ["arjun"] }));
    await assertFails(setDoc(doc(db, "households/other_fam"), { role: "Admin" }));
  });

  it("nobody deletes it, or lists households", async () => {
    await seedHousehold();
    await assertFails(deleteDoc(doc(as("maya").db, "households/raman")));
    await assertFails(getDocs(collection(as("maya").db, "households")));
  });

  it("other families, strangers and anonymous visitors get nothing", async () => {
    await seedHousehold();
    await assertFails(getDoc(doc(as("zed").db, "households/raman")));
    await assertFails(setDoc(doc(as("zed").db, "households/raman"), {}));
    await assertFails(getDoc(doc(as("stranger").db, "households/raman")));
    await assertFails(getDoc(doc(anon().db, "households/raman")));
  });

  it("a member's own household id can't be borrowed for another family", async () => {
    // zed is in 'other'; he can't create a Household for raman, nor for a family that doesn't exist.
    await assertFails(setDoc(doc(as("zed").db, "households/nope"), {}));
  });

  it("Storage: members read, upload and delete; others get nothing", async () => {
    await seedHousehold();
    const FILE = "household/raman/HOME/h1/deed.pdf";
    const arjun = as("arjun").storage;
    await assertSucceeds(getBytes(ref(arjun, FILE)));
    await assertSucceeds(uploadBytes(ref(arjun, "household/raman/HOME/h2/a.pdf"), new Uint8Array([1])));
    await assertSucceeds(deleteObject(ref(as("maya").storage, "household/raman/HOME/h2/a.pdf")));
    await assertFails(getBytes(ref(as("zed").storage, FILE)));
    await assertFails(uploadBytes(ref(as("zed").storage, "household/raman/x.pdf"), new Uint8Array([1])));
    await assertFails(deleteObject(ref(as("zed").storage, FILE)));
    await assertFails(getBytes(ref(anon().storage, FILE)));
    // Reached by path only: listing the Household's folder is refused.
    await assertFails(listAll(ref(arjun, "household/raman")));
  });

  it("someone removed from the family loses the Household at once", async () => {
    await seedHousehold();
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore() as unknown as Firestore;
      await updateDoc(doc(db, "families/raman"), { members: ["maya"] });
      await setDoc(doc(db, "families/arjun_solo"), { createdBy: "arjun", members: ["arjun"], invites: [] });
      await updateDoc(doc(db, "users/arjun"), { familyId: "arjun_solo", role: "Admin" });
    });
    const { db, storage } = as("arjun");
    await assertFails(getDoc(doc(db, "households/raman")));
    await assertFails(updateDoc(doc(db, "households/raman"), { passwords: [] }));
    await assertFails(getBytes(ref(storage, "household/raman/HOME/h1/deed.pdf")));
    await assertFails(uploadBytes(ref(storage, "household/raman/x.pdf"), new Uint8Array([1])));
  });

  it("a uid still listed in members but whose record moved on gets nothing", async () => {
    await seedHousehold();
    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore() as unknown as Firestore, "users/arjun"), { familyId: "elsewhere" });
    });
    await assertFails(getDoc(doc(as("arjun").db, "households/raman")));
    await assertFails(getBytes(ref(as("arjun").storage, "household/raman/HOME/h1/deed.pdf")));
  });
});
