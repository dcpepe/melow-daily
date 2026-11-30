import { getBoard } from "@/lib/board";
import { requireUserOrRedirect } from "@/lib/session";
import { Board } from "@/components/board";

export const dynamic = "force-dynamic";

/** Today's date in the user's time zone, so server and browser agree on "Today". */
function todayIn(timeZone: string) {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(
    new Date(),
  );
}

export default async function BoardPage() {
  const user = await requireUserOrRedirect();
  const data = await getBoard();
  return <Board data={data} meId={user.id} todayYmd={todayIn(user.timezone)} />;
}
