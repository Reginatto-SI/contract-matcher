import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const TEAM_EMAIL = "equipe@jm-contratos.app";
const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILS_PER_IP = 8;
const MAX_FAILS_GLOBAL = 40;

const enc = new TextEncoder();
async function digest(value: string) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(value)));
}
const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
async function matches(input: string, expected: string) {
  const [a, b] = await Promise.all([digest(input), digest(expected)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
  try {
    if (req.method !== "POST") return json({ ok: false }, 405);
    const expected = Deno.env.get("TEAM_PASSWORD");
    const accountSecret = Deno.env.get("TEAM_ACCOUNT_SECRET");
    if (!expected || !accountSecret) return json({ ok: false, error: "not_configured" }, 500);
    const body = await req.json().catch(() => null);
    const password = body && typeof body.password === "string" && body.password.length <= 200 ? body.password : null;
    if (password === null) return json({ ok: false, error: "invalid" }, 400);

    const url = Deno.env.get("SUPABASE_URL")!;
    const opts = { auth: { persistSession: false, autoRefreshToken: false } };
    const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, opts);
    const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";
    const since = new Date(Date.now() - WINDOW_MS).toISOString();

    await admin.from("grl019_login_attempts").delete().lt("attempted_at", new Date(Date.now() - 86400000).toISOString());
    const [{ count: ipFails }, { count: allFails }] = await Promise.all([
      admin.from("grl019_login_attempts").select("id", { count: "exact", head: true }).eq("ip", ip).eq("ok", false).gte("attempted_at", since),
      admin.from("grl019_login_attempts").select("id", { count: "exact", head: true }).eq("ok", false).gte("attempted_at", since),
    ]);
    if ((ipFails ?? 0) >= MAX_FAILS_PER_IP || (allFails ?? 0) >= MAX_FAILS_GLOBAL) {
      return json({ ok: false, error: "too_many_attempts" }, 429);
    }

    const valid = await matches(password, expected);
    await admin.from("grl019_login_attempts").insert({ ip, ok: valid });
    if (!valid) return json({ ok: false }, 401);

    // A versão muda quando a senha da equipe muda; sessões emitidas antes deixam de valer.
    const version = hex(await digest(`grl019-pwv:${accountSecret}:${expected}`)).slice(0, 32);
    const { data: state } = await admin.from("grl019_auth_state").select("version, user_id").eq("id", 1).maybeSingle();
    let userId: string | null = state?.user_id ?? null;

    const signer = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, opts);
    const signIn = () => signer.auth.signInWithPassword({ email: TEAM_EMAIL, password: accountSecret });

    if (state?.version !== version || !userId) {
      if (!userId) {
        const created = await admin.auth.admin.createUser({
          email: TEAM_EMAIL, password: accountSecret, email_confirm: true, app_metadata: { pwv: version },
        });
        if (created.data.user) userId = created.data.user.id;
        else {
          const { data: list, error } = await admin.auth.admin.listUsers({ page: 1, perPage: 200 });
          if (error) throw error;
          userId = list.users.find((u) => u.email === TEAM_EMAIL)?.id ?? null;
          if (!userId) throw created.error ?? new Error("team user missing");
        }
      }
      const { error: updError } = await admin.auth.admin.updateUserById(userId, {
        password: accountSecret, app_metadata: { pwv: version }, email_confirm: true,
      });
      if (updError) throw updError;
      // Encerra todas as sessões anteriores à troca de senha.
      const first = await signIn();
      if (first.data.session) await admin.auth.admin.signOut(first.data.session.access_token, "global");
      const { error: stateError } = await admin.from("grl019_auth_state")
        .upsert({ id: 1, version, user_id: userId, updated_at: new Date().toISOString() });
      if (stateError) throw stateError;
    }

    const { data, error: signError } = await signIn();
    if (signError || !data.session) throw signError ?? new Error("no session");
    return json({ ok: true, access_token: data.session.access_token, refresh_token: data.session.refresh_token });
  } catch (e) {
    console.error("team-login failed", e instanceof Error ? e.message : "unknown");
    return json({ ok: false, error: "server_error" }, 500);
  }
});
