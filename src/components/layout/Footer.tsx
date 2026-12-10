import { VaultMark } from "@/components/brand/VaultMark";

const YEAR = new Date().getFullYear();

export default function Footer() {
  return (
    <footer className="mt-16 flex flex-col items-center gap-3 text-center text-xs text-muted-foreground">
      <VaultMark className="h-7 w-7 opacity-70" />
      <p>
        &copy; {YEAR} <strong className="font-semibold text-foreground">FamilyVault</strong>. All rights reserved.
      </p>
    </footer>
  );
}
