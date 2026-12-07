import { CheckCircle2, ListFilter } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatCents } from "@/lib/grl019/money";
import { displayVolume, type ExactVolume } from "@/lib/grl019/volume";
import { cn } from "@/lib/utils";

interface Props {
  count: number;
  bank?: { original: number; available: number; volumes: { product: string; volume: ExactVolume | null }[] };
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

export function ReconciliationBar({ count, bank, received, payer, assigned, difference, issue, canConfirm, busy, onlySelected, onToggleSelected, onClear, onConfirm }: Props) {
  const projectedBank = bank && received !== null && received <= bank.available ? bank.available - received : null;
  return (
    <section aria-label="Resumo da conciliação" className={cn("z-30 border-t bg-card shadow-lg",
      bank ? "sticky bottom-0 shrink-0 lg:static" : "fixed inset-x-0 bottom-0")}>
      <div className={cn("mx-auto space-y-2 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 sm:px-6", !bank && "max-w-[1440px]")}>
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
          <dl className={cn("grid min-w-0 flex-1 grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-4", bank && "basis-full lg:basis-auto lg:grid-cols-6")}>
            {bank ? <>
              <div><dt className="text-xs text-muted-foreground">Valor original</dt><dd className="text-sm font-semibold tabular-nums">{formatCents(bank.original)}</dd></div>
              <div><dt className="text-xs text-muted-foreground">Saldo bancário</dt><dd className="text-sm font-semibold tabular-nums">{formatCents(bank.available)}</dd></div>
            </> : <div><dt className="text-xs text-muted-foreground">Selecionados</dt><dd className="text-sm font-semibold">{count}</dd></div>}
            <div><dt className="text-xs text-muted-foreground">{bank ? "Parcela escolhida" : "Valor recebido"}</dt><dd className="text-sm font-semibold tabular-nums">{formatCents(received)}</dd></div>
            <div><dt className="text-xs text-muted-foreground">{bank ? "Total distribuído" : "Total a conciliar"}</dt><dd className="text-sm font-semibold tabular-nums">{formatCents(assigned)}</dd></div>
            <div><dt className="text-xs text-muted-foreground">Diferença restante</dt><dd className={cn("text-sm font-semibold tabular-nums",
              canConfirm ? "text-success" : difference !== null && "text-amber-800")}>{formatCents(difference)}</dd></div>
            {bank && <div><dt className="text-xs text-muted-foreground">Saldo bancário após</dt>
              <dd className="text-sm font-semibold tabular-nums">{formatCents(projectedBank)}</dd></div>}
          </dl>
          <div className="flex flex-wrap items-center gap-1 sm:gap-2">
            <Button type="button" variant="ghost" size="sm" disabled={!count} aria-pressed={onlySelected} onClick={onToggleSelected}>
              <ListFilter aria-hidden="true" />{onlySelected ? "Voltar à pesquisa" : "Ver selecionados"}
            </Button>
            <Button type="button" variant="ghost" size="sm" disabled={busy || !count} onClick={onClear}>Limpar seleção</Button>
            <Button type="button" size="sm" disabled={!canConfirm || busy} aria-busy={busy} onClick={onConfirm}>
              <CheckCircle2 aria-hidden="true" />{busy ? "Salvando…" : "Confirmar conciliação"}
            </Button>
          </div>
        </div>
        {bank?.volumes.length > 0 && <ul aria-label="Volumes da distribuição por produto"
          className="flex max-h-12 flex-wrap gap-x-4 gap-y-1 overflow-y-auto text-sm">
          {bank.volumes.map(({ product, volume }) => <li key={product}>
            <strong>{product}</strong> · {volume ? `${displayVolume(volume, "sc")} · ${displayVolume(volume)}` : "Volume indisponível"}
          </li>)}
        </ul>}
        {bank && canConfirm && <p className="text-xs text-muted-foreground">
          {projectedBank === 0 ? "O crédito será totalmente utilizado." : "O crédito manterá saldo disponível."} Confira a quitação de cada contrato na tabela.
        </p>}
        {!bank && payer && <p className="break-words text-xs text-muted-foreground">Trading pagadora: <strong>{payer}</strong></p>}
        {issue && <p className="break-words text-xs text-amber-900" aria-live="polite">{issue}</p>}
      </div>
    </section>
  );
}
