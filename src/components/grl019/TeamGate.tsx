import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Lock } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { sessionIsValid } from "@/lib/grl019/history-store";
import { BackToModules } from "@/components/ModuleNavigation";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/** Senha única da equipe: valida no servidor e libera a conta compartilhada. */
export function TeamGate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<"loading" | "locked" | "open">("loading");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    // Sessões anteriores a uma troca de senha deixam de valer no servidor.
    async function check(hasSession: boolean) {
      if (!hasSession) { if (active) setState("locked"); return; }
      const valid = await sessionIsValid();
      if (!active) return;
      if (!valid) await supabase.auth.signOut({ scope: "local" });
      setState(valid ? "open" : "locked");
    }
    supabase.auth.getSession().then(({ data }) => check(!!data.session));
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT" || !session) setState("locked");
    });
    return () => { active = false; data.subscription.unsubscribe(); };
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || !password) return;
    setBusy(true);
    setError(null);
    const { data, error: fnError } = await supabase.functions.invoke("team-login", { body: { password } });
    if (fnError || !data?.ok) {
      const status = (fnError as { context?: Response } | null)?.context?.status;
      setBusy(false);
      setError(status === 401 ? "Senha incorreta."
        : status === 429 ? "Muitas tentativas. Aguarde 15 minutos e tente novamente."
        : "Serviço indisponível. Tente novamente.");
      return;
    }
    await supabase.auth.setSession({ access_token: data.access_token, refresh_token: data.refresh_token });
    setBusy(false);
    setPassword("");
    setState("open");
  }

  if (state === "open") return <>{children}</>;
  if (state === "loading") return <div className="min-h-screen bg-background" />;
  return (
    <div className="grid min-h-screen place-items-center bg-background px-4">
      <Card className="w-full max-w-sm space-y-4 p-6 shadow-sm">
        <div className="flex items-center gap-3">
          <span className="grid size-10 place-items-center rounded-lg bg-primary-soft text-primary"><Lock className="size-5" aria-hidden="true" /></span>
          <div>
            <h1 className="text-base font-semibold">Conciliação GRL019</h1>
            <p className="text-xs text-muted-foreground">Informe a senha da equipe para continuar.</p>
          </div>
        </div>
        <form onSubmit={submit} className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="team-password">Senha da equipe</Label>
            <Input id="team-password" type="password" autoComplete="current-password" autoFocus
              value={password} onChange={(e) => setPassword(e.target.value)} />
          </div>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <Button type="submit" className="w-full" disabled={busy || !password}>{busy ? "Verificando..." : "Entrar"}</Button>
        </form>
        <BackToModules />
      </Card>
    </div>
  );
}
