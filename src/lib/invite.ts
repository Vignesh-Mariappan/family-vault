/**
 * Invitation links: the invitation email (api/send-invite.ts) links to
 * /login?invite=<address>, so sign-in knows which Google account is expected.
 */
export const INVITE_PARAM = "invite";

/** The same pattern zod's z.string().email() used before (zod/v4 "practical" email regex). */
const EMAIL_PATTERN = /^(?!\.)(?!.*\.\.)([A-Za-z0-9_'+\-.]*)[A-Za-z0-9_+-]@([A-Za-z0-9][A-Za-z0-9-]*\.)+[A-Za-z]{2,}$/;
export const isValidEmail = (email: string) => email.length <= 254 && EMAIL_PATTERN.test(email);

/** The invited address in a query string ("?invite=..."), lower-cased, or null if absent or not an email. */
export const readInvitedEmail = (search: string): string | null => {
  const raw = new URLSearchParams(search).get(INVITE_PARAM)?.trim().toLowerCase();
  return raw && isValidEmail(raw) ? raw : null;
};
