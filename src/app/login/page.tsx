import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/session";

const ERRORS: Record<string, string> = {
  cancelled: "Sign-in was cancelled.",
  expired: "That sign-in link expired. Please try again.",
  google: "Google could not confirm your account. Please try again.",
  not_allowed: "This Google account does not have access to Melow Daily. Use your melow.ai account.",
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  if (await getCurrentUser()) redirect("/board");
  const { error } = await searchParams;
  const message = error ? ERRORS[error] ?? "Sign-in failed. Please try again." : null;

  return (
    <main className="flex min-h-screen items-center justify-center bg-side px-4">
      <div className="w-full max-w-sm rounded-xl border border-line bg-white p-8">
        <h1 className="text-2xl font-bold tracking-tight">Melow Daily</h1>
        <p className="mt-1 text-muted">Your board, calls and proposed tasks in one place.</p>
        {message && (
          <p role="alert" className="mt-5 rounded-lg bg-danger-bg px-3 py-2 text-[13.5px] text-danger">
            {message}
          </p>
        )}
        <a
          href="/api/auth/google/start"
          className="mt-6 flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-ink px-4 font-bold text-white hover:bg-black"
        >
          Sign in with Google
        </a>
        <p className="mt-4 text-[13px] text-muted">Only melow.ai accounts on the access list can sign in.</p>
      </div>
    </main>
  );
}
