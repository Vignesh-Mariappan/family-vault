import { memo, useId, useMemo, useState } from "react";
import { m } from "framer-motion";
import { Copy, Eye, EyeOff, LockKeyhole, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { decryptPassword } from "@/lib/crypto";
import { formatTimestamp } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { PasswordType } from "@/types";

const FIELD = "text-sm flex-1 text-muted-foreground p-2.5 bg-[oklab(1_0_0_/_0.045)] rounded-md";

const copy = async (text: string) => {
  try {
    await navigator.clipboard.writeText(text);
    toast.success("Copied to clipboard!");
  } catch {
    toast.error("Couldn't copy to the clipboard.");
  }
};

interface PasswordDetailsProps {
  password: PasswordType;
  /** Compact layout inside the phone dialog. */
  compact: boolean;
  onDelete: (password: PasswordType) => void;
}

/**
 * One saved login. Keyed by entry id by its parent, so revealing resets when
 * another entry is selected; the password is decrypted only while revealed.
 */
function PasswordDetails({ password, compact, onDelete }: PasswordDetailsProps) {
  const [revealed, setRevealed] = useState(false);
  const plain = useMemo(() => (revealed ? decryptPassword(password.password) : ""), [revealed, password.password]);
  const ids = { username: useId(), password: useId(), notes: useId() };

  return (
    <m.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.3, ease: "easeOut" }}>
      <Card className={cn("bg-transparent", compact && "border-none shadow-none p-2")}>
        <CardHeader className={cn(compact && "p-0")}>
          <CardTitle className="flex items-center justify-between">
            <div className="flex items-center gap-4">
              <div className="hidden sm:block p-3 bg-transparent rounded-md">
                <LockKeyhole className="h-6 w-6 text-white" />
              </div>
              <span className="text-white">{password.website}</span>
            </div>
            <Button variant="destructive" size="icon" aria-label="Delete password" onClick={() => onDelete(password)}>
              <Trash2 className="h-5 w-5" />
            </Button>
          </CardTitle>
        </CardHeader>

        <CardContent className={cn("space-y-6 bg-transparent", compact && "p-0")}>
          <div className="space-y-2">
            <Label htmlFor={ids.username}>Username / Email / Phone number</Label>
            <div className="flex items-center gap-2">
              <div className={cn(FIELD, "select-none")} id={ids.username}>
                {password.username}
              </div>
              <Button variant="outline" className="cursor-pointer" size="icon" aria-label="Copy username" onClick={() => copy(password.username)}>
                <Copy className="h-4 w-4" />
              </Button>
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor={ids.password}>Password</Label>
            <div className="flex items-center gap-2">
              <div id={ids.password} className={cn(FIELD, "select-none")}>
                {revealed ? plain : "••••••••"}
              </div>
              <Button
                variant="outline"
                className="cursor-pointer"
                size="icon"
                aria-label={revealed ? "Hide password" : "Show password"}
                onClick={() => setRevealed((r) => !r)}
              >
                {revealed ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </Button>
              <Button
                variant="outline"
                className="cursor-pointer"
                size="icon"
                aria-label="Copy password"
                onClick={() => copy(decryptPassword(password.password))}
              >
                <Copy className="h-4 w-4" />
              </Button>
            </div>
          </div>

          {password.notes && (
            <div className="space-y-2">
              <Label htmlFor={ids.notes}>Notes</Label>
              <p id={ids.notes} className={FIELD}>
                {password.notes}
              </p>
            </div>
          )}

          <div className="space-y-2">
            <Label>Last Updated</Label>
            <p className="text-sm text-muted-foreground">{formatTimestamp(password.updatedAt)}</p>
          </div>
        </CardContent>
      </Card>
    </m.div>
  );
}

export default memo(PasswordDetails);
