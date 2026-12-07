import { PLAN_MAX, PLAN_STEP, bumpHours, setHours, type PlanKey, type WeeklyPlan } from './weeklyPlan';

/** 每周小时数的加减输入框（产品线自己的页面、产品管理页里的“其他投入”都用它）。 */
export default function PlanStepper({
  planKey,
  name,
  plan,
  setPlan,
}: {
  planKey: PlanKey;
  name: string;
  plan: WeeklyPlan;
  setPlan: (fn: (prev: WeeklyPlan) => WeeklyPlan) => void;
}) {
  return (
    <div className="pp-stepper">
      <button className="nb-btn pf-small" onClick={() => setPlan((p) => bumpHours(p, planKey, -PLAN_STEP))} disabled={plan[planKey] <= 0} aria-label={`减少${name}的小时数`}>−</button>
      <input
        type="number"
        min={0}
        max={PLAN_MAX}
        step={PLAN_STEP}
        value={plan[planKey]}
        onChange={(e) => setPlan((p) => setHours(p, planKey, Number(e.target.value)))}
        aria-label={`${name} 每周小时数`}
      />
      <button className="nb-btn pf-small" onClick={() => setPlan((p) => bumpHours(p, planKey, PLAN_STEP))} disabled={plan[planKey] >= PLAN_MAX} aria-label={`增加${name}的小时数`}>＋</button>
      <span className="pp-unit">小时 / 周</span>
    </div>
  );
}
