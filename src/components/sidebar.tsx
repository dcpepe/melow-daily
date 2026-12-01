"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const NAV = [
  { href: "/today", label: "Today", soon: false },
  { href: "/proposed", label: "Proposed tasks", soon: true },
  { href: "/board", label: "Board", soon: false },
  { href: "/archive", label: "Archive", soon: false },
];

export function Sidebar({ email, name }: { email: string; name: string | null }) {
  const path = usePathname();
  return (
    <nav aria-label="Main" className="flex flex-[1_1_200px] flex-col gap-1 border-r border-line bg-side px-3 py-[18px]">
      <div className="px-2.5 pt-1.5 text-base font-bold">Melow Daily</div>
      <div className="px-2.5 pb-3.5 text-[13px] text-muted">{name || email}</div>
      {NAV.map((n) =>
        n.soon ? (
          <span
            key={n.href}
            className="flex items-center justify-between rounded-lg px-2.5 py-2 text-faint"
            title="Coming in phase 2"
          >
            {n.label}
            <span className="text-[12px]">Soon</span>
          </span>
        ) : (
          <Link
            key={n.href}
            href={n.href}
            aria-current={path.startsWith(n.href) ? "page" : undefined}
            className={
              "rounded-lg px-2.5 py-2 " +
              (path.startsWith(n.href) ? "bg-[#f0ebe0] font-bold text-[#3f3218]" : "text-[#333] hover:bg-panel")
            }
          >
            {n.label}
          </Link>
        ),
      )}
      <form action="/api/auth/logout" method="post" className="mt-6 border-t border-line px-2.5 pt-3">
        <button type="submit" className="text-[13px] text-muted underline hover:text-ink">
          Sign out
        </button>
      </form>
    </nav>
  );
}
