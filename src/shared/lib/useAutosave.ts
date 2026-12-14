import { useLayoutEffect, useRef } from "react";
import { toast } from "@/shared/ui/Toast";
import { errorMessage } from "@/shared/lib/format";

/** Flushes the pending edit when the form leaves and reports errors even after navigation. */
export function useAutosave<T>(save: (value: T) => Promise<void>, setStatus: (status: string) => void, saved: string) {
  const pending = useRef<(() => void) | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const mounted = useRef(false);
  const revision = useRef(0);

  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      clearTimeout(timer.current);
      pending.current?.();
    };
  }, []);

  return (value: T) => {
    const request = ++revision.current;
    setStatus("Saving…");
    clearTimeout(timer.current);
    pending.current = () => {
      pending.current = null;
      void save(value).then(
        () => {
          if (mounted.current && revision.current === request) setStatus(saved);
        },
        (error) => {
          const message = `Could not save: ${errorMessage(error)}`;
          if (!mounted.current) toast(message, "critical");
          else if (revision.current === request) setStatus(message);
        }
      );
    };
    timer.current = setTimeout(pending.current, 400);
  };
}
