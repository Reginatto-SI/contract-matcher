import { contractedKg, displayCivil, displayVolume, recordedBalance, volumeNote } from "@/lib/grl019/volume";
import { useState } from "react";
import { Download, History, Undo2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { exactUsd, formatBalance, formatCents, formatPtax } from "@/lib/grl019/money";
import { reconciliationOrigin, type Reconciliation } from "@/lib/grl019/session";

interface Props {
  history: Reconciliation[];
  onUndo: (id: string) => Promise<void>;
  onExport: (ids: string[]) => Promise<void>;
  exporting?: boolean;
  disabled?: boolean;
}

export function SessionHistory({ history, onUndo, onExport, exporting, disabled }: Props) {
  const [undo, setUndo] = useState<Reconciliation | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [selection, setSelection] = useState<Set<string>>(() => new Set());
  const active = history.filter((payment) => !payment.reversedAt);
  const selected = active.filter(({ id }) => selection.has(id));
  const selectedCents = selected.reduce((sum, payment) => sum + BigInt(payment.receivedCents), 0n);
  const selectedTotal = selectedCents <= BigInt(Number.MAX_SAFE_INTEGER) ? formatCents(Number(selectedCents)) : "Acima do limite de exportação";
  const actionsDisabled = disabled || pending !== null || exporting;
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm"><History aria-hidden="true" />Histórico{active.length ? ` (${active.length})` : ""}</Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] w-[calc(100%-2rem)] max-w-2xl overflow-y-auto rounded-xl">
        <DialogHeader>
          <DialogTitle>Histórico de conciliações</DialogTitle>
          <DialogDescription>Conciliações salvas para a equipe. O estorno preserva o registro original e restitui o saldo dos contratos e do crédito vinculado.</DialogDescription>
        </DialogHeader>
        {active.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3">
            <p className="text-sm" aria-live="polite">
              {selected.length} {selected.length === 1 ? "conciliação selecionada" : "conciliações selecionadas"} · {selectedTotal}
            </p>
            <Button size="sm" disabled={actionsDisabled || selected.length === 0}
              onClick={() => void onExport(selected.map(({ id }) => id))}>
              <Download aria-hidden="true" />{exporting ? "Preparando Excel…" : "Exportar seleção"}
            </Button>
          </div>
        )}
        {!history.length && <p className="py-4 text-center text-sm text-muted-foreground">Nenhuma conciliação confirmada.</p>}
        <ul className="space-y-3">
          {[...history].reverse().map((payment) => (
            <li key={payment.id} className={cn("rounded-lg border p-3", payment.reversedAt && "bg-muted/50 text-muted-foreground")}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  {!payment.reversedAt && <Checkbox checked={selection.has(payment.id)} disabled={actionsDisabled}
                    aria-label={`Selecionar conciliação de ${formatCents(payment.receivedCents)} em ${new Date(payment.confirmedAt).toLocaleString("pt-BR", { timeZone: "America/Cuiaba" })}`}
                    onCheckedChange={(checked) => setSelection((current) => {
                      const next = new Set(current);
                      if (checked === true) next.add(payment.id);
                      else next.delete(payment.id);
                      return next;
                    })} />}
                  <div>
                    <p className="font-semibold">{formatCents(payment.receivedCents)}</p>
                    <time className="text-xs text-muted-foreground" dateTime={payment.confirmedAt}>
                      {new Date(payment.confirmedAt).toLocaleString("pt-BR", { timeZone: "America/Cuiaba" })}
                    </time>
                  </div>
                </div>
                {payment.reversedAt ? (
                  <Badge variant="outline">Estornada em {new Date(payment.reversedAt).toLocaleString("pt-BR", { timeZone: "America/Cuiaba" })}</Badge>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    <Button variant="outline" size="sm" disabled={actionsDisabled} onClick={() => void onExport([payment.id])}>
                      <Download aria-hidden="true" />Exportar Excel
                    </Button>
                    <Button variant="outline" size="sm" disabled={actionsDisabled} onClick={() => setUndo(payment)}>
                      <Undo2 aria-hidden="true" />{pending === payment.id ? "Estornando…" : "Estornar"}
                    </Button>
                  </div>
                )}
              </div>
              <p className="mt-2 break-words text-xs text-muted-foreground">
                {reconciliationOrigin(payment)}{payment.bankLink && <>
                  {payment.bankLink.origin === "manual" && " · Vinculada ao extrato"}
                  {" · "}{payment.bankLink.bank.account} · {displayCivil(payment.bankLink.bank.postedOn)}
                  {" · FITID "}{payment.bankLink.bank.fitid}
                  {payment.bankLink.bank.reference && ` · Ref. ${payment.bankLink.bank.reference}`}
                </>}
              </p>
              <ul className="mt-2 divide-y border-t">
                {payment.allocations.map((item) => (
                  <li key={item.contract.key} className="flex flex-wrap justify-between gap-x-3 gap-y-1 py-2 text-sm">
                    <span>Contrato {item.contract.contract} · {item.contract.company}{item.contract.clientContract && ` · Contrato cliente ${item.contract.clientContract}`}</span>
                    <span className="tabular-nums">
                      {item.receivedOn ? `Recebimento ${displayCivil(item.receivedOn)} · ` : "Recebimento sem data registrada · "}
                      {item.terms?.product && `${item.terms.product} · `}
                      {item.terms?.sackPrice && `${item.terms.sackPrice.replace(".", ",")} ${item.contract.currency}/sc · `}
                      {item.terms?.issuedOn && `Contrato ${displayCivil(item.terms.issuedOn)} · `}
                      {item.terms?.dueOn && `Vence ${displayCivil(item.terms.dueOn)} · `}
                      {item.terms?.erpPaidOn && `ERP ${displayCivil(item.terms.erpPaidOn)} · `}
                      {item.terms?.weightKg && `Contratado ${displayVolume(contractedKg(item.terms))} · `}
                      {item.volume?.kg ? `${displayVolume(item.volume.kg)} conciliadas · ` : "Volume indisponível · "}
                      {item.volume && `Saldo volumétrico na confirmação ${displayVolume(recordedBalance(item.volume))} · `}
                      {volumeNote(item.volume) && `${volumeNote(item.volume)} · `}
                      {item.financialBalanceUnits !== undefined &&
                        `Saldo financeiro na confirmação ${formatBalance(item.financialBalanceUnits, item.contract.currency)} · `}
                      {formatCents(item.brlCents)}
                      {item.ptaxMicros !== null && ` · ${exactUsd(item.units)} · PTAX ${formatPtax(item.ptaxMicros)}`}
                    </span>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
        <AlertDialog open={!!undo} onOpenChange={(open) => { if (!open) setUndo(null); }}>
          <AlertDialogContent className="w-[calc(100%-2rem)] rounded-xl">
            <AlertDialogHeader>
              <AlertDialogTitle>Estornar conciliação?</AlertDialogTitle>
              <AlertDialogDescription>
                A conciliação de {formatCents(undo?.receivedCents ?? null)} ficará marcada como estornada no histórico e as parcelas voltarão ao saldo dos contratos. {undo?.bankLink && " O valor também voltará ao saldo do crédito bancário."} Esta ação não pode ser desfeita.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancelar</AlertDialogCancel>
              <AlertDialogAction disabled={actionsDisabled} onClick={() => {
                if (!undo || actionsDisabled) return;
                setPending(undo.id);
                void onUndo(undo.id).finally(() => setPending(null));
              }}>Estornar conciliação</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </DialogContent>
    </Dialog>
  );
}
