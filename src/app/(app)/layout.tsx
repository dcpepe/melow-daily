import { requireUserOrRedirect } from "@/lib/session";
import { Sidebar } from "@/components/sidebar";
import { UndoProvider } from "@/components/undo";
import { TimezoneSync } from "@/components/timezone-sync";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUserOrRedirect();
  return (
    <UndoProvider>
      <TimezoneSync stored={user.timezone} />
      <div className="flex min-h-screen flex-wrap">
        <Sidebar email={user.email} name={user.name} />
        <main className="min-w-0 flex-[999_1_560px] pb-14">{children}</main>
      </div>
    </UndoProvider>
  );
}
