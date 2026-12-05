import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Lock } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { clearCloudCache, sessionIsValid } from "@/lib/grl019/history-store";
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
    let checkId = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    function lock() {
      clearCloudCache();
      setState("locked");
    }
    async function check() {
      const id = ++checkId;
      try {
        const { data, error } = await supabase.auth.getSession();
        const valid = !error && !!data.session && await sessionIsValid();
        if (active && id === checkId) {
          if (valid) setState("open");
          else lock();
        }
      } catch {
        if (active && id === checkId) lock();
      }
    }
    function scheduleCheck() {
      clearTimeout(timer);
      // O Supabase aguarda o callback de auth. Revalidar fora do callback evita reentrância.
      timer = setTimeout(() => { void check(); }, 0);
    }
    void check();
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") {
        ++checkId;
        if (active) lock();
      } else if (event === "TOKEN_REFRESHED") scheduleCheck();
    });
    window.addEventListener("focus", scheduleCheck);
    return () => {
      active = false;
      clearTimeout(timer);
      window.removeEventListener("focus", scheduleCheck);
      data.subscription.unsubscribe();
    };
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || !password) return;
    setBusy(true);
    setError(null);
    clearCloudCache();
    try {
      const { data, error: fnError } = await supabase.functions.invoke("team-login", { body: { password } });
      if (fnError || !data?.ok) {
        const status = (fnError as { context?: Response } | null)?.context?.status;
        setError(status === 401 ? "Senha incorreta."
          : status === 429 ? "Muitas tentativas. Aguarde 15 minutos e tente novamente."
          : "Serviço indisponível. Tente novamente.");
        return;
      }
      const { data: auth, error: authError } = await supabase.auth.setSession({
        access_token: data.access_token, refresh_token: data.refresh_token,
      });
      if (authError || !auth.session || !await sessionIsValid()) throw new Error("session unavailable");
      setState("open");
    } catch {
      setState("locked");
      setError("Não foi possível verificar a sessão. Tente novamente.");
    } finally {
      setBusy(false);
      setPassword("");
    }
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
