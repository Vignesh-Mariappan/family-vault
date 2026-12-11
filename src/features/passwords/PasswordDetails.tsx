import { memo, useId, useMemo, useState } from "react";
import { Copy, Eye, EyeOff, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { decryptPassword } from "@/lib/crypto";
import { formatTimestamp } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { PasswordType } from "@/types";
import { siteHue } from "@/lib/passwordHints";
import { SiteMonogram } from "./siteMonogram";

const FIELD = "min-w-0 flex-1 truncate rounded-2xl bg-secondary/70 px-4 py-3 text-sm";
const ICON_BUTTON = "h-11 w-11 shrink-0 cursor-pointer rounded-2xl bg-secondary/70 hover:bg-accent";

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
  /** Omitted when the viewer can't change this vault: no Delete button. */
  onDelete?: (password: PasswordType) => void;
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
    <Card
      style={{ "--hue": siteHue(password.website) } as React.CSSProperties}
      className={cn("relative gap-0 overflow-hidden py-0 animate-rise", compact && "border-none shadow-none")}
    >
      {/* Header band tinted with the site's hue. */}
      <div className="hue-tile flex items-center gap-4 !rounded-none !border-x-0 !border-t-0 px-5 py-5 sm:px-6">
        <SiteMonogram site={password.website} className="h-14 w-14 text-2xl" />
        <div className="min-w-0 flex-1">
          <p className="kicker">Login</p>
          <h3 className="truncate font-display text-xl font-semibold tracking-tight">{password.website}</h3>
        </div>
        {onDelete && (
          <Button
            variant="destructive"
            size="icon"
            aria-label="Delete password"
            className={cn("cursor-pointer", compact && "mr-8")}
            onClick={() => onDelete(password)}
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        )}
      </div>

      <div className="flex flex-col gap-5 px-5 py-5 sm:px-6">
        <div className="flex flex-col gap-2">
          <Label htmlFor={ids.username} className="kicker">
            Username / Email / Phone number
          </Label>
          <div className="flex items-center gap-2">
            <div className={cn(FIELD, "select-none")} id={ids.username}>
              {password.username}
            </div>
            <Button variant="ghost" className={ICON_BUTTON} size="icon" aria-label="Copy username" onClick={() => copy(password.username)}>
              <Copy className="h-4 w-4" />
            </Button>
          </div>
        </div>

        <div className="flex flex-col gap-2">
          <Label htmlFor={ids.password} className="kicker">
            Password
          </Label>
          <div className="flex items-center gap-2">
            <div id={ids.password} className={cn(FIELD, "select-none font-mono tracking-wider", revealed && "text-signal")}>
              {revealed ? plain : "••••••••"}
            </div>
            <Button
              variant="ghost"
              className={ICON_BUTTON}
              size="icon"
              aria-label={revealed ? "Hide password" : "Show password"}
              onClick={() => setRevealed((r) => !r)}
            >
              {revealed ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </Button>
            <Button
              variant="ghost"
              className={cn(ICON_BUTTON, "bg-primary text-primary-foreground hover:bg-primary hover:brightness-105")}
              size="icon"
              aria-label="Copy password"
              onClick={() => copy(decryptPassword(password.password))}
            >
              <Copy className="h-4 w-4" />
            </Button>
          </div>
        </div>

        {password.notes && (
          <div className="flex flex-col gap-2">
            <Label htmlFor={ids.notes} className="kicker">
              Notes
            </Label>
            <p id={ids.notes} className="rounded-2xl bg-secondary/70 px-4 py-3 text-sm whitespace-pre-wrap">
              {password.notes}
            </p>
          </div>
        )}

        <div className="flex items-center justify-between border-t pt-4">
          <Label className="kicker">Last Updated</Label>
          <p className="figure text-sm text-muted-foreground">{formatTimestamp(password.updatedAt)}</p>
        </div>
      </div>
    </Card>
  );
}

export default memo(PasswordDetails);
