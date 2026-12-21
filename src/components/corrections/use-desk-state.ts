"use client";

/** The Correction Desk's state, remembered in this browser only. */
import { useCallback, useEffect, useState } from "react";
import { exampleState, parseState, STORAGE_KEY, type DeskState } from "@/lib/corrections/state";

export interface DeskStore {
  state: DeskState;
  /** False until the stored state has been read; nothing is written before that. */
  ready: boolean;
  update: (change: (draft: DeskState) => void) => void;
}

export function useDeskState(): DeskStore {
  const [state, setState] = useState<DeskState>(exampleState);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let stored: string | null = null;
    try {
      stored = window.localStorage.getItem(STORAGE_KEY);
    } catch {
      // Storage is blocked: the desk still works, it only forgets on reload.
    }
    // The stored case can only be read in the browser, after the first render.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setState(parseState(stored));
    setReady(true);
  }, []);

  useEffect(() => {
    if (!ready) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // See above.
    }
  }, [ready, state]);

  const update = useCallback((change: (draft: DeskState) => void) => {
    setState((current) => {
      const draft = structuredClone(current);
      change(draft);
      return draft;
    });
  }, []);

  return { state, ready, update };
}
