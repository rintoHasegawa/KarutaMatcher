'use client';

import { createContext, useCallback, useContext, useState } from 'react';
import { apiFetch } from '@/lib/api/client';

type UndoState = {
  auditLogId: string;
  message: string;
} | null;

type UndoContextType = {
  undoState: UndoState;
  setUndoable: (auditLogId: string, message: string) => void;
  clearUndo: () => void;
  performUndo: () => Promise<boolean>;
};

const UndoContext = createContext<UndoContextType | null>(null);

export function UndoProvider({ children }: { children: React.ReactNode }) {
  const [undoState, setUndoState] = useState<UndoState>(null);

  const setUndoable = useCallback((auditLogId: string, message: string) => {
    setUndoState({ auditLogId, message });
  }, []);

  const clearUndo = useCallback(() => {
    setUndoState(null);
  }, []);

  const performUndo = useCallback(async () => {
    if (!undoState) return false;

    const res = await apiFetch('/api/audit-logs/undo', { method: 'POST' });

    if (res.ok) {
      setUndoState(null);
      return true;
    }
    return false;
  }, [undoState]);

  return (
    <UndoContext.Provider value={{ undoState, setUndoable, clearUndo, performUndo }}>
      {children}
    </UndoContext.Provider>
  );
}

export function useUndo() {
  const ctx = useContext(UndoContext);
  if (!ctx) throw new Error('useUndo は UndoProvider 内で使用してください');
  return ctx;
}
