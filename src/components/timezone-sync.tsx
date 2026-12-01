"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { setTimezone } from "@/lib/actions/profile";

/** Keeps "today" and every time on screen in the time zone you are in now. */
export function TimezoneSync({ stored }: { stored: string }) {
  const router = useRouter();
  useEffect(() => {
    const here = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (here && here !== stored) setTimezone(here).then(() => router.refresh());
  }, [stored, router]);
  return null;
}
