import { useEffect, useRef, useState } from "react";
import { errorText } from "./network";

export function useOperationRead<T>(read: () => Promise<T>, fallback: string, revision?: bigint) {
  const [value, setValue] = useState<T | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const refresh = useRef<() => void>(() => {});
  useEffect(() => {
    let current = true;
    let running = false;
    let again = false;
    // Show the first answer even if several blocks arrived while it was on the way.
    refresh.current = async () => {
      if (running) { again = true; return; }
      running = true;
      do {
        again = false;
        try {
          const next = await read();
          if (!current) return;
          setValue(next);
          setError("");
        } catch (reason) {
          if (!current) return;
          setError(errorText(reason, fallback));
        }
      } while (again);
      running = false;
    };
    return () => { current = false; };
  }, [read, fallback, attempt]);
  useEffect(() => { refresh.current(); }, [read, fallback, attempt, revision]);
  return { value, error, retry: () => { setError(""); setAttempt(count => count + 1); } };
}
