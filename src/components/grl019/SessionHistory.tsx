import { useState } from "react";
import { History, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { exactUsd, formatCents, formatPtax } from "@/lib/grl019/money";
import type { Reconciliation } from "@/lib/grl019/session";

interface Props {
  history: Reconciliation[];
  onUndo: (id: string) => void;
}

export function SessionHistory({ history, onUndo }: Props) {
  const [undo, setUndo] = useState<Reconciliation | null>(null);
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm"><History aria-hidden="true" />Histórico da sessão{history.length ? ` (${history.length})` : ""}</Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] w-[calc(100%-2rem)] max-w-2xl overflow-y-auto rounded-xl">
        <DialogHeader>
          <DialogTitle>Histórico da sessão</DialogTitle>
          <DialogDescription>Os registros são temporários e serão perdidos ao descartar ou recarregar a sessão.</DialogDescription>
        </DialogHeader>
        {!history.length && <p className="py-4 text-center text-sm text-muted-foreground">Nenhuma conciliação confirmada nesta sessão.</p>}
        <ul className="space-y-3">
          {[...history].reverse().map((payment) => (
            <li key={payment.id} className="rounded-lg border p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-semibold">{formatCents(payment.receivedCents)}</p>
                  <time className="text-xs text-muted-foreground" dateTime={payment.confirmedAt}>
                    {new Date(payment.confirmedAt).toLocaleString("pt-BR")}
                  </time>
                </div>
                <Button variant="outline" size="sm" onClick={() => setUndo(payment)}>
                  <Undo2 aria-hidden="true" />Desfazer
                </Button>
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
              <AlertDialogTitle>Desfazer conciliação?</AlertDialogTitle>
              <AlertDialogDescription>
                O registro de {formatCents(undo?.receivedCents ?? null)} será removido e as parcelas voltarão ao saldo dos contratos no módulo.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancelar</AlertDialogCancel>
              <AlertDialogAction onClick={() => { if (undo) onUndo(undo.id); }}>Desfazer conciliação</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </DialogContent>
    </Dialog>
  );
}
