"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
import { Icon } from "./ui";

const NAV = [
  { href: "/today", label: "Today", icon: "today", key: "t" },
  { href: "/board", label: "Board", icon: "board", key: "b" },
  { href: "/archive", label: "Archive", icon: "archive", key: "a" },
];

export function Sidebar({ email, name, todayCount }: { email: string; name: string | null; todayCount: number }) {
  const path = usePathname();
  const router = useRouter();

  // "G" then T, B, A or C jumps between pages (not shown on screen).
  useEffect(() => {
    let armed = 0;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement).closest("input,textarea,select,[contenteditable]")) return;
      const k = e.key.toLowerCase();
      if (k === "g") {
        armed = Date.now();
        return;
      }
      if (Date.now() - armed > 1200) return;
      const to = k === "c" ? "/connections" : NAV.find((n) => n.key === k)?.href;
      if (to) router.push(to);
      armed = 0;
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [router]);

  const item = (href: string, label: string, icon: string, count?: number) => {
    const on = path.startsWith(href);
    return (
      <Link
        key={href}
        href={href}
        aria-current={on ? "page" : undefined}
        className={
          "flex items-center gap-2.5 rounded-[10px] px-2.5 py-[7px] text-[13.5px] " +
          (on ? "bg-acc-bg font-bold text-acc-ink" : "text-muted hover:bg-hover hover:text-ink")
        }
      >
        <Icon name={icon} />
        <span className="max-[700px]:hidden">{label}</span>
        {count ? <span className="ml-auto text-[12px] font-normal max-[700px]:hidden">{count}</span> : null}
      </Link>
    );
  };

  return (
    <nav
      aria-label="Main"
      className="sticky top-0 flex h-screen w-[210px] shrink-0 flex-col gap-0.5 bg-side px-2 py-3 max-[700px]:static max-[700px]:h-auto max-[700px]:w-full max-[700px]:flex-row max-[700px]:items-center max-[700px]:overflow-x-auto"
    >
      <div className="flex items-center gap-2 px-2.5 pt-1 pb-3 max-[700px]:pb-1">
        <span className="grid h-[18px] w-[18px] place-items-center rounded-[5px] bg-ink text-[11px] font-bold text-white">M</span>
        <span className="font-bold max-[700px]:hidden">Melow Daily</span>
      </div>
      {NAV.map((n) => item(n.href, n.label, n.icon, n.href === "/today" ? todayCount : undefined))}
      <div className="mt-auto flex flex-col gap-0.5 max-[700px]:mt-0 max-[700px]:ml-auto max-[700px]:flex-row">
        {item("/connections", "Connections", "plug")}
        <div className="px-2.5 pt-3 text-[12px] text-muted max-[700px]:hidden">
          <div className="truncate">{name || email}</div>
          <form action="/api/auth/logout" method="post">
            <button type="submit" className="underline hover:text-ink">
              Sign out
            </button>
          </form>
        </div>
      </div>
    </nav>
  );
}
