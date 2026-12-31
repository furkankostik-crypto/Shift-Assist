import { useEffect, useRef } from 'react';

type BackHandler = () => void;

const backStack: { id: number; handler: BackHandler }[] = [];
let nextHandlerId = 1;

export function pushBackHandler(handler: BackHandler): () => void {
  const id = nextHandlerId++;
  backStack.push({ id, handler });
  return () => {
    const idx = backStack.findIndex((entry) => entry.id === id);
    if (idx !== -1) {
      backStack.splice(idx, 1);
    }
  };
}

export function popAndRunBackHandler(): boolean {
  const top = backStack.pop();
  if (!top) return false;
  top.handler();
  return true;
}

export function useBackHandler(isOpen: boolean, onClose: () => void): void {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!isOpen) return;
    return pushBackHandler(() => onCloseRef.current());
  }, [isOpen]);
}

export function useModalKeyboard(isOpen: boolean, onClose: () => void): void {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useBackHandler(isOpen, () => onCloseRef.current());

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen]);
}
