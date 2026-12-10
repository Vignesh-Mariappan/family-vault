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
