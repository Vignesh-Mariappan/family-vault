import { useId, useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { passphraseProblem, scorePassphrase } from "@/lib/passwordHints";
import { PasswordStrength } from "../PasswordStrength";

/** One passphrase field with a show/hide toggle. */
export function PassphraseInput({
  label,
  value,
  onChange,
  autoComplete,
  autoFocus,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: "new-password" | "current-password";
  autoFocus?: boolean;
}) {
  const id = useId();
  const [shown, setShown] = useState(false);
  return (
    <div className="grid gap-2">
      <Label htmlFor={id}>{label}</Label>
      <div className="relative">
        <Input
          id={id}
          type={shown ? "text" : "password"}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          autoComplete={autoComplete}
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          autoFocus={autoFocus}
          className="pr-12"
        />
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="absolute right-1 top-1/2 h-9 w-9 -translate-y-1/2 p-0"
          aria-label={shown ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}
          onClick={() => setShown((s) => !s)}
        >
          {shown ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
        </Button>
      </div>
    </div>
  );
}

/** "New passphrase" twice, a strength meter, and what's wrong (once there's something to judge). */
export function NewPassphraseFields({
  passphrase,
  confirm,
  onPassphrase,
  onConfirm,
  autoFocus,
}: {
  passphrase: string;
  confirm: string;
  onPassphrase: (value: string) => void;
  onConfirm: (value: string) => void;
  autoFocus?: boolean;
}) {
  const problem = passphrase ? passphraseProblem(passphrase) : null;
  const mismatch = !problem && confirm && confirm !== passphrase ? "The two passphrases don't match." : null;
  return (
    <div className="grid gap-4">
      <div className="grid gap-2">
        <PassphraseInput label="New passphrase" value={passphrase} onChange={onPassphrase} autoComplete="new-password" autoFocus={autoFocus} />
        <PasswordStrength value={passphrase} scorer={scorePassphrase} />
        {problem && <p className="text-xs text-muted-foreground">{problem}</p>}
      </div>
      <div className="grid gap-2">
        <PassphraseInput label="Repeat the passphrase" value={confirm} onChange={onConfirm} autoComplete="new-password" />
        {mismatch && (
          <p className="text-xs text-destructive" role="alert">
            {mismatch}
          </p>
        )}
      </div>
    </div>
  );
}
