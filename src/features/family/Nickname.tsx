import { useState } from "react";
import { Pencil } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NICKNAME_MAX_LENGTH, updateNickname } from "@/services/family.service";

interface NicknameProps {
  uid: string | undefined;
  /** The saved nickname ("" when none). */
  nickname: string;
}

export default function Nickname({ uid, nickname }: NicknameProps) {
  // null = not editing; otherwise the draft being typed.
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const save = async () => {
    if (draft === null || saving || !uid) return;
    if (!draft.trim()) {
      toast.error("Nickname cannot be empty");
      return;
    }
    if (draft.length > NICKNAME_MAX_LENGTH) {
      toast.error(`Nickname cannot exceed ${NICKNAME_MAX_LENGTH} characters`);
      return;
    }
    setSaving(true);
    try {
      await updateNickname(uid, draft);
      toast.success("Nickname updated successfully!");
      setDraft(null);
    } catch (error) {
      console.error("Error updating nickname:", error);
      toast.error("Error updating nickname. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  if (draft !== null) {
    return (
      <div className="flex items-center gap-2">
        <label htmlFor="nickname">Nickname</label>
        <Input
          id="nickname"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={save}
          onKeyDown={(e) => {
            if (e.key === "Enter") void save();
            if (e.key === "Escape") setDraft(null);
          }}
          maxLength={NICKNAME_MAX_LENGTH}
          className="w-64"
          autoFocus
        />
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2">
      <div className="flex flex-col items-center gap-1">
        <div className="text-md">Nickname</div>
        <div className="flex gap-1 items-center justify-center">
          <div className="text-lg font-medium text-white">{nickname || "No nickname set"}</div>
          <Button variant="ghost" size="icon" aria-label="Edit nickname" onClick={() => setDraft(nickname)}>
            <Pencil className="h-4 w-4" />
          </Button>
        </div>
      </div>
    </div>
  );
}
