import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { formatBalance, formatCents, formatPtax } from "@/lib/grl019/money";
import type { Allocation } from "@/lib/grl019/session";
import { displayCivil } from "@/lib/grl019/volume";

interface Props {
  open: boolean;
  onClose: () => void;
  onAccept: () => void;
  canAccept: boolean;
  possibleReceipt: boolean;
  receivedOn: string;
  receivedCents: number | null;
  bankBalance?: number;
  allocations: (Allocation & { balance: number })[];
}

export function DraftReviewDialog({
  open, onClose, onAccept, canAccept, possibleReceipt, receivedOn, receivedCents, bankBalance, allocations,
}: Props) {
  return (
    <AlertDialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <AlertDialogContent className="max-h-[90dvh] overflow-y-auto">
        <AlertDialogHeader>
          <AlertDialogTitle>Conferir rascunho</AlertDialogTitle>
          <AlertDialogDescription>
            Confira o recebimento e os saldos atualizados antes de liberar a confirmação.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {!canAccept && <p role="alert" className="text-sm">Reabra a conferência com os dados vigentes.</p>}
        {possibleReceipt && <p className="rounded-md border border-warning p-2 text-sm">
          Pode ser um recebimento já registrado. Confira o comprovante e o Histórico. Prossiga apenas se for um recebimento distinto.
        </p>}
        <p className="text-sm">
          Recebimento de {formatCents(receivedCents)} em {displayCivil(receivedOn)}
          {bankBalance !== undefined && ` · Saldo bancário ${formatCents(bankBalance)}`}
        </p>
        <ul aria-label="Valores e saldos conferidos" className="max-h-[40dvh] divide-y overflow-auto text-sm">
          {allocations.map(({ contract, balance, units, brlCents, ptaxMicros }) => <li key={contract.key} className="py-2">
            <p className="font-medium">MX {contract.contract} · {contract.company}
              {contract.clientContract && ` · Cliente ${contract.clientContract}`}</p>
            <p>Parcela {formatCents(brlCents)}{ptaxMicros !== null && ` · PTAX ${formatPtax(ptaxMicros)}`}</p>
            <p>Saldo atual {formatBalance(balance, contract.currency)} · Após {formatBalance(balance - units, contract.currency)}</p>
          </li>)}
        </ul>
        <AlertDialogFooter>
          <AlertDialogCancel>Voltar ao rascunho</AlertDialogCancel>
          <AlertDialogAction disabled={!canAccept} onClick={onAccept}>Valores e saldos conferidos</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
