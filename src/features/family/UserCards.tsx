import type { UserProfile } from "@/types";
import HouseholdCard from "./HouseholdCard";
import UserCard from "./UserCard";

interface UserCardsProps {
  members: readonly UserProfile[];
  currentUserId: string | undefined;
}

export default function UserCards({ members, currentUserId }: UserCardsProps) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      <HouseholdCard />
      {members.map((member, index) => (
        <UserCard key={member.uid} member={member} index={index} isCurrentUser={member.uid === currentUserId} />
      ))}
    </div>
  );
}
