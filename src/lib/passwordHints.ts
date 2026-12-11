/** Pure helpers for the password vault UI. */

export const cleanSite = (site: string) => site.replace(/^https?:\/\//i, "").replace(/^www\./i, "").trim();

/** Distinct hues; a site always gets the same one. */
const SITE_HUES = [255, 30, 150, 330, 80, 200, 300, 18, 110, 230] as const;

/** FNV-1a over the cleaned site name, so similar names still spread out. */
export function siteHue(site: string): number {
  let h = 0x811c9dc5;
  for (const ch of cleanSite(site).toLowerCase()) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193);
  return SITE_HUES[(h >>> 0) % SITE_HUES.length];
}

/** -1 for empty, else 0-3 from length and character variety. A hint, not a guarantee. */
export function scorePassword(password: string): number {
  if (!password) return -1;
  const variety = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((re) => re.test(password)).length;
  let score = 0;
  if (password.length >= 8) score++;
  if (password.length >= 12) score++;
  if (variety >= 3) score++;
  if (password.length < 6 || variety === 1) score = Math.min(score, 0);
  return Math.min(score, 3);
}

/** The vault passphrase: long enough to survive an offline guessing attack on vaults/{uid}. */
export const PASSPHRASE_MIN_LENGTH = 12;

/** Too common to count, however long (checked as substrings, case-insensitive). */
const COMMON = ["password", "passphrase", "123456", "qwerty", "letmein", "iloveyou", "familyvault", "abcdef"];

/**
 * -1 for empty, else 0-3 from a rough entropy estimate: length times the
 * size of the character classes used, capped for repeats and common words.
 * A hint, not a guarantee.
 */
export function scorePassphrase(passphrase: string): number {
  if (!passphrase) return -1;
  const chars = [...passphrase];
  const pool =
    (/[a-z]/.test(passphrase) ? 26 : 0) + (/[A-Z]/.test(passphrase) ? 26 : 0) + (/\d/.test(passphrase) ? 10 : 0) + (/[^A-Za-z0-9]/.test(passphrase) ? 33 : 0);
  let bits = chars.length * Math.log2(Math.max(pool, 2));
  const distinct = new Set(chars.map((c) => c.toLowerCase())).size;
  if (distinct <= 4) bits = Math.min(bits, 20);
  else if (distinct < chars.length / 3) bits = Math.min(bits, 45);
  const lower = passphrase.toLowerCase();
  if (COMMON.some((word) => lower.includes(word))) bits -= 30;
  if (chars.length < PASSPHRASE_MIN_LENGTH) bits = Math.min(bits, 49);
  return bits < 50 ? 0 : bits < 65 ? 1 : bits < 80 ? 2 : 3;
}

/** Why `passphrase` can't be used, or null when it can. */
export function passphraseProblem(passphrase: string): string | null {
  if ([...passphrase].length < PASSPHRASE_MIN_LENGTH) return `Use at least ${PASSPHRASE_MIN_LENGTH} characters. A few unrelated words work well.`;
  if (passphrase.trim() !== passphrase) return "Don't start or end with a space.";
  if (scorePassphrase(passphrase) < 2) return "Too easy to guess. Make it longer, or mix in words, digits or symbols.";
  return null;
}

/** Why a new passphrase and its repeat can't be used yet, or null when they can. */
export const passphrasePairProblem = (passphrase: string, confirm: string) =>
  passphraseProblem(passphrase) ?? (confirm !== passphrase ? "The two passphrases don't match." : null);
