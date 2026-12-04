import { useState, type FormEvent } from "react";
import { FileSpreadsheet, LoaderCircle, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { readGrl019Report, type Grl019Report } from "@/lib/grl019/report";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onImported: (report: Grl019Report) => void | Promise<void>;
  disabled?: boolean;
}

export function ImportDialog({ open, onOpenChange, onImported, disabled }: Props) {
  const [file, setFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  function changeOpen(next: boolean) {
    if (loading) return;
    if (!next) {
      setFile(null);
      setError("");
      setDragging(false);
    }
    onOpenChange(next);
  }

  function selectFile(selected: File | undefined) {
    if (!selected || loading) return;
    setError("");
    setFile(selected);
  }

  async function importFile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || loading) return;
    setLoading(true);
    setError("");
    try {
      const report = await readGrl019Report(file);
      await onImported(report);
      setFile(null);
      setDragging(false);
      onOpenChange(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Erro ao ler o GRL019.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogTrigger asChild><Button disabled={disabled}><Upload aria-hidden="true" />Importar GRL019</Button></DialogTrigger>
      <DialogContent
        className="max-h-[90dvh] w-[calc(100%-2rem)] overflow-y-auto rounded-xl"
        onInteractOutside={(event) => event.preventDefault()}
      >
        <form className="space-y-5" onSubmit={importFile} aria-busy={loading}>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><FileSpreadsheet aria-hidden="true" /> Importar relatório GRL019</DialogTitle>
            <DialogDescription>
              Use o relatório original de contratos do Maxicon, em XLS ou XLSX, com os cabeçalhos na linha 7 da primeira aba.
            </DialogDescription>
          </DialogHeader>
          <label
            className={cn(
              "flex cursor-pointer flex-col items-center gap-2 rounded-lg border border-dashed bg-muted/30 p-5 text-center text-sm focus-within:ring-2 focus-within:ring-ring",
              dragging && "border-primary bg-primary-soft",
              loading && "cursor-wait opacity-70",
            )}
            onDragOver={(event) => { event.preventDefault(); if (!loading) setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => {
              event.preventDefault();
              setDragging(false);
              selectFile(event.dataTransfer.files[0]);
            }}
          >
            <input
              type="file"
              accept=".xls,.xlsx"
              aria-label="Selecionar arquivo GRL019"
              className="sr-only"
              disabled={loading}
              onChange={(event) => { selectFile(event.target.files?.[0]); event.target.value = ""; }}
            />
            <Upload className="size-5 text-primary" aria-hidden="true" />
            <span className="max-w-full break-all font-medium">{file?.name ?? "Selecione ou arraste o arquivo"}</span>
            <span className="text-xs text-muted-foreground">{file ? "Clique para trocar o arquivo" : "Formatos aceitos: .xls e .xlsx"}</span>
          </label>
          {error && <p role="alert" className="break-words rounded-md bg-destructive-soft p-3 text-sm text-destructive">{error}</p>}
          <DialogFooter className="gap-2 sm:space-x-0">
            <Button type="button" variant="outline" onClick={() => changeOpen(false)} disabled={loading}>Cancelar</Button>
            <Button type="submit" disabled={!file || loading}>
              {loading ? <LoaderCircle className="animate-spin" aria-hidden="true" /> : <Upload aria-hidden="true" />}
              {loading ? "Importando…" : "Importar"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
