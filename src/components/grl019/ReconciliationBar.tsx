import { CheckCircle2, ListFilter } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatCents } from "@/lib/grl019/money";
import { cn } from "@/lib/utils";

interface Props {
  count: number;
  received: number | null;
  payer: string | null;
  assigned: number | null;
  difference: number | null;
  issue: string | null;
  canConfirm: boolean;
  busy: boolean;
  onlySelected: boolean;
  onToggleSelected: () => void;
  onClear: () => void;
  onConfirm: () => void;
}

export function ReconciliationBar({ count, received, payer, assigned, difference, issue, canConfirm, busy, onlySelected, onToggleSelected, onClear, onConfirm }: Props) {
  return (
    <section aria-label="Resumo da conciliação" className="fixed inset-x-0 bottom-0 z-30 border-t bg-card shadow-lg">
      <div className="mx-auto max-w-[1440px] space-y-2 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
          <dl className="grid flex-1 grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-4">
            <div><dt className="text-xs text-muted-foreground">Selecionados</dt><dd className="text-sm font-semibold">{count}</dd></div>
            <div><dt className="text-xs text-muted-foreground">Valor recebido</dt><dd className="text-sm font-semibold tabular-nums">{formatCents(received)}</dd></div>
            <div><dt className="text-xs text-muted-foreground">Total a conciliar</dt><dd className="text-sm font-semibold tabular-nums">{formatCents(assigned)}</dd></div>
            <div><dt className="text-xs text-muted-foreground">Diferença restante</dt><dd className={cn("text-sm font-semibold tabular-nums",
              canConfirm ? "text-success" : difference !== null && "text-amber-800")}>{formatCents(difference)}</dd></div>
          </dl>
          <div className="flex flex-wrap items-center gap-1 sm:gap-2">
            <Button type="button" variant="ghost" size="sm" aria-pressed={onlySelected} onClick={onToggleSelected}>
              <ListFilter aria-hidden="true" />{onlySelected ? "Voltar à pesquisa" : "Ver selecionados"}
            </Button>
            <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={onClear}>Limpar seleção</Button>
            <Button type="button" size="sm" disabled={!canConfirm || busy} aria-busy={busy} onClick={onConfirm}>
              <CheckCircle2 aria-hidden="true" />{busy ? "Salvando…" : "Confirmar conciliação"}
            </Button>
          </div>
        </div>
        {payer && <p className="break-words text-xs text-muted-foreground">Trading pagadora: <strong>{payer}</strong></p>}
        {issue && <p className="break-words text-xs text-amber-900" aria-live="polite">{issue}</p>}
      </div>
    </section>
  );
}
