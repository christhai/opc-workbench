import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../api/client';
import { PLAN_KEY, loadPlan, reconcilePlan, type WeeklyPlan } from './weeklyPlan';

function cache(plan: WeeklyPlan) {
  try {
    window.localStorage.setItem(PLAN_KEY, JSON.stringify(plan));
  } catch {
    /* private mode: keep in memory only */
  }
}

/** 每周时间计划：服务器是正本（报告和 OpenClaw 也读它），浏览器 localStorage 只是启动时的缓存。 */
export function usePlan(): { plan: WeeklyPlan; setPlan: (next: WeeklyPlan | ((prev: WeeklyPlan) => WeeklyPlan)) => void; synced: boolean } {
  const [plan, setPlanState] = useState<WeeklyPlan>(loadPlan);
  const [synced, setSynced] = useState(false);
  const planRef = useRef(plan);
  const dirty = useRef(false);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    planRef.current = plan;
  }, [plan]);

  useEffect(() => {
    let cancelled = false;
    api
      .getPlan()
      .then((server) => {
        if (cancelled) return;
        // 如果在服务器应答前你已经改过了，以你刚改的为准
        const r = dirty.current ? { plan: planRef.current, pushLocal: true } : reconcilePlan(server, planRef.current);
        setPlanState(r.plan);
        cache(r.plan);
        if (r.pushLocal) void api.putPlan(r.plan as unknown as Record<string, number>).catch(() => undefined);
        setSynced(true);
      })
      .catch(() => setSynced(false));
    return () => {
      cancelled = true;
      window.clearTimeout(timer.current);
    };
  }, []);

  const setPlan = useCallback((next: WeeklyPlan | ((prev: WeeklyPlan) => WeeklyPlan)) => {
    const value = typeof next === 'function' ? next(planRef.current) : next;
    planRef.current = value;
    dirty.current = true;
    setPlanState(value);
    cache(value);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      void api.putPlan(value as unknown as Record<string, number>).catch(() => undefined);
    }, 600);
  }, []);

  return { plan, setPlan, synced };
}
