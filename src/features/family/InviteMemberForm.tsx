import { useId, useState, type FormEvent } from "react";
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
      await inviteMember(email, familyId);
      toast.success("Success! Family member invited! 🎉");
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
    <div className="w-full max-w-md">
      <form onSubmit={handleSubmit} className="space-y-4" noValidate>
        <div className="grid gap-2">
          <Label htmlFor={inputId} className={showError ? "text-destructive" : undefined}>
            Share vault access
          </Label>
          <Input
            id={inputId}
            type="email"
            placeholder="Add family member’s email"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              setTouched(true);
            }}
            aria-invalid={showError}
            aria-describedby={showError ? errorId : undefined}
          />
          {showError && (
            <p id={errorId} className="text-destructive text-sm">
              Please enter a valid email address.
            </p>
          )}
        </div>
        <Button className="cursor-pointer" type="submit" disabled={!valid || sending}>
          Send Invitation
        </Button>
      </form>
    </div>
  );
}
