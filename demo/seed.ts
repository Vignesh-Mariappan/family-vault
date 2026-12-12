import { STORAGE_KEYS } from "@/lib/localStore";
/**
 * Demo data: a fictional family, so the whole UI can be explored (and
 * screenshotted) without a Firebase project. Everything lives in memory and
 * resets on reload.
 */
import { authControl, authState, db, fakeUrl, storageControl, type FakeUser } from "../src/test/fakeFirebase";
import { encryptPassword } from "../src/lib/legacyCrypto";

const FAMILY = "demo-family";
const MB = 1024 * 1024;

const users: (FakeUser & { nickName: string; role: "Admin" | "Member" })[] = [
  { uid: "maya", email: "maya@example.com", displayName: "Maya Raman", photoURL: null, nickName: "Maya", role: "Admin" },
  { uid: "arjun", email: "arjun@example.com", displayName: "Arjun Raman", photoURL: null, nickName: "", role: "Member" },
  { uid: "leela", email: "leela@example.com", displayName: "Leela Raman", photoURL: null, nickName: "Amma", role: "Member" },
  { uid: "kabir", email: "kabir@example.com", displayName: "Kabir Raman", photoURL: null, nickName: "", role: "Member" },
];

let n = 0;
/** A member's Storage folder, or the Household's for "household". */
const root = (owner: string) => (owner === "household" ? `household/${FAMILY}` : `documents/${owner}`);
const file = (uid: string, category: string, docId: string, name: string, size: number) => {
  const path = `${root(uid)}/${category}/${docId}/${name}`;
  const type = name.endsWith(".pdf") ? "application/pdf" : "image/jpeg";
  storageControl.objects.set(path, { size, type });
  return { name, url: fakeUrl(path), type, size };
};
const doc = (uid: string, category: string, title: string, files: [string, number][], daysAgo: number) => {
  const id = `${uid}-${++n}`;
  return {
    id,
    title,
    uploadedAt: new Date(Date.now() - daysAgo * 86_400_000).toISOString(),
    files: files.map(([name, size]) => file(uid, category, id, name, size)),
  };
};

