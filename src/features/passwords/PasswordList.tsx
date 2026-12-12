import { useCallback, useState } from "react";
import { ChevronRight } from "lucide-react";
import { toast } from "sonner";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { cn } from "@/lib/utils";
import type { LoginItem } from "@/hooks/useVault";
import PasswordDetails from "./PasswordDetails";
import { SiteMonogram } from "./siteMonogram";

/** Below Tailwind's sm breakpoint the details open in a dialog. */
const PHONE_QUERY = "(max-width: 639px)";

/**
 * Decrypted logins: a list, and the selected one's details beside it (in a
 * dialog on phones). `onDelete` removes an entry from wherever it's stored.
 */
export default function PasswordList({ passwords, onDelete }: { passwords: LoginItem[]; onDelete: (id: string) => Promise<void> }) {
  const isMobile = useMediaQuery(PHONE_QUERY);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  // The chosen entry while it exists; otherwise the first one.
  const selected = passwords.find((p) => p.id === selectedId) ?? passwords[0] ?? null;

  const select = (password: LoginItem) => {
    setSelectedId(password.id);
    if (isMobile) setDialogOpen(true);
  };

  const handleDelete = useCallback(
    async (password: LoginItem) => {
      try {
        await onDelete(password.id);
        toast.success("Deleted password from the vault successfully!");
      } catch (error) {
        console.error("Error deleting password:", error);
        toast.error("Error deleting password from the vault");
      }
    },
    [onDelete]
  );

  return (
    <section className="grid grid-cols-1 items-start gap-4 sm:grid-cols-5">
      <ul className="flex flex-col gap-2 sm:col-span-2" aria-label="Saved logins">
        {passwords.map((p, index) => {
          const isSelected = !isMobile && selected?.id === p.id;
          return (
            <li key={p.id} className="animate-rise" style={{ animationDelay: `${Math.min(index, 8) * 35}ms` }}>
              <button
                type="button"
                onClick={() => select(p)}
                aria-current={isSelected || undefined}
                className={cn(
                  "group flex w-full cursor-pointer items-center gap-3 rounded-3xl border p-2.5 pr-4 text-left transition-[background-color,border-color,transform] duration-200 active:scale-[0.99] outline-none focus-visible:ring-4 focus-visible:ring-signal/20",
                  isSelected ? "border-signal/50 bg-primary/10" : "border-transparent bg-surface hover:border-border"
                )}
              >
                <SiteMonogram site={p.website} className="h-11 w-11 text-lg" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{p.website}</span>
                  <span className="block truncate text-xs text-muted-foreground">{p.username}</span>
                </span>
                <ChevronRight
                  className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5", isSelected && "text-signal")}
                  aria-hidden
                />
              </button>
            </li>
          );
        })}
      </ul>

      {!isMobile && (
        <div className="sticky top-[calc(env(safe-area-inset-top)+5rem)] sm:col-span-3">
          {selected ? (
            <PasswordDetails key={selected.id} password={selected} compact={false} onDelete={handleDelete} />
          ) : (
            <Card className="h-full flex items-center justify-center p-8">
              <p className="text-muted-foreground">Select a password to view details</p>
            </Card>
          )}
        </div>
      )}

      {isMobile && selected && (
        <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
          <DialogContent className="p-0" aria-describedby={undefined}>
            <DialogTitle className="sr-only">{selected.website}</DialogTitle>
            <PasswordDetails key={selected.id} password={selected} compact onDelete={handleDelete} />
          </DialogContent>
        </Dialog>
      )}
    </section>
  );
}
