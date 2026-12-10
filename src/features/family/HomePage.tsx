import UserCards from "./UserCards";
import UserLoading from "./UserLoading";
import { useAuthUser } from "@/hooks/useAuth";
import { useFamilyMembers } from "@/hooks/useFamily";
import useScrollToTop from "@/hooks/useScrollToTop";

export default function HomePage() {
  const { profiles, loading, error } = useFamilyMembers();
  const uid = useAuthUser()?.uid;

  useScrollToTop();

  if (loading) return <UserLoading />;
  if (error) return <p>Error loading family data</p>;

  return (
    <section className="flex flex-col gap-4 items-center justify-center">
      <UserCards members={profiles} currentUserId={uid} />
    </section>
  );
}
