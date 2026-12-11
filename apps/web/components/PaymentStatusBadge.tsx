import type { PaymentRow } from "@/lib/api";
import { STATUS_LABEL } from "@/lib/credits";
import { Badge } from "./ui";

export function PaymentStatusBadge({ status }: { status: PaymentRow["status"] }) {
  return <Badge tone={status === "paid" ? "ok" : status === "pending" ? "warn" : "neutral"}>{STATUS_LABEL[status]}</Badge>;
}
