import { useMemo, useState } from "react";
import { AnalysisExitGuard } from "@/components/AnalysisExitGuard";
import { BackToModules, ModuleStorage } from "@/components/ModuleNavigation";
import { AlertTriangle, CheckCircle2, DollarSign, FileSpreadsheet, ListChecks, Unlink, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { readXlsx } from "@/lib/parseXlsx";
import { GRL019_LAYOUT } from "@/lib/grl019/layout";
import { Grl019Import, parseGrl019 } from "@/lib/grl019/parse";
import { Candidato, buildCandidatos, fmtCents, listTradings, parseDecimalBR, parsePtax } from "@/lib/grl019/reconcile";
import { cn } from "@/lib/utils";

const TODAS = "__todas__";
const PAGE = 25;

const Kpi = ({ icon: Icon, label, value, tone }: { icon: typeof Upload; label: string; value: string | number; tone: string }) => (
  <Card className="flex items-center gap-3 p-4">
    <div className={cn("flex h-10 w-10 items-center justify-center rounded-full", tone)}>
      <Icon className="h-5 w-5" />
    </div>
    <div>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-lg font-semibold">{value}</div>
    </div>
  </Card>
);

const Grl019 = () => {
  const [data, setData] = useState<(Grl019Import & { arquivo: string }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [trading, setTrading] = useState(TODAS);
  const [referencia, setReferencia] = useState("");
  const [ptaxText, setPtaxText] = useState("");
  const [busca, setBusca] = useState("");
  const [page, setPage] = useState(0);
  const [detalhe, setDetalhe] = useState<Candidato | null>(null);

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    setLoading(true);
    setError(null);
    try {
      const rows = await readXlsx(file, GRL019_LAYOUT);
      setData({ ...parseGrl019(rows), arquivo: file.name });
      setTrading(TODAS);
      setPage(0);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro ao ler o GRL019.");
    } finally {
      setLoading(false);
    }
  };

  const tradings = useMemo(() => (data ? listTradings(data.contratos) : []), [data]);
  const refNum = parseDecimalBR(referencia);
  const referenciaCents = refNum !== null && refNum > 0 ? Math.round(refNum * 100) : null;
  const ptax = parsePtax(ptaxText);
  const ptaxInvalida = ptaxText.trim() !== "" && ptax === null;

  const candidatos = useMemo(
    () =>
      data
        ? buildCandidatos(data.contratos, { trading: trading === TODAS ? null : trading, referenciaCents, ptax, busca })
        : [],
    [data, trading, referenciaCents, ptax, busca],
  );
  const pages = Math.max(1, Math.ceil(candidatos.length / PAGE));
  const pageRows = candidatos.slice(page * PAGE, page * PAGE + PAGE);
  const exatos = candidatos.filter((c) => c.exato).length;
  const semVinculo = candidatos.filter((c) => !c.contrato.trading).length;
  const usdSemPtax = candidatos.filter((c) => c.contrato.moeda === "USD" && ptax === null).length;

  return (
    <div className="min-h-screen bg-background">
      <AnalysisExitGuard active={!!(data || loading || referencia || ptaxText || busca)} />
      <header className="border-b bg-card">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-6 py-4">
          <div>
            <h1 className="text-xl font-semibold">Conciliação Bancária — GRL019</h1>
            <p className="text-sm text-muted-foreground">
              Pesquisa de contratos por valor recebido. Nenhuma conciliação é confirmada automaticamente.
            </p>
            <ModuleStorage module="GRL019" />
          </div>
          <BackToModules />
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-4 px-6 py-6">
        <Card className="flex flex-wrap items-center gap-4 p-4">
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-dashed px-4 py-2 text-sm hover:border-primary focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2">
            <Upload aria-hidden="true" className="h-4 w-4" />
            {loading ? "Lendo..." : data ? "Trocar GRL019" : "Importar GRL019 original (.xlsx/.xls)"}
            <input
              type="file"
              accept=".xlsx,.xls"
              className="sr-only"
              onChange={(e) => {
                handleFile(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
          </label>
          {data && (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <FileSpreadsheet className="h-4 w-4 text-success" />
              {data.arquivo} · {data.totalArquivo} contratos no arquivo · {data.contratos.length} de recebimento ·{" "}
              {data.expedicoes} expedições (apenas vínculo)
            </div>
          )}
        </Card>

        {error && (
          <div className="rounded-md border border-destructive/20 bg-destructive-soft p-3 text-sm text-destructive">{error}</div>
        )}

        {data && (
          <>
            <Card className="grid gap-4 p-4 md:grid-cols-4">
              <div>
                <Label htmlFor="trading">Trading / Cliente</Label>
                <Select value={trading} onValueChange={(v) => { setTrading(v); setPage(0); }}>
                  <SelectTrigger id="trading"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={TODAS}>Todas</SelectItem>
                    {tradings.map((t) => (
                      <SelectItem key={t} value={t}>{t}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label htmlFor="referencia">Valor recebido (R$)</Label>
                <Input id="referencia" inputMode="decimal" placeholder="Ex.: 2.550,00" value={referencia}
                  onChange={(e) => { setReferencia(e.target.value); setPage(0); }} />
              </div>
              <div>
                <Label htmlFor="ptax">PTAX negociada (USD)</Label>
                <Input id="ptax" inputMode="decimal" placeholder="Ex.: 5,4321" value={ptaxText}
                  onChange={(e) => setPtaxText(e.target.value)} className={cn(ptaxInvalida && "border-destructive")} />
                {ptaxInvalida && <p className="mt-1 text-xs text-destructive">Informe uma taxa positiva, até 6 casas.</p>}
              </div>
              <div>
                <Label htmlFor="busca">Pesquisar</Label>
                <Input id="busca" placeholder="Agricultor, contrato, CPF/CNPJ..." value={busca}
                  onChange={(e) => { setBusca(e.target.value); setPage(0); }} />
              </div>
            </Card>

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <Kpi icon={DollarSign} label="Referência ativa" value={fmtCents(referenciaCents)} tone="bg-primary-soft text-primary" />
              <Kpi icon={ListChecks} label="Candidatos" value={candidatos.length} tone="bg-muted text-foreground" />
              <Kpi icon={CheckCircle2} label="Valor exato" value={exatos} tone="bg-success/15 text-success" />
              <Kpi icon={Unlink} label="Sem vínculo" value={semVinculo} tone="bg-amber-100 text-amber-700" />
              <Kpi icon={AlertTriangle} label="USD sem PTAX" value={usdSemPtax} tone="bg-destructive-soft text-destructive" />
            </div>

            <Card className="overflow-hidden">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Situação</TableHead>
                    <TableHead>Agricultor</TableHead>
                    <TableHead>Contrato MX</TableHead>
                    <TableHead>Trading vinculada</TableHead>
                    <TableHead>Contr. vinculado</TableHead>
                    <TableHead>Moeda</TableHead>
                    <TableHead className="text-right">Valor negociado</TableHead>
                    <TableHead className="text-right">Comparável (R$)</TableHead>
                    <TableHead className="text-right">Diferença</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {pageRows.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={9} className="py-8 text-center text-muted-foreground">
                        Nenhum contrato encontrado com os filtros atuais.
                      </TableCell>
                    </TableRow>
                  )}
                  {pageRows.map((c) => (
                    <TableRow key={c.contrato.contrato} className={cn("cursor-pointer", c.exato && "bg-success/10")} onClick={() => setDetalhe(c)}>
                      <TableCell>
                        {c.exato ? (
                          <Badge className="bg-success text-success-foreground">Valor exato</Badge>
                        ) : c.alertas.length ? (
                          <Badge variant="outline" className="border-amber-400 text-amber-700">Revisar</Badge>
                        ) : (
                          <Badge variant="secondary">Candidato</Badge>
                        )}
                      </TableCell>
                      <TableCell className="font-medium">{c.contrato.agricultor}</TableCell>
                      <TableCell>{c.contrato.contrato}</TableCell>
                      <TableCell className="text-xs">{c.contrato.trading ?? <span className="text-amber-700">Sem vínculo</span>}</TableCell>
                      <TableCell>{c.contrato.contratoVinculado || "—"}</TableCell>
                      <TableCell>{c.contrato.moeda}</TableCell>
                      <TableCell className="text-right tabular-nums">{fmtCents(c.contrato.valorNegociacaoCents, c.contrato.moeda)}</TableCell>
                      <TableCell className="text-right tabular-nums">{fmtCents(c.comparavelCents)}</TableCell>
                      <TableCell className={cn("text-right tabular-nums", c.diferencaCents === 0 && "font-semibold text-success")}>
                        {fmtCents(c.diferencaCents)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <div className="flex items-center justify-between border-t px-4 py-2 text-sm text-muted-foreground">
                <span>
                  {candidatos.length ? `${page * PAGE + 1}–${Math.min((page + 1) * PAGE, candidatos.length)} de ${candidatos.length}` : "0"}
                </span>
                <div className="flex gap-2">
                  <Button variant="outline" size="sm" disabled={page === 0} onClick={() => setPage(page - 1)}>Anterior</Button>
                  <Button variant="outline" size="sm" disabled={page >= pages - 1} onClick={() => setPage(page + 1)}>Próxima</Button>
                </div>
              </div>
            </Card>
            <p className="text-xs text-muted-foreground">
              Referência financeira: VALOR NEGOCIAÇÃO (AJ). Contratos em USD usam somente a PTAX informada acima. Fretes,
              descontos e tributos não são calculados.
            </p>
          </>
        )}
      </main>

      <Sheet open={!!detalhe} onOpenChange={(o) => !o && setDetalhe(null)}>
        <SheetContent className="w-full overflow-y-auto sm:max-w-md">
          {detalhe && (
            <>
              <SheetHeader>
                <SheetTitle>Contrato {detalhe.contrato.contrato}</SheetTitle>
                <SheetDescription>{detalhe.contrato.agricultor}</SheetDescription>
              </SheetHeader>
              {detalhe.alertas.length > 0 && (
                <div className="mt-4 space-y-1 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-800">
                  {detalhe.alertas.map((a) => <div key={a}>• {a}</div>)}
                </div>
              )}
              <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
                {[
                  ["Status", detalhe.contrato.status],
                  ["CPF/CNPJ", detalhe.contrato.cpfCnpj],
                  ["Cód. Clifor", detalhe.contrato.codClifor],
                  ["Cooperativa", detalhe.contrato.empresa],
                  ["Produto", detalhe.contrato.produto],
                  ["Safra", detalhe.contrato.safra],
                  ["Data pagamento (ERP)", detalhe.contrato.dataPagamento],
                  ["Moeda", detalhe.contrato.moedaOriginal],
                  ["Valor negociação (AJ)", fmtCents(detalhe.contrato.valorNegociacaoCents, detalhe.contrato.moeda)],
                  ["Valor vinculado (AU)", fmtCents(detalhe.contrato.valorVinculadoCents)],
                  ["Trading", detalhe.contrato.trading ?? "Sem vínculo"],
                  ["Contrato vinculado", detalhe.contrato.contratoVinculado],
                  ["Frete", detalhe.contrato.tpFrete],
                  ["Observação", detalhe.contrato.observacao],
                ].map(([k, v]) => (
                  <div key={k} className={k === "Observação" || k === "Trading" ? "col-span-2" : ""}>
                    <dt className="text-xs text-muted-foreground">{k}</dt>
                    <dd className="font-medium">{v || "—"}</dd>
                  </div>
                ))}
              </dl>
            </>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
};

export default Grl019;
