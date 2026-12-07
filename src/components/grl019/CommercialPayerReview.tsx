import { useId, useState } from "react";
import { BadgeCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cloudErrorMessage } from "@/lib/grl019/history-store";
import type { FiscalPayer, FiscalTarget } from "@/lib/grl019/ofx-store";

const formatCnpj = (value: string) => value.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5");

interface Props {
  payer: FiscalPayer | null;
  lookupError?: string;
  proposedDocument?: string;
  busy: boolean;
  onLookup: (document: string) => void;
  onValidate: (target: FiscalTarget) => Promise<void>;
}

export function CommercialPayerReview({ payer, lookupError, proposedDocument, busy, onLookup, onValidate }: Props) {
  const id = useId();
  const [input, setInput] = useState("");
  const [selected, setSelected] = useState("");
  const [reviewed, setReviewed] = useState(false);
  const [error, setError] = useState("");
  const options = payer?.status === "review" ? payer.options : [];
  const target = options.length === 1 ? options[0] : selected ? options[Number(selected)] : undefined;
  const needsDocument = !!proposedDocument || (payer?.status === "unidentified" && !payer.payerCnpj);
  const changedDocument = !!proposedDocument && input.trim() !== proposedDocument;

  if (payer?.status === "identified") {
    return <p role="status" className="flex items-start gap-1.5 text-xs text-muted-foreground">
      <BadgeCheck aria-hidden="true" className="size-4 shrink-0 text-success" />
      <span><strong className="text-foreground">{payer.name}</strong> · CLIFOR {payer.clifor} · {formatCnpj(payer.cnpj)}
        {" · "}{payer.basis === "exact" ? "CNPJ conferido no GRL019" : "Associação fiscal validada"}</span>
    </p>;
  }

  const message = lookupError || (!payer ? "Conferindo o pagador no GRL019…"
    : payer.status === "ambiguous" ? "Identificação comercial conflitante. Confira a origem do crédito e o vínculo no GRL019."
    : payer.status === "review" ? "Conferência comercial pendente. Confira o comprovante e o estabelecimento contratante."
    : payer.payerCnpj ? "O CNPJ informado não possui vínculo comercial comprovado nesta cooperativa."
    : "Pagador não identificado. Informe o CNPJ do comprovante para consultar vínculos comerciais.");

  return <section aria-label="Identificação comercial" className="space-y-2 rounded-md border border-warning/35 bg-muted/25 p-2 text-xs">
    <p role={lookupError ? "alert" : "status"}>
      {message}{payer?.payerCnpj && <> · Pagador {formatCnpj(payer.payerCnpj)}</>}
    </p>
    {needsDocument && <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => {
      event.preventDefault();
      setReviewed(false);
      setSelected("");
      setError("");
      onLookup(input.trim());
    }}>
      <div className="w-48 space-y-1">
        <Label htmlFor={`${id}-document`} className="text-xs">CNPJ do comprovante</Label>
        <Input id={`${id}-document`} className="h-8" inputMode="numeric" maxLength={18} value={input} disabled={busy}
          onChange={(event) => { setInput(event.target.value); setReviewed(false); }} />
      </div>
      <Button type="submit" variant="outline" size="sm"
        disabled={busy || input.replace(/\D/g, "").length !== 14 || input.trim() === proposedDocument}>
        Buscar vínculo
      </Button>
    </form>}
    {options.length > 0 && <div className="flex flex-wrap items-end gap-2">
      {options.length > 1 ? <div className="min-w-0 grow space-y-1">
        <Label htmlFor={`${id}-target`} className="text-xs">Estabelecimento contratante</Label>
        <select id={`${id}-target`} className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs"
          value={selected} disabled={busy} onChange={(event) => { setSelected(event.target.value); setReviewed(false); setError(""); }}>
          <option value="">Selecione o vínculo do comprovante</option>
          {options.map((option, index) => <option key={`${option.cnpj}:${option.clifor}:${option.tradingRef}`} value={index}>
            {option.name} · CLIFOR {option.clifor} · {formatCnpj(option.cnpj)}
          </option>)}
        </select>
      </div> : target && <p className="w-full">
        <strong>{target.name}</strong> · CLIFOR {target.clifor} · {formatCnpj(target.cnpj)}
      </p>}
      <label className="flex min-h-8 items-center gap-2">
        <Checkbox checked={reviewed} disabled={!target || busy || changedDocument} onCheckedChange={(checked) => setReviewed(checked === true)} />
        Conferi o comprovante e o vínculo comercial.
      </label>
      <Button type="button" size="sm" disabled={!target || !reviewed || busy || changedDocument} onClick={async () => {
        if (!target || !reviewed || busy || changedDocument) return;
        setError("");
        try { await onValidate(target); }
        catch (cause) { setError(cloudErrorMessage(cause)); }
      }}>Validar vínculo comercial</Button>
    </div>}
    {error && <p role="alert" className="text-destructive">{error}</p>}
  </section>;
}
