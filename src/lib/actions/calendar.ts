"use server";

import { revalidatePath } from "next/cache";
import { db } from "../db";
import { requireUser } from "../session";
import { syncCalendar } from "../calendar-sync";
import { revokeToken } from "../google";
import { decryptToken } from "../token-crypto";

export async function refreshCalendar() {
  const user = await requireUser();
  const result = await syncCalendar(user.id, { force: true });
  revalidatePath("/today");
  revalidatePath("/connections");
  return result;
}

export async function disconnectCalendar() {
  const user = await requireUser();
  const conn = await db.connection.findUnique({
    where: { userId_provider: { userId: user.id, provider: "google" } },
  });
  if (!conn) return;
  try {
    await revokeToken(decryptToken(conn.refreshTokenEnc));
  } catch {
    // revoking is best effort; the local copy is deleted either way
  }
  await db.$transaction([
    db.calendarEvent.deleteMany({ where: { userId: user.id } }),
    db.connection.delete({ where: { id: conn.id } }),
  ]);
  revalidatePath("/today");
  revalidatePath("/connections");
}
