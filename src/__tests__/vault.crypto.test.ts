/**
 * The password vault's cryptography (lib/vaultCrypto.ts), the in-memory key
 * store (stores/vaultKeyStore.ts) and the vault services, below the UI.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DamagedEntryError,
  InvalidRecoveryKeyError,
  KDF_ITERATIONS,
  WrongSecretError,
  createVaultKeys,
  decryptEntry,
  encryptEntry,
  formatRecoveryKey,
  kdfSettings,
  openWithPassphrase,
  openWithRecoveryKey,
  parseRecoveryKey,
} from "@/lib/vaultCrypto";
import { encryptPassword } from "@/lib/legacyCrypto";
import { passphraseProblem, scorePassphrase } from "@/lib/passwordHints";
import {
  LegacyMigrationError,
  VaultExistsError,
  addVaultEntry,
  changePassphrase,
  migrateLegacyPasswords,
  prepareVault,
  recoverVault,
  saveNewVault,
  unlockWithPassphrase,
} from "@/services/passwords.service";
import { HIDDEN_LOCK_MS, IDLE_LOCK_MS, getVaultKey, getVaultKeyState, lockVault, subscribeVaultKey, unlockVault } from "@/stores/vaultKeyStore";
import { getAuthState, subscribeAuth } from "@/stores/authStore";
import { authControl, db, firestoreControl } from "@/test/fakeFirebase";
import { ALICE, BOB } from "@/test/fixtures";
import { PASSPHRASE, seedVault } from "@/test/vault";
import type { VaultDoc } from "@/types";

const FIELDS = { website: "bank.example", username: "alice01", password: "s3cret!", notes: "PIN is 4321" };
const vaultOf = (uid: string) => db.get(`vaults/${uid}`) as VaultDoc;

describe("vault crypto", () => {
  it("round-trips an entry, encrypting all of it with a fresh IV each time", async () => {
    const { dek } = await createVaultKeys("alice", PASSPHRASE);
    const a = await encryptEntry(dek, "alice", "e1", FIELDS);
    const b = await encryptEntry(dek, "alice", "e1", FIELDS);
    expect(a.iv).not.toBe(b.iv);
    expect(a.ciphertext).not.toBe(b.ciphertext);
    const decoded = atob(a.ciphertext);
    for (const value of Object.values(FIELDS)) expect(decoded).not.toContain(value);
    expect(await decryptEntry(dek, "alice", { id: "e1", ...a })).toEqual(FIELDS);
  });

  it("opens with the passphrase and the recovery key; the keys it hands out can't be exported", async () => {
    const { keys, recoveryKey, dek } = await createVaultKeys("alice", PASSPHRASE);
    expect(dek.extractable).toBe(false);
    await expect(crypto.subtle.exportKey("raw", dek)).rejects.toThrow();
    const sealed = await encryptEntry(dek, "alice", "e1", FIELDS);
    for (const key of [await openWithPassphrase("alice", keys, PASSPHRASE), await openWithRecoveryKey("alice", keys, recoveryKey)]) {
      expect(key.extractable).toBe(false);
      expect(await decryptEntry(key, "alice", { id: "e1", ...sealed })).toEqual(FIELDS);
    }
  });

  it("a wrong passphrase or recovery key fails cleanly", async () => {
    const { keys } = await createVaultKeys("alice", PASSPHRASE);
    await expect(openWithPassphrase("alice", keys, "correct horse battery stapler")).rejects.toBeInstanceOf(WrongSecretError);
    await expect(openWithPassphrase("alice", keys, "")).rejects.toBeInstanceOf(WrongSecretError);
    const other = formatRecoveryKey(new Uint8Array(20).fill(7));
    await expect(openWithRecoveryKey("alice", keys, other)).rejects.toBeInstanceOf(WrongSecretError);
    await expect(openWithRecoveryKey("alice", keys, "not a key")).rejects.toBeInstanceOf(InvalidRecoveryKeyError);
  });

  it("a wrapped key only opens for its owner and purpose, and fails if altered", async () => {
    const { keys, recoveryKey } = await createVaultKeys("alice", PASSPHRASE);
    // The same wrapped key copied into bob's vault.
    await expect(openWithPassphrase("bob", keys, PASSPHRASE)).rejects.toBeInstanceOf(WrongSecretError);
    // The recovery wrap put where the passphrase wrap goes.
    await expect(openWithRecoveryKey("alice", { ...keys, wrappedDekByRecovery: keys.wrappedDekByPassphrase }, recoveryKey)).rejects.toBeInstanceOf(WrongSecretError);
    const data = atob(keys.wrappedDekByPassphrase.data);
    const flipped = btoa(String.fromCharCode(data.charCodeAt(0) ^ 1) + data.slice(1));
    await expect(openWithPassphrase("alice", { ...keys, wrappedDekByPassphrase: { ...keys.wrappedDekByPassphrase, data: flipped } }, PASSPHRASE)).rejects.toBeInstanceOf(WrongSecretError);
  });

  it("a tampered ciphertext, or an entry moved to another id or vault, fails to decrypt", async () => {
    const { dek } = await createVaultKeys("alice", PASSPHRASE);
    const sealed = await encryptEntry(dek, "alice", "e1", FIELDS);
    const bytes = atob(sealed.ciphertext);
    const tampered = btoa(bytes.slice(0, 5) + String.fromCharCode(bytes.charCodeAt(5) ^ 0x20) + bytes.slice(6));
    await expect(decryptEntry(dek, "alice", { id: "e1", iv: sealed.iv, ciphertext: tampered })).rejects.toBeInstanceOf(DamagedEntryError);
    await expect(decryptEntry(dek, "alice", { id: "e2", ...sealed })).rejects.toBeInstanceOf(DamagedEntryError); // swapped AAD: id
    await expect(decryptEntry(dek, "bob", { id: "e1", ...sealed })).rejects.toBeInstanceOf(DamagedEntryError); // swapped AAD: owner
    const other = await encryptEntry(dek, "alice", "e9", FIELDS);
    await expect(decryptEntry(dek, "alice", { id: "e1", iv: other.iv, ciphertext: sealed.ciphertext })).rejects.toBeInstanceOf(DamagedEntryError);
  });

  it("recovery keys: 32 characters in groups of four, read back forgivingly", () => {
    const bytes = crypto.getRandomValues(new Uint8Array(20));
    const key = formatRecoveryKey(bytes);
    expect(key).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){7}[0-9A-HJKMNP-TV-Z]{4}$/);
    expect(parseRecoveryKey(key)).toEqual(bytes);
    expect(parseRecoveryKey(` ${key.toLowerCase().replace(/-/g, " ")} `)).toEqual(bytes);
    expect(parseRecoveryKey(key.replace(/0/g, "O").replace(/1/g, "l"))).toEqual(bytes);
    expect(() => parseRecoveryKey(key.slice(0, -1))).toThrow(InvalidRecoveryKeyError);
    expect(() => parseRecoveryKey(key.slice(0, -1) + "U")).toThrow(InvalidRecoveryKeyError);
  });

  it("uses PBKDF2-SHA256 at 600,000 rounds, stored with the vault; opening uses the stored count", async () => {
    expect(KDF_ITERATIONS).toBe(600_000);
    kdfSettings.iterations = KDF_ITERATIONS;
    const { keys } = await createVaultKeys("alice", PASSPHRASE);
    expect(keys.kdf).toEqual({ name: "PBKDF2", hash: "SHA-256", iterations: 600_000 });
    expect(atob(keys.salt)).toHaveLength(16);
    kdfSettings.iterations = 1_000; // a different current setting doesn't matter for opening
    await expect(openWithPassphrase("alice", keys, PASSPHRASE)).resolves.toBeDefined();
    await expect(openWithPassphrase("alice", { ...keys, kdf: { ...keys.kdf, iterations: 599_999 } }, PASSPHRASE)).rejects.toBeInstanceOf(WrongSecretError);
  });

  it("each vault gets its own salt", async () => {
    const [a, b] = await Promise.all([createVaultKeys("alice", PASSPHRASE), createVaultKeys("alice", PASSPHRASE)]);
    expect(a.keys.salt).not.toBe(b.keys.salt);
  });
});

describe("vault passphrase rules", () => {
  it("needs 12+ characters, no edge spaces, and some strength", () => {
    expect(passphraseProblem("short")).toMatch(/at least 12/);
    expect(passphraseProblem(" correct horse battery")).toMatch(/space/);
    expect(passphraseProblem("aaaaaaaaaaaaaaaa")).toMatch(/easy to guess/);
    expect(passphraseProblem("password1234!")).toMatch(/easy to guess/);
    expect(passphraseProblem("abcdefghijkl")).toMatch(/easy to guess/); // 12 lowercase letters: ~56 bits
    expect(passphraseProblem(PASSPHRASE)).toBeNull();
    expect(passphraseProblem("Tr0ub4dor&3-xyz")).toBeNull();
    expect(scorePassphrase("")).toBe(-1);
    expect(scorePassphrase(PASSPHRASE)).toBe(3);
  });
});

describe("vault services", () => {
  it("setup writes nothing until saved, and refuses a second vault", async () => {
    const prepared = await prepareVault("alice", PASSPHRASE);
    expect(db.get("vaults/alice")).toBeUndefined();
    await saveNewVault("alice", prepared.keys);
    expect(vaultOf("alice")).toMatchObject({ version: 1, entries: [], salt: prepared.keys.salt });
    const again = await prepareVault("alice", "another long passphrase");
    await expect(saveNewVault("alice", again.keys)).rejects.toBeInstanceOf(VaultExistsError);
    expect(vaultOf("alice").salt).toBe(prepared.keys.salt);
  });

  it("changing the passphrase re-wraps the key and leaves every entry as it was", async () => {
    const { dek } = await seedVault("alice", [FIELDS]);
    await addVaultEntry("alice", dek, { ...FIELDS, website: "two.example" });
    const before = vaultOf("alice");
    await expect(changePassphrase("alice", "not the passphrase", "a brand new passphrase")).rejects.toBeInstanceOf(WrongSecretError);
    expect(vaultOf("alice")).toEqual(before);

    await changePassphrase("alice", PASSPHRASE, "a brand new passphrase");
    const after = vaultOf("alice");
    expect(after.entries).toEqual(before.entries);
    expect(after.wrappedDekByRecovery).toEqual(before.wrappedDekByRecovery);
    expect(after.salt).not.toBe(before.salt);
    await expect(unlockWithPassphrase("alice", after, PASSPHRASE)).rejects.toBeInstanceOf(WrongSecretError);
    const key = await unlockWithPassphrase("alice", after, "a brand new passphrase");
    expect((await decryptEntry(key, "alice", after.entries[1])).website).toBe("two.example");
  });

  it("the recovery key unlocks and sets a new passphrase; the old one stops working", async () => {
    const { recoveryKey } = await seedVault("alice", [FIELDS]);
    await expect(recoverVault("alice", formatRecoveryKey(new Uint8Array(20)), "a brand new passphrase")).rejects.toBeInstanceOf(WrongSecretError);
    const key = await recoverVault("alice", recoveryKey.toLowerCase(), "a brand new passphrase");
    expect(key.extractable).toBe(false);
    const vault = vaultOf("alice");
    expect(await decryptEntry(key, "alice", vault.entries[0])).toEqual(FIELDS);
    await expect(unlockWithPassphrase("alice", vault, PASSPHRASE)).rejects.toBeInstanceOf(WrongSecretError);
    await expect(unlockWithPassphrase("alice", vault, "a brand new passphrase")).resolves.toBeDefined();
    // The recovery key itself keeps working.
    await expect(openWithRecoveryKey("alice", vault, recoveryKey)).resolves.toBeDefined();
  });

  it("raising the iteration count re-wraps an older vault at its next unlock", async () => {
    await seedVault("alice", [FIELDS]); // at the test count, 1,000
    kdfSettings.iterations = 2_000;
    const key = await unlockWithPassphrase("alice", vaultOf("alice"), PASSPHRASE);
    expect(vaultOf("alice").kdf.iterations).toBe(2_000);
    expect(await decryptEntry(key, "alice", vaultOf("alice").entries[0])).toEqual(FIELDS);
    await expect(unlockWithPassphrase("alice", vaultOf("alice"), PASSPHRASE)).resolves.toBeDefined();
  });
});

describe("moving legacy passwords into the vault", () => {
  const legacy = (id: string, website: string, plain: string) => ({
    id,
    website,
    username: `${website}-user`,
    password: encryptPassword(plain),
    notes: "",
    createdAt: new Date("2025-03-01T00:00:00Z"),
    updatedAt: new Date("2025-04-01T00:00:00Z"),
  });

  it("moves and deletes them in one go, then does nothing", async () => {
    db.set("users/alice", { familyId: "fam1", passwords: [legacy("p1", "bank.example", "s3cret!"), legacy("p2", "mail.example", "hunter2")] });
    const { dek } = await seedVault("alice");
    expect(await migrateLegacyPasswords("alice", dek)).toBe(2);
    expect(db.get("users/alice")!.passwords).toBeUndefined();
    const vault = vaultOf("alice");
    expect(vault.legacyNotice).toBe(true);
    expect(vault.entries.map((e) => e.id)).toEqual(["p1", "p2"]);
    expect(vault.entries[0]).toMatchObject({ createdAt: "2025-03-01T00:00:00.000Z", updatedAt: "2025-04-01T00:00:00.000Z" });
    expect(await decryptEntry(dek, "alice", vault.entries[1])).toEqual({ website: "mail.example", username: "mail.example-user", password: "hunter2", notes: "" });
    expect(await migrateLegacyPasswords("alice", dek)).toBe(0);
    expect(vaultOf("alice").entries).toHaveLength(2);
  });

  it("an interrupted move writes nothing, and the next one finishes without duplicates", async () => {
    db.set("users/alice", { familyId: "fam1", passwords: [legacy("p1", "bank.example", "s3cret!")] });
    const { dek } = await seedVault("alice");
    firestoreControl.failNextCommit = true;
    await expect(migrateLegacyPasswords("alice", dek)).rejects.toThrow(/interrupted/);
    expect(db.get("users/alice")!.passwords).toHaveLength(1);
    expect(vaultOf("alice").entries).toEqual([]);
    expect(await migrateLegacyPasswords("alice", dek)).toBe(1);
    expect(vaultOf("alice").entries).toHaveLength(1);
  });

  it("skips entries already in the vault, and gives a repeated or missing id a new one", async () => {
    const { dek } = await seedVault("alice", [FIELDS]); // id e1
    db.set("users/alice", {
      passwords: [{ ...legacy("e1", "already.example", "x1") }, legacy("dup", "one.example", "x2"), legacy("dup", "two.example", "x3"), { ...legacy("", "noid.example", "x4") }],
    });
    expect(await migrateLegacyPasswords("alice", dek)).toBe(3);
    const entries = vaultOf("alice").entries;
    expect(new Set(entries.map((e) => e.id)).size).toBe(4);
    const sites = await Promise.all(entries.map(async (e) => (await decryptEntry(dek, "alice", e)).website));
    expect(sites).toEqual([FIELDS.website, "one.example", "two.example", "noid.example"]);
  });

  it("stops, changing nothing, if an old entry can't be decrypted", async () => {
    db.set("users/alice", { passwords: [legacy("p1", "bank.example", "ok"), { ...legacy("p2", "x", "y"), password: "not-crypto-js" }] });
    const { dek } = await seedVault("alice");
    await expect(migrateLegacyPasswords("alice", dek)).rejects.toBeInstanceOf(LegacyMigrationError);
    expect(db.get("users/alice")!.passwords).toHaveLength(2);
    expect(vaultOf("alice").entries).toEqual([]);
  });

  it("an empty old list is just deleted, with no notice", async () => {
    db.set("users/alice", { passwords: [] });
    const { dek } = await seedVault("alice");
    expect(await migrateLegacyPasswords("alice", dek)).toBe(0);
    expect(db.get("users/alice")!.passwords).toBeUndefined();
    expect(vaultOf("alice").legacyNotice).toBeUndefined();
  });
});

describe("the unlocked key (stores/vaultKeyStore.ts)", () => {
  afterEach(() => {
    vi.useRealTimers();
    Reflect.deleteProperty(document, "visibilityState");
  });

  const setVisibility = (state: "visible" | "hidden") => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
    document.dispatchEvent(new Event("visibilitychange"));
  };

  it("holds only non-extractable keys, for one uid", async () => {
    const extractable = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt"]);
    expect(() => unlockVault("alice", extractable)).toThrow(/non-extractable/);
    const { dek } = await createVaultKeys("alice", PASSPHRASE);
    unlockVault("alice", dek);
    expect(getVaultKey("alice")).toBe(dek);
    expect(getVaultKey("bob")).toBeNull();
    lockVault();
    expect(getVaultKey("alice")).toBeNull();
    expect(getVaultKeyState().lockedBy).toBe("manual");
  });

  it("locks after 15 minutes without input; input keeps it open", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    const { dek } = await createVaultKeys("alice", PASSPHRASE);
    unlockVault("alice", dek);
    vi.advanceTimersByTime(IDLE_LOCK_MS - 60_000);
    window.dispatchEvent(new Event("keydown"));
    vi.advanceTimersByTime(IDLE_LOCK_MS - 60_000);
    expect(getVaultKey("alice")).toBe(dek);
    vi.advanceTimersByTime(90_000);
    expect(getVaultKey("alice")).toBeNull();
    expect(getVaultKeyState().lockedBy).toBe("idle");
  });

  it("locks after 5 minutes hidden, checked again when the page comes back (phones pause timers)", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    const { dek } = await createVaultKeys("alice", PASSPHRASE);
    unlockVault("alice", dek);
    setVisibility("hidden");
    vi.advanceTimersByTime(HIDDEN_LOCK_MS - 30_000);
    setVisibility("visible"); // back in time
    expect(getVaultKey("alice")).toBe(dek);

    setVisibility("hidden");
    vi.setSystemTime(Date.now() + HIDDEN_LOCK_MS + 1_000); // the clock moved, but no timer ran
    expect(getVaultKey("alice")).toBe(dek);
    setVisibility("visible");
    expect(getVaultKey("alice")).toBeNull();
    expect(getVaultKeyState().lockedBy).toBe("hidden");
  });

  it("locks when the account changes or signs out", async () => {
    const stop = subscribeAuth(() => {});
    authControl.setUser(ALICE);
    await vi.waitFor(() => expect(getAuthState().user?.uid).toBe("alice"));
    const { dek } = await createVaultKeys("alice", PASSPHRASE);
    unlockVault("alice", dek);
    const changes = vi.fn();
    const off = subscribeVaultKey(changes);

    authControl.setUser(BOB);
    await vi.waitFor(() => expect(getAuthState().user?.uid).toBe("bob"));
    expect(getVaultKeyState()).toMatchObject({ key: null, uid: null, lockedBy: "account" });
    expect(changes).toHaveBeenCalled();

    unlockVault("bob", (await createVaultKeys("bob", PASSPHRASE)).dek);
    authControl.setUser(null);
    await vi.waitFor(() => expect(getAuthState().user).toBeNull());
    expect(getVaultKeyState().key).toBeNull();
    off();
    stop();
  });
});
