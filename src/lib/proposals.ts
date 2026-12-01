// Pure helpers shared by the Today page and the proposal actions.

type U = { id: string; name: string | null; email: string };

/** Claude names an owner by first name ("Alex") or "me" (the note owner). */
export function resolveOwnerId(hint: string | null, noteOwnerId: string, users: U[]) {
  const h = (hint ?? "").trim().toLowerCase();
  if (!h || h === "me") return noteOwnerId;
  const match = users.find((u) => {
    const first = (u.name?.split(/\s+/)[0] || u.email.split("@")[0]).toLowerCase();
    return first === h || u.email.toLowerCase().split("@")[0] === h || u.name?.toLowerCase() === h;
  });
  return match?.id ?? noteOwnerId;
}
