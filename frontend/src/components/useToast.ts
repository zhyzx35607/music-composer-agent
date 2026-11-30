/**
 * Toast 消息管理 Hook
 * 提供统一的 Toast 消息显示功能
 */

import { useState, useCallback, useEffect, useRef } from 'react';

export type ToastType = 'success' | 'error' | 'info' | 'warning';

export interface ToastMessage {
  id: string;
  type: ToastType;
  message: string;
  duration?: number;
}

/**
 * 生成唯一的 Toast ID
 * 使用时间戳 + 递增计数器避免冲突
 */
let toastCounter = 0;
const generateToastId = (): string => {
  return `toast-${Date.now()}-${++toastCounter}`;
};

// Toast hook
export function useToast() {
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  useEffect(() => () => { timers.current.forEach(clearTimeout); timers.current.clear() }, []);

  const addToast = useCallback((message: string, type: ToastType = 'info', duration: number = 3000) => {
    // 使用更安全的 ID 生成方式
    const id = generateToastId();

    setToasts((prev) => [...prev, { id, message, type, duration }]);

    if (duration > 0) {
      const timeout = setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
        timers.current.delete(id);
      }, duration);
      timers.current.set(id, timeout);
    }

    return id;
  }, []);

  const removeToast = useCallback((id: string) => {
    const timeout = timers.current.get(id);
    if (timeout) clearTimeout(timeout);
    timers.current.delete(id);
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const success = useCallback((message: string, duration?: number) => {
    return addToast(message, 'success', duration);
  }, [addToast]);

  const error = useCallback((message: string, duration?: number) => {
    return addToast(message, 'error', duration);
  }, [addToast]);

  const warning = useCallback((message: string, duration?: number) => {
    return addToast(message, 'warning', duration);
  }, [addToast]);

  const info = useCallback((message: string, duration?: number) => {
    return addToast(message, 'info', duration);
  }, [addToast]);

  return { toasts, addToast, removeToast, success, error, warning, info };
}
