import { PORTAL_ORDER_LABEL, type OrderStage } from "@workspace/dominio";

import { cn } from "@/lib/utils";

const cores: Record<OrderStage, string> = {
  sending: "bg-muted text-muted-foreground",
  placed: "bg-warning-soft text-warning-soft-foreground",
  confirmed: "bg-info-soft text-info-soft-foreground",
  picking: "bg-info-soft text-info-soft-foreground",
  dispatched: "bg-success-soft text-success-soft-foreground",
  delivered: "bg-success-soft text-success-soft-foreground",
  rejected: "bg-destructive-soft text-destructive-soft-foreground",
  cancelled: "bg-muted text-muted-foreground",
};

export function StatusDoPedido({ stage, overdue }: { stage: OrderStage; overdue: boolean }) {
  return (
    <span className={cn("max-w-full shrink rounded-full px-2.5 py-1 text-xs font-semibold", overdue ? cores.rejected : cores[stage])}>
      {PORTAL_ORDER_LABEL[stage]}{overdue && " · Em atraso"}
    </span>
  );
}
