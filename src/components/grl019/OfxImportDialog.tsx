import { useState } from "react";
import { Upload } from "lucide-react";
import { associationReviewMessages, bankContext, bankError, importStatements } from "@/lib/grl019/ofx-store";
import { ofxLimits, parseSicrediOfx, type OfxStatement } from "@/lib/grl019/ofx";
import { normalizeSearch } from "@/lib/grl019/table-view";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { FilterMultiSelect } from "./FilterMultiSelect";

const mask = (account: string) => `•••• ${account.slice(account.length - Math.min(4, Math.max(0, account.length - 2)))}`;

export function OfxImportDialog({ onImported }: { onImported: (message: string) => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [files, setFiles] = useState<{ statement: OfxStatement; name: string }[]>([]);
  const [context, setContext] = useState<Awaited<ReturnType<typeof bankContext>>>();
  const [selected, setSelected] = useState(new Map<string, string>());
  const uniqueAccounts = [...new Set(files.map(({ statement }) => statement.account))];
  const options = context?.companies.map(({ company, scope, code }) => ({
    label: company, id: scope, detail: code || undefined, search: normalizeSearch(`${company} ${code ?? ""}`),
  })) ?? [];
  const known = new Map(uniqueAccounts.map((account, index) =>
    [account, context?.accounts.find(({ id }) => id === context.matches[index])]));
  const ready = !!context && files.length > 0 && uniqueAccounts.every((account) => {
    const existing = known.get(account);
    return existing ? !existing.associationReview : selected.has(account);
  });

  function reset() {
    setFiles([]);
    setContext(undefined);
    setSelected(new Map());
    setError("");
  }

  async function read(files: File[]) {
    reset();
    if (!files.length) return;
    if (files.length > ofxLimits.files || files.reduce((size, file) => size + file.size, 0) > ofxLimits.batchBytes) {
      setError("Selecione até 24 arquivos, com até 5 MB no total.");
      return;
    }
    setBusy(true);
    const parsed: { statement: OfxStatement; name: string }[] = [];
    try {
      for (const [index, file] of files.entries()) {
        try {
          if (!file.name.toLowerCase().endsWith(".ofx")) throw new Error("Selecione um arquivo .ofx.");
          const bytes = await file.arrayBuffer().catch(() => { throw new Error("Não foi possível ler o arquivo."); });
          parsed.push({ statement: parseSicrediOfx(bytes), name: file.name });
        } catch (cause) {
          setError(`Arquivo ${index + 1}. ${cause instanceof Error ? cause.message : "Não foi possível ler o OFX."}`);
          return;
        }
      }
      if (parsed.reduce((sum, { statement }) => sum + statement.entries.length, 0) > ofxLimits.entries) {
        setError("O lote excede 12.000 lançamentos.");
        return;
      }
      const accounts = await bankContext([...new Set(parsed.map(({ statement }) => statement.account))]);
      setContext(accounts);
      setFiles(parsed);
    } catch (cause) {
      setError(bankError(cause));
    } finally { setBusy(false); }
  }

  async function submit() {
    if (!ready || busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await importStatements(files.map(({ statement }) => ({
        ...statement, scope: known.get(statement.account)?.scope ?? selected.get(statement.account),
      })));
      setOpen(false);
      reset();
      onImported(`${result.new} novos · ${result.duplicates} já registrados · ${result.review} para revisão neste envio`);
    } catch (cause) { setError(bankError(cause)); }
    finally { setBusy(false); }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!busy) { setOpen(next); if (!next) reset(); } }}>
      <DialogTrigger asChild><Button size="sm"><Upload aria-hidden="true" />Importar OFX</Button></DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader><DialogTitle>Importar extratos OFX</DialogTitle>
          <DialogDescription>Selecione extratos de conta corrente Sicredi em BRL.</DialogDescription></DialogHeader>
        <div className="space-y-2"><Label htmlFor="ofx-files">Arquivos OFX</Label>
          <Input id="ofx-files" type="file" accept=".ofx" multiple disabled={busy}
            onChange={(event) => void read(Array.from(event.target.files ?? []))} /></div>
        {files.length > 0 && <p className="text-sm">{files.length} arquivo(s) · {uniqueAccounts.length} conta(s)</p>}
        {uniqueAccounts.map((account, index) => {
          const existing = known.get(account);
          const scope = selected.get(account);
          const accountFiles = files.flatMap((file, fileIndex) =>
            file.statement.account === account ? [{ name: file.name, index: fileIndex }] : []);
          return <section key={account} className="space-y-1 rounded-md border p-2.5"
            aria-label={`Conta Sicredi ${mask(account)}, arquivos ${accountFiles.map(({ index }) => index + 1).join(", ")}`}>
            {existing ? <p className="text-sm">Sicredi {mask(account)} · {existing.company}</p>
              : <FilterMultiSelect id={`ofx-company-${index}`} label={`Cooperativa para a conta ${mask(account)}`}
                single disabled={busy} options={options} value={scope ? [scope] : []}
                onChange={([value]) => setSelected((current) => {
                  const next = new Map(current);
                  if (value) next.set(account, value);
                  else next.delete(account);
                  return next;
                })} />}
            <ul aria-label="Arquivos da conta" className="break-all text-xs text-muted-foreground">
              {accountFiles.map(({ name, index }) => <li key={index}>{name}</li>)}
            </ul>
            {existing?.associationReview && <p role="status" className="text-xs text-destructive">
              {associationReviewMessages[existing.associationReview]}
            </p>}
          </section>;
        })}
        {uniqueAccounts.some((account) => !known.get(account)) && !options.length &&
          <p role="status" className="text-sm">Importe contratos GRL019 aprovados com COD.EMPRESA para vincular esta conta.</p>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <DialogFooter><Button type="button" disabled={!ready || busy} onClick={() => void submit()}>
          {busy ? "Processando…" : "Registrar importação"}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
