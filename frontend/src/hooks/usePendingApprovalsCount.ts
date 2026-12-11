import { useEffect, useState } from 'react';
import { API_BASE } from '../config/api';

/** Number of requests waiting for a director, for the Dashboard tab badge (directors/admins only). */
export function usePendingApprovalsCount(enabled: boolean): number {
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    const load = () =>
      fetch(`${API_BASE}/attendance/pending-approvals`)
        .then((r) => r.json())
        .then((data) => {
          if (active && data?.success) setCount(Number(data.totalPending) || 0);
        })
        .catch(() => {});
    void load();
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, 60000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [enabled]);
  return count;
}
