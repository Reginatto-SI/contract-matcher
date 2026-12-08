import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { cloudErrorMessage } from "@/lib/grl019/history-store";
import { formatCents } from "@/lib/grl019/money";
import type { Reconciliation } from "@/lib/grl019/session";
import { displayCivil } from "@/lib/grl019/volume";

const importTime = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Cuiaba", dateStyle: "short", timeStyle: "short",
});

interface Props {
  choices: readonly Reconciliation[];
  busy: boolean;
  onAssociate: (payment: Reconciliation) => Promise<void>;
  onDistinctReceipt?: () => void;
}

export function ManualBankLink({ choices, busy, onAssociate, onDistinctReceipt }: Props) {
  const id = useId();
  const [chosen, setChosen] = useState("");
  const [error, setError] = useState("");
  const [linking, setLinking] = useState(false);
  const payment = choices.find((item) => item.id === chosen);
  return (
    <div className="space-y-2 border-t pt-2">
      <div className="flex flex-wrap items-end gap-2">
        {choices.length > 0 ? <>
          <div className="min-w-40 flex-1 space-y-1">
            <Label htmlFor={id}>Vincular conciliação manual existente</Label>
            <select id={id} className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
              value={payment?.id ?? ""} disabled={busy || linking}
              onChange={(event) => { setChosen(event.target.value); setError(""); }}>
              <option value="">Selecione uma conciliação</option>
              {choices.map((item) => <option key={item.id} value={item.id}>
                {formatCents(item.receivedCents)} · {importTime.format(new Date(item.confirmedAt))} · MX {item.allocations.map(({ contract }) => contract.contract).join(", ")}
              </option>)}
            </select>
          </div>
          <Button size="sm" disabled={!payment || busy || linking} onClick={async () => {
            if (!payment || linking) return;
            setError("");
            setLinking(true);
            try { await onAssociate(payment); }
            catch (cause) { setError(cloudErrorMessage(cause)); }
            finally { setLinking(false); }
          }}>Vincular ao crédito</Button>
        </> : <p className="grow text-xs text-muted-foreground">Nenhuma baixa anterior tem vínculo comercial compatível com este crédito.</p>}
        {onDistinctReceipt && <Button size="sm" variant="outline" disabled={busy || linking} onClick={onDistinctReceipt}>
          É outro recebimento
        </Button>}
      </div>
      {payment && <div className="space-y-1 text-xs text-muted-foreground">
        <p>{payment.allocations.some(({ receivedOn }) => !receivedOn) && "O histórico tem parcelas sem data de recebimento. "}
          Confira o comprovante e os contratos antes de vincular. O vínculo registra o uso do crédito no extrato.</p>
        <ul className="max-h-24 overflow-y-auto">
          {payment.allocations.map(({ contract, brlCents, receivedOn }) => <li key={contract.key}>
            MX {contract.contract}{contract.clientContract && ` · Cliente ${contract.clientContract}`} · {contract.trading}
            {" · "}{formatCents(brlCents)} · {receivedOn ? displayCivil(receivedOn) : "Sem data"}
          </li>)}
        </ul>
      </div>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </div>
  );
}
