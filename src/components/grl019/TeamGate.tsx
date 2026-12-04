import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Lock } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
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
    supabase.auth.getSession().then(({ data }) => setState(data.session ? "open" : "locked"));
    const { data } = supabase.auth.onAuthStateChange((_e, session) => setState(session ? "open" : "locked"));
    return () => data.subscription.unsubscribe();
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || !password) return;
    setBusy(true);
    setError(null);
    const { data, error: fnError } = await supabase.functions.invoke("team-login", { body: { password } });
    if (fnError || !data?.ok) {
      setBusy(false);
      setError(fnError && !(fnError as { context?: Response }).context?.status?.toString().startsWith("401")
        ? "Senha incorreta ou serviço indisponível. Tente novamente." : "Senha incorreta.");
      return;
    }
    await supabase.auth.setSession({ access_token: data.access_token, refresh_token: data.refresh_token });
    setBusy(false);
    setPassword("");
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
