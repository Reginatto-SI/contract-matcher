import { ArrowRight, FileCheck2, Landmark, Monitor } from "lucide-react";
import { Link } from "react-router-dom";
import { AppVersionLabel } from "@/components/AppVersionLabel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

const modules = [
  {
    code: "GRL053",
    path: "/grl053",
    name: "Conferência de Contratos",
    description: "Conferência de notas fiscais e contratos entre a cooperativa e seus clientes.",
    icon: FileCheck2,
  },
  {
    code: "GRL019",
    path: "/grl019",
    name: "Conciliação Bancária",
    description: "Conferência de recebimentos, contratos de agricultores e exportação financeira.",
    icon: Landmark,
  },
];

export default function ModuleCenter() {
  return (
    <div className="flex min-h-screen flex-col">
      <header className="border-b bg-card">
        <div className="mx-auto flex max-w-6xl items-center gap-3 px-5 py-4 sm:px-8">
          <span className="grid size-10 place-items-center rounded-lg bg-primary font-bold text-primary-foreground" aria-hidden="true">
            JM
          </span>
          <p className="font-semibold">JM — Central de Conferência</p>
        </div>
      </header>

      <main className="mx-auto w-full max-w-5xl flex-1 px-5 pb-12 pt-12 sm:px-8 sm:pt-20">
        <h1 className="mb-8 text-3xl font-semibold tracking-tight sm:mb-10 sm:text-4xl">
          Central de Módulos
        </h1>
        <div className="grid gap-5 md:grid-cols-2 md:gap-6">
          {modules.map(({ code, path, name, description, icon: Icon }) => (
            <Card key={code} className="flex flex-col rounded-xl p-6 shadow-sm sm:p-8">
              <div className="mb-6 flex items-center justify-between gap-3">
                <span className="grid size-12 place-items-center rounded-lg bg-accent text-primary">
                  <Icon aria-hidden="true" className="size-6" />
                </span>
                <Badge variant="outline" className="font-mono text-muted-foreground">{code}</Badge>
              </div>
              <h2 className="text-xl font-semibold tracking-tight sm:text-2xl">{name}</h2>
              <p className="mt-2 flex-1 text-sm leading-relaxed text-muted-foreground sm:text-base">{description}</p>
              <div className="mt-7 flex flex-wrap items-center justify-between gap-4 border-t pt-5">
                <span className="flex items-center gap-2 text-xs text-muted-foreground">
                  <Monitor aria-hidden="true" className="size-4" />
                  Processamento local
                </span>
                <Button asChild className="w-full sm:w-auto">
                  <Link to={path} aria-label={`Acessar módulo: ${name} (${code})`}>
                    Acessar módulo
                    <ArrowRight aria-hidden="true" />
                  </Link>
                </Button>
              </div>
            </Card>
          ))}
        </div>
      </main>

      <footer className="mx-auto w-full max-w-5xl px-5 pb-6 sm:px-8">
        <AppVersionLabel />
      </footer>
    </div>
  );
}
