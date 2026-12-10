const YEAR = new Date().getFullYear();

export default function Footer() {
  return (
    <footer className="w-full p-4 text-center text-sm border-t">
      &copy; {YEAR} <strong className="text-white">FamilyVault</strong>. All rights reserved.
    </footer>
  );
}
