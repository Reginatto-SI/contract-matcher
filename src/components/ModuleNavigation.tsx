import { ArrowLeft, Monitor } from "lucide-react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";

export function BackToModules() {
  return (
    <Button variant="outline" size="sm" asChild>
      <Link to="/">
        <ArrowLeft aria-hidden="true" />
        Central de Módulos
      </Link>
    </Button>
  );
}

export function ModuleStorage({ module }: { module: "GRL053" | "GRL019" }) {
  return (
    <p className="mt-2 flex items-start gap-2 text-xs leading-relaxed text-muted-foreground">
      <Monitor aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
      <span>
        {module === "GRL053"
          ? "Processamento local. Dados temporários. Arquivos não armazenados no banco de dados."
          : "Dados salvos no Lovable Cloud para a equipe: último GRL019 importado, conciliações, estornos e preferências de colunas."}
      </span>
    </p>
  );
}
