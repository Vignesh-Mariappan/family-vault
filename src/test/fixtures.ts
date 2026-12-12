import { authControl, db, fakeUrl, storageControl, type FakeUser } from "./fakeFirebase";

export const ALICE: FakeUser = { uid: "alice", email: "alice@example.com", displayName: "Alice Admin", photoURL: null };
export const BOB: FakeUser = { uid: "bob", email: "bob@example.com", displayName: "Bob Member", photoURL: null };
export const CAROL: FakeUser = { uid: "carol", email: "carol@example.com", displayName: "Carol Member", photoURL: null };

export const FAMILY_ID = "fam1";

export const storedFile = (uid: string, category: string, docId: string, name: string, size = 1000) => {
  const path = `documents/${uid}/${category}/${docId}/${name}`;
  storageControl.objects.set(path, { size, type: name.endsWith(".pdf") ? "application/pdf" : "image/jpeg" });
  return { name, path, type: name.endsWith(".pdf") ? "application/pdf" : "image/jpeg", size };
};

/** A file as records saved it before paths: a download URL (token included), no `path`. */
export const legacyStoredFile = (uid: string, category: string, docId: string, name: string, size = 1000) => {
  const { path, ...file } = storedFile(uid, category, docId, name, size);
  storageControl.objects.get(path)!.token = "legacy-token";
  return { ...file, url: fakeUrl(path, "legacy-token") };
};

export const storedDoc = (uid: string, category: string, id: string, title: string, fileNames = [`${id}.pdf`]) => ({
  id,
  title,
  uploadedAt: "2026-01-15T10:00:00.000Z",
  files: fileNames.map((n) => storedFile(uid, category, id, n)),
});

/** Alice (Admin, signed in), Bob and Carol in one family; Alice has two personal documents. */
export const seedFamily = ({ signIn = true, invites = ["dave@example.com"] }: { signIn?: boolean; invites?: string[] } = {}) => {
  db.set(`families/${FAMILY_ID}`, { createdBy: "alice", members: ["alice", "bob", "carol"], invites });
  db.set("users/alice", {
    email: ALICE.email,
    displayName: ALICE.displayName,
    nickName: "Ally",
    role: "Admin",
    familyId: FAMILY_ID,
    documents: {
      PERSONAL: [storedDoc("alice", "PERSONAL", "d1", "Passport"), storedDoc("alice", "PERSONAL", "d2", "Aadhaar card")],
    },
  });
  db.set("users/bob", {
    email: BOB.email,
    displayName: BOB.displayName,
    nickName: "",
    role: "Member",
    familyId: FAMILY_ID,
    documents: { HEALTH: [storedDoc("bob", "HEALTH", "b1", "Blood report")] },
  });
  db.set("users/carol", { email: CAROL.email, displayName: CAROL.displayName, nickName: "", role: "Member", familyId: FAMILY_ID });
  if (signIn) authControl.setUser(ALICE);
};

/** The family's Household with one shared document (Home → "Boiler warranty") and one login. */
export const seedHousehold = () => {
  const path = `household/${FAMILY_ID}/HOME/h1/boiler.pdf`;
  storageControl.objects.set(path, { size: 2000, type: "application/pdf" });
  db.set(`households/${FAMILY_ID}`, {
    documents: {
      HOME: [{ id: "h1", title: "Boiler warranty", uploadedAt: "2026-01-15T10:00:00.000Z", files: [{ name: "boiler.pdf", path, type: "application/pdf", size: 2000 }] }],
    },
    passwords: [],
  });
};
