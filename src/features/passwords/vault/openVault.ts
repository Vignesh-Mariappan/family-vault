import { toast } from "sonner";
import { migrateLegacyPasswords } from "@/services/passwords.service";
import { unlockVault } from "@/hooks/useVault";

/**
 * Keeps the key as the unlocked vault, then moves any legacy
 * users/{uid}.passwords into it. A failed move leaves the old passwords
 * where they were; it's tried again at the next unlock.
 */
export async function openVault(uid: string, key: CryptoKey, legacyCount: number | null) {
  unlockVault(uid, key);
  if (legacyCount === null) return;
  try {
    const moved = await migrateLegacyPasswords(uid, key);
    if (moved) toast.success(`Moved ${moved === 1 ? "your saved password" : `your ${moved} saved passwords`} into your encrypted vault.`);
  } catch (error) {
    console.error("Couldn't move the old passwords into the vault:", error);
    toast.error(error instanceof Error && error.name === "LegacyMigrationError" ? error.message : "Couldn't move your old passwords into the vault yet. We'll try again next time you unlock.");
  }
}
