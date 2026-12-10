import type { UserProfile } from "@/types";
import UserCard from "./UserCard";

interface UserCardsProps {
  members: readonly UserProfile[];
  currentUserId: string | undefined;
}

export default function UserCards({ members, currentUserId }: UserCardsProps) {
  return (
    <div className="flex flex-col gap-4 justify-center flex-wrap">
      {members.map((member, index) => (
        <UserCard key={member.uid} member={member} index={index} isCurrentUser={member.uid === currentUserId} />
      ))}
    </div>
  );
}