export function seedDemo() {
  db.set(`families/${FAMILY}`, { createdBy: "maya", members: users.map((u) => u.uid), invites: ["nani@example.com"] });

  const now = new Date();
  const password = (id: string, website: string, username: string, plain: string, notes = "") => ({
    id,
    website,
    username,
    password: encryptPassword(plain),
    notes,
    createdAt: now,
    updatedAt: now,
  });

  db.set("users/maya", {
    email: "maya@example.com",
    displayName: "Maya Raman",
    nickName: "Maya",
    role: "Admin",
    familyId: FAMILY,
    customCategories: [
      { id: "c_vehicle", title: "Vehicle", icon: "Car", createdAt: now.toISOString() },
      { id: "c_pets", title: "Pets", icon: "PawPrint", createdAt: now.toISOString() },
    ],
    documents: {
      PERSONAL: [
        doc("maya", "PERSONAL", "Passport", [["passport-front.jpg", 1.4 * MB], ["passport-back.jpg", 1.2 * MB]], 3),
        doc("maya", "PERSONAL", "Aadhaar card", [["aadhaar.pdf", 420_000]], 40),
        doc("maya", "PERSONAL", "PAN card", [["pan.jpg", 380_000]], 90),
        doc("maya", "PERSONAL", "Driving licence", [["dl.pdf", 610_000]], 12),
      ],
      HEALTH: [
        doc("maya", "HEALTH", "Annual check-up 2026", [["bloodwork.pdf", 2.1 * MB]], 6),
        doc("maya", "HEALTH", "Vaccination card", [["vaccines.jpg", 900_000]], 200),
      ],
      INVESTMENTS: [doc("maya", "INVESTMENTS", "Mutual fund statement", [["mf-q3.pdf", 1.1 * MB]], 20)],
      PROFESSIONAL: [
        doc("maya", "PROFESSIONAL", "Offer letter", [["offer.pdf", 300_000]], 300),
        doc("maya", "PROFESSIONAL", "Payslips 2026", [["jan.pdf", 120_000], ["feb.pdf", 118_000], ["mar.pdf", 121_000]], 2),
      ],
      EDUCATIONAL: [
        doc("maya", "EDUCATIONAL", "MBA degree", [["degree.pdf", 3.4 * MB]], 900),
        // 40 files: for the viewer's thumbnail strip and All files grid.
        doc("maya", "EDUCATIONAL", "Certificates", [["Algorithms-certificate-01.jpg", 180_000], ["Design-certificate-02.jpg", 217_000], ["Finance-certificate-03.jpg", 254_000], ["Statistics-transcript-04.pdf", 420_000], ["Marketing-certificate-05.jpg", 328_000], ["Leadership-certificate-06.jpg", 365_000], ["Python-certificate-07.jpg", 2.6 * MB], ["Data-certificate-08.jpg", 439_000], ["Ethics-transcript-09.pdf", 420_000], ["Accounting-certificate-10.jpg", 513_000], ["Algorithms-certificate-11.jpg", 550_000], ["Design-certificate-12.jpg", 587_000], ["Finance-certificate-13.jpg", 624_000], ["Statistics-transcript-14.pdf", 420_000], ["Marketing-certificate-15.jpg", 698_000], ["Leadership-certificate-16.jpg", 735_000], ["Python-certificate-17.jpg", 772_000], ["Data-certificate-18.jpg", 209_000], ["Ethics-transcript-19.pdf", 420_000], ["Accounting-certificate-20.jpg", 283_000], ["Algorithms-certificate-21.jpg", 2.6 * MB], ["Design-certificate-22.jpg", 357_000], ["Finance-certificate-23.jpg", 394_000], ["Statistics-transcript-24.pdf", 420_000], ["Marketing-certificate-25.jpg", 468_000], ["Leadership-certificate-26.jpg", 505_000], ["Python-certificate-27.jpg", 542_000], ["Data-certificate-28.jpg", 2.6 * MB], ["Ethics-transcript-29.pdf", 420_000], ["Accounting-certificate-30.jpg", 653_000], ["Algorithms-certificate-31.jpg", 690_000], ["Design-certificate-32.jpg", 727_000], ["Finance-certificate-33.jpg", 764_000], ["Statistics-transcript-34.pdf", 420_000], ["Marketing-certificate-35.jpg", 2.6 * MB], ["Leadership-certificate-36.jpg", 275_000], ["Python-certificate-37.jpg", 312_000], ["Data-certificate-38.jpg", 349_000], ["Ethics-transcript-39.pdf", 420_000], ["Accounting-certificate-40.jpg", 423_000]], 30),
      ],
      HOME: [doc("maya", "HOME", "Rental agreement", [["lease.pdf", 1.8 * MB]], 60)],
      c_vehicle: [doc("maya", "c_vehicle", "Car insurance", [["policy.pdf", 700_000]], 15)],
    },
    // Old-style (legacy key) passwords: opening Passwords as Maya shows the
    // vault setup, then moves these into her encrypted vault.
    passwords: [
      password("p1", "netflix.com", "maya@example.com", "Popcorn!2026", "Family plan, 4 screens"),
      password("p2", "Home Wi-Fi", "Raman_5G", "sunflower-terrace-42"),
      password("p3", "hdfcbank.com", "maya.r", "B4nk#Vault", "Netbanking. OTP goes to Maya's phone."),
      password("p4", "github.com", "maya-r", "octo-cat-99"),
    ],
  });
  db.set("users/arjun", {
    email: "arjun@example.com",
    displayName: "Arjun Raman",
    nickName: "",
    role: "Member",
    familyId: FAMILY,
    documents: {
      PERSONAL: [doc("arjun", "PERSONAL", "Passport", [["passport.pdf", 1.6 * MB]], 30)],
      PROFESSIONAL: [doc("arjun", "PROFESSIONAL", "Experience letter", [["exp.pdf", 240_000]], 100)],
      INVESTMENTS: [doc("arjun", "INVESTMENTS", "Home loan sanction", [["loan.pdf", 2.6 * MB]], 50)],
    },
  });
  db.set("users/leela", {
    email: "leela@example.com",
    displayName: "Leela Raman",
    nickName: "Amma",
    role: "Member",
    familyId: FAMILY,
    documents: {
      HEALTH: [
        doc("leela", "HEALTH", "Cardiology report", [["echo.pdf", 3.1 * MB]], 9),
        doc("leela", "HEALTH", "Prescriptions", [["rx1.jpg", 800_000], ["rx2.jpg", 760_000]], 4),
      ],
      HOME: [doc("leela", "HOME", "Property tax receipt", [["tax.pdf", 200_000]], 120)],
    },
  });
  db.set("users/kabir", {
    email: "kabir@example.com",
    displayName: "Kabir Raman",
    nickName: "",
    role: "Member",
    familyId: FAMILY,
    documents: { EDUCATIONAL: [doc("kabir", "EDUCATIONAL", "Grade 10 marksheet", [["marks.pdf", 500_000]], 400)] },
  });

  // The family's shared vault: anyone in the family adds to it and changes it.
  db.set(`households/${FAMILY}`, {
    customCategories: [{ id: "c_utilities", title: "Utilities", icon: "Receipt", createdAt: now.toISOString() }],
    documents: {
      HOME: [
        doc("household", "HOME", "House deed", [["deed.pdf", 2.4 * MB]], 700),
        doc("household", "HOME", "Home insurance", [["policy.pdf", 900_000]], 45),
      ],
      c_utilities: [doc("household", "c_utilities", "Electricity bill (Nov)", [["eb-nov.pdf", 180_000]], 8)],
    },
    passwords: [
      password("h1", "Home Wi-Fi", "Raman_5G", "sunflower-terrace-42", "Router is behind the TV"),
      password("h2", "netflix.com", "family@example.com", "Popcorn!2026", "Family plan, 4 screens"),
    ],
  });

  const params = new URLSearchParams(location.search);
  // ?welcome: Kabir has just joined by invitation, to replay the welcome celebration.
  const who = params.has("welcome") ? users[3] : users[0];
  if (params.has("welcome")) localStorage.setItem(STORAGE_KEYS.welcomePending, who.uid);
  // ?founded: someone new, invited nowhere, signs in from the sign-in screen and creates their own
  // family vault through the real completeSignIn, to replay the "vault created" scene.
  if (params.has("founded")) {
    authState.popupUser = { uid: "isha", email: "isha@example.com", displayName: "Isha Menon", photoURL: null };
    return;
  }
  authState.popupUser = who;
  // ?login starts signed out, to see the sign-in screen.
  if (!params.has("login")) authControl.setUser(who);
}
