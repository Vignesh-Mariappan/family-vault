import { useId, useState, type FormEvent } from "react";
import { Mail, Send } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { inviteMember } from "@/services/family.service";

/** The same pattern zod's z.string().email() used before (zod/v4 "practical" email regex). */
const EMAIL_PATTERN = /^(?!\.)(?!.*\.\.)([A-Za-z0-9_'+\-.]*)[A-Za-z0-9_+-]@([A-Za-z0-9][A-Za-z0-9-]*\.)+[A-Za-z]{2,}$/;
const isValidEmail = (email: string) => EMAIL_PATTERN.test(email);

export default function InviteMemberForm({ familyId }: { familyId: string | undefined }) {
  const [email, setEmail] = useState("");
  const [touched, setTouched] = useState(false);
  const [sending, setSending] = useState(false);
  const inputId = useId();
  const errorId = useId();
  const valid = isValidEmail(email);
  const showError = touched && !valid;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!valid || !familyId || sending) return;
    setSending(true);
    try {
      const { emailed } = await inviteMember(email, familyId);
      if (emailed) toast.success(`Invitation sent to ${email.toLowerCase()} 🎉`);
      else toast.warning("Family member invited, but the email couldn't be sent. Use “Resend Invite” in Vault Invites, or tell them to sign in with this address.");
      setEmail("");
      setTouched(false);
    } catch (error) {
      console.error("Error inviting member:", error);
      toast.error("Error inviting family member. Please try again.");
    } finally {
      setSending(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-2" noValidate>
      <Label htmlFor={inputId} className={showError ? "kicker !text-destructive" : "kicker"}>
        Share vault access
      </Label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <Mail className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            id={inputId}
            type="email"
            placeholder="Add family member’s email"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              setTouched(true);
            }}
            className="rounded-full pl-11"
            aria-invalid={showError}
            aria-describedby={showError ? errorId : undefined}
          />
        </div>
        <Button className="h-11 cursor-pointer" type="submit" disabled={!valid || sending}>
          <Send className="h-4 w-4" aria-hidden />
          Send Invitation
        </Button>
      </div>
      {showError && (
        <p id={errorId} className="text-destructive text-sm">
          Please enter a valid email address.
        </p>
      )}
    </form>
  );
}
