import type { AdminWorkspace } from "@/lib/api";
import { planName } from "@/lib/plans";
import { Badge } from "./ui";

/** Plan in effect, with the billing interval; flags a paid plan that has lapsed but is not yet downgraded. */
export function PlanBadge({ w }: { w: Pick<AdminWorkspace, "plan" | "storedPlan" | "interval"> }) {
  return (
    <span className="inline-flex items-center gap-1">
      <Badge tone={w.plan === "free" ? "neutral" : "accent"}>
        {planName(w.plan)}
        {w.plan !== "free" && w.interval && ` · ${w.interval === "year" ? "tahunan" : "bulanan"}`}
      </Badge>
      {w.storedPlan !== w.plan && <Badge tone="warn">{planName(w.storedPlan)} berakhir</Badge>}
    </span>
  );
}
