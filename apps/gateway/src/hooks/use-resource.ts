import { useCallback, useEffect, useRef, useState } from "react";

// A focus refresh or a write may overtake an earlier request.
export function useResource<T>(load: () => Promise<T>) {
  const [data, setData] = useState<T>();
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const sequence = useRef(0);
  const current = useRef(load);
  const reload = useCallback(async () => {
    const order = ++sequence.current;
    setLoading(true);
    setFailed(false);
    try {
      const result = await current.current();
      if (order === sequence.current) setData(result);
    } catch {
      if (order === sequence.current) {
        setData(undefined);
        setFailed(true);
      }
    } finally {
      if (order === sequence.current) setLoading(false);
    }
  }, []);
  useEffect(() => {
    current.current = load;
    setData(undefined);
    void reload();
    window.addEventListener("focus", reload);
    return () => {
      sequence.current++;
      window.removeEventListener("focus", reload);
    };
  }, [load, reload]);
  return { data, failed, loading, reload };
}
