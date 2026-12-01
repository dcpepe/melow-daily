"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

// One undo bar for the whole app: "Done: <task>. Undo". It stays 6 seconds;
// a newer action replaces it.

type Toast = { id: number; message: string; undo?: () => Promise<unknown> };
type Show = (message: string, undo?: () => Promise<unknown>) => void;

const UndoContext = createContext<Show>(() => {});
export const useUndo = () => useContext(UndoContext);

const SHOW_MS = 6000;

export function UndoProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [toast, setToast] = useState<Toast | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const nextId = useRef(0);

  const show = useCallback<Show>((message, undo) => {
    if (timer.current) clearTimeout(timer.current);
    setFailed(false);
    setToast({ id: ++nextId.current, message, undo });
  }, []);

  useEffect(() => {
    if (!toast || busy) return;
    timer.current = setTimeout(() => setToast(null), SHOW_MS);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [toast, busy]);

  return (
    <UndoContext.Provider value={show}>
      {children}
      <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-5 z-40 flex justify-center px-4">
        {toast && (
          <div
            key={toast.id}
            role="status"
            className="pointer-events-auto flex max-w-[560px] items-center gap-4 rounded-full bg-ink px-4 py-2 text-[13.5px] text-white shadow-lg"
          >
            <span className="min-w-0 truncate">{failed ? "Could not undo that. Try again." : toast.message}</span>
            {toast.undo && (
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await toast.undo!();
                    setToast(null);
                    router.refresh();
                  } catch {
                    setFailed(true);
                  } finally {
                    setBusy(false);
                  }
                }}
                className="shrink-0 font-bold text-[#9dbcf7] underline disabled:opacity-60"
              >
                Undo
              </button>
            )}
            <button type="button" aria-label="Dismiss" onClick={() => setToast(null)} className="shrink-0 text-[#bbb]">
              ×
            </button>
          </div>
        )}
      </div>
    </UndoContext.Provider>
  );
}
