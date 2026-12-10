import { memo } from "react";
import { Link } from "react-router-dom";
import { Avatar, AvatarFallback, AvatarImage } from "@radix-ui/react-avatar";
import { m } from "framer-motion";
import { KeyRound, User, Vault } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardTitle } from "@/components/ui/card";
import { memberName } from "@/hooks/useFamily";
import type { UserProfile } from "@/types";

interface UserCardProps {
  member: UserProfile;
  /** Position in the list: cards fade in one after another. */
  index: number;
  isCurrentUser: boolean;
}

function UserCard({ member, index, isCurrentUser }: UserCardProps) {
  const name = memberName(member);
  const linkState = { userDisplayName: name };

  return (
    <m.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.3, delay: index * 0.2 }}
      className="w-full min-w-72 sm:min-w-84 max-w-96"
    >
      <Card className="w-full liquid-glass-ui">
        <CardContent className="flex flex-col items-center p-2">
          <Avatar className="rounded-full w-20 h-20 mb-2 border-2 border-white flex items-center justify-center">
            {member.photoURL && <AvatarImage className="rounded-full w-full h-full" src={member.photoURL} alt={member.displayName} />}
            <AvatarFallback>
              <User className="w-8 h-8 text-white" />
            </AvatarFallback>
          </Avatar>
          <CardTitle className="text-lg">{name}</CardTitle>
          <div className="flex flex-col w-full justify-center items-center">
            {/* asChild: one focusable link styled as a button (no button nested in a link). */}
            <Button asChild variant="default" className="cursor-pointer w-42 mt-4">
              <Link to={`/categories/${member.uid}/`} state={linkState}>
                Document Vault <Vault size={24} />
              </Link>
            </Button>
            {isCurrentUser && (
              <Button asChild variant="secondary" className="cursor-pointer w-42 mt-4">
                <Link to={`/password-vault/${member.uid}`} state={linkState}>
                  Password Vault <KeyRound size={24} />
                </Link>
              </Button>
            )}
          </div>
        </CardContent>
      </Card>
    </m.div>
  );
}

export default memo(UserCard);
