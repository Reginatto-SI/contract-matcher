import { useState } from "react";
import { History, Undo2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { exactUsd, formatCents, formatPtax } from "@/lib/grl019/money";
import type { Reconciliation } from "@/lib/grl019/session";

interface Props {
  history: Reconciliation[];
  onUndo: (id: string) => Promise<void>;
  disabled?: boolean;
}

export function SessionHistory({ history, onUndo, disabled }: Props) {
  const [undo, setUndo] = useState<Reconciliation | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const active = history.filter((payment) => !payment.reversedAt).length;
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm"><History aria-hidden="true" />Histórico{active ? ` (${active})` : ""}</Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] w-[calc(100%-2rem)] max-w-2xl overflow-y-auto rounded-xl">
        <DialogHeader>
          <DialogTitle>Histórico de conciliações</DialogTitle>
          <DialogDescription>Conciliações salvas para a equipe. O estorno preserva o registro original e restitui o saldo dos contratos.</DialogDescription>
        </DialogHeader>
        {!history.length && <p className="py-4 text-center text-sm text-muted-foreground">Nenhuma conciliação confirmada.</p>}
        <ul className="space-y-3">
          {[...history].reverse().map((payment) => (
            <li key={payment.id} className={cn("rounded-lg border p-3", payment.reversedAt && "bg-muted/50 text-muted-foreground")}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-semibold">{formatCents(payment.receivedCents)}</p>
                  <time className="text-xs text-muted-foreground" dateTime={payment.confirmedAt}>
                    {new Date(payment.confirmedAt).toLocaleString("pt-BR")}
                  </time>
                </div>
                {payment.reversedAt ? (
                  <Badge variant="outline">Estornada em {new Date(payment.reversedAt).toLocaleString("pt-BR")}</Badge>
                ) : (
                  <Button variant="outline" size="sm" disabled={disabled || pending !== null} onClick={() => setUndo(payment)}>
                    <Undo2 aria-hidden="true" />{pending === payment.id ? "Estornando…" : "Estornar"}
                  </Button>
                )}
              </div>
              <ul className="mt-2 divide-y border-t">
                {payment.allocations.map((item) => (
                  <li key={item.contract.key} className="flex flex-wrap justify-between gap-x-3 gap-y-1 py-2 text-sm">
                    <span>Contrato {item.contract.contract} · {item.contract.company}</span>
                    <span className="tabular-nums">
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
                A conciliação de {formatCents(undo?.receivedCents ?? null)} ficará marcada como estornada no histórico e as parcelas voltarão ao saldo dos contratos. Esta ação não pode ser desfeita.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancelar</AlertDialogCancel>
              <AlertDialogAction onClick={() => {
                if (!undo || pending) return;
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
