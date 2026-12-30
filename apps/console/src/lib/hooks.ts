'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, describeError } from './api';

/** Loads a GET resource. `reload` keeps the current data on screen while refreshing. */
export function useResource<T>(path: string) {
  const [state, setState] = useState<{ path: string; data: T | null; error: string | null }>({
    path: '',
    data: null,
    error: null,
  });
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let live = true;
    api<T>(path).then(
      (data) => {
        if (live) setState({ path, data, error: null });
      },
      (error: unknown) => {
        if (live) setState({ path, data: null, error: describeError(error) });
      },
    );
    return () => {
      live = false;
    };
  }, [path, version]);

  const reload = useCallback(() => setVersion((value) => value + 1), []);
  const current = state.path === path;
  return {
    data: current ? state.data : null,
    error: current ? state.error : null,
    loading: !current,
    reload,
  };
}

/** Runs one action at a time and keeps its error message. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = useCallback(async (action: () => Promise<void>): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      await action();
      return true;
    } catch (caught) {
      setError(describeError(caught));
      return false;
    } finally {
      setBusy(false);
    }
  }, []);

  return { busy, error, setError, run };
}
