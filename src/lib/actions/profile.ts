"use server";

import { revalidatePath } from "next/cache";
import { db } from "../db";
import { requireUser } from "../session";

/** Called by the browser when its time zone differs from the one stored (travel). */
export async function setTimezone(timeZone: string) {
  const user = await requireUser();
  try {
    new Intl.DateTimeFormat("en", { timeZone }); // throws on an unknown zone
  } catch {
    return;
  }
  if (timeZone === user.timezone) return;
  await db.user.update({ where: { id: user.id }, data: { timezone: timeZone } });
  revalidatePath("/", "layout");
}
