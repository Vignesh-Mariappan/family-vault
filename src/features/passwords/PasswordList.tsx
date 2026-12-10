import { useCallback, useState } from "react";
import { m } from "framer-motion";
import { Globe } from "lucide-react";
import { toast } from "sonner";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { useAuthUser } from "@/hooks/useAuth";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { cn } from "@/lib/utils";
import { deletePassword } from "@/services/passwords.service";
import type { PasswordType } from "@/types";
import PasswordDetails from "./PasswordDetails";

const FADE_IN = { initial: { opacity: 0 }, animate: { opacity: 1 }, transition: { duration: 0.3, ease: "easeOut" as const } };
/** Below Tailwind's sm breakpoint the details open in a dialog. */
const PHONE_QUERY = "(max-width: 639px)";

export default function PasswordList({ passwords }: { passwords: PasswordType[] }) {
  const uid = useAuthUser()?.uid;
  const isMobile = useMediaQuery(PHONE_QUERY);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  // The chosen entry while it exists; otherwise the first one.
  const selected = passwords.find((p) => p.id === selectedId) ?? passwords[0] ?? null;

  const select = (password: PasswordType) => {
    setSelectedId(password.id);
    if (isMobile) setDialogOpen(true);
  };

  const handleDelete = useCallback(
    async (password: PasswordType) => {
      if (!uid) return;
      try {
        await deletePassword(uid, password.id);
        toast.success("Deleted password from the vault successfully!");
      } catch (error) {
        console.error("Error deleting password:", error);
        toast.error("Error deleting password from the vault");
      }
    },
    [uid]
  );

  return (
    <section className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-start">
      <m.div {...FADE_IN} className="sm:col-span-1 flex flex-col gap-2">
        {passwords.map((p) => {
          const isSelected = !isMobile && selected?.id === p.id;
          return (
            <Card
              key={p.id}
              className={cn("cursor-pointer transition-all py-3 bg-transparent", isSelected ? "border-white bg-white/5" : "hover:bg-muted/20")}
              onClick={() => select(p)}
            >
              <CardContent className="flex items-center gap-4 px-3">
                <div className={cn(isMobile ? "p-3" : "p-2", "bg-transparent rounded-md")}>
                  <Globe className={cn(isMobile ? "h-6 w-6" : "h-5 w-5", "text-white")} />
                </div>
                <div className="truncate">
                  <p className={cn("font-semibold truncate", !isMobile && "text-sm")}>{p.website}</p>
                  <p className="text-xs text-muted-foreground truncate">{p.username}</p>
                </div>
              </CardContent>
            </Card>
          );
        })}
      </m.div>

      {!isMobile && (
        <div className="sm:col-span-2">
          {selected ? (
            <PasswordDetails key={selected.id} password={selected} compact={false} onDelete={handleDelete} />
          ) : (
            <Card className="h-full flex items-center justify-center bg-transparent p-8">
              <div className="text-center">
                <p className="text-muted-foreground">Select a password to view details</p>
              </div>
            </Card>
          )}
        </div>
      )}

      {isMobile && selected && (
        <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
          <DialogContent className="p-2 [&>button]:hidden bg-blur-image" aria-describedby={undefined}>
            <DialogTitle className="sr-only">{selected.website}</DialogTitle>
            <PasswordDetails key={selected.id} password={selected} compact onDelete={handleDelete} />
          </DialogContent>
        </Dialog>
      )}
    </section>
  );
}
