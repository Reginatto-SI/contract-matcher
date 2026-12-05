import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const TEAM_EMAIL = "equipe@jm-contratos.app";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const enc = new TextEncoder();
async function digest(value: string) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(value)));
}
async function matches(input: string, expected: string) {
  const [a, b] = await Promise.all([digest(input), digest(expected)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

function sessionId(token: string) {
  // O token vem diretamente da resposta do Supabase Auth, nunca da requisição.
  const payload = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
  const id: unknown = JSON.parse(atob(payload)).session_id;
  if (typeof id !== "string" || !uuid.test(id)) throw new Error("session unavailable");
  return id;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } });
  try {
    if (req.method !== "POST") return json({ ok: false }, 405);
    const expected = Deno.env.get("TEAM_PASSWORD");
    const accountSecret = Deno.env.get("TEAM_ACCOUNT_SECRET");
    const version = Deno.env.get("TEAM_PASSWORD_VERSION");
    const url = Deno.env.get("SUPABASE_URL");
    const serverKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    if (!expected || !accountSecret || !version || !uuid.test(version) || !url || !serverKey || !anonKey) {
      return json({ ok: false }, 503);
    }
    const opts = { auth: { persistSession: false, autoRefreshToken: false } };
    const admin = createClient(url, serverKey, opts);
    const ip = (req.headers.get("x-forwarded-for") ?? "").split(",").at(-1)?.trim() || "unknown";
    const { data: attempt, error: reserveError } = await admin.rpc("grl019_begin_team_login", { p_version: version, p_ip: ip });
    if (reserveError) return json({ ok: false }, 503);
    if (attempt === null) return json({ ok: false }, 429);
    if (Number(req.headers.get("content-length")) > 4096) return json({ ok: false }, 400);
    const body = await req.json().catch(() => null);
    const password = body && typeof body.password === "string" && body.password.length <= 200 ? body.password : null;
    if (password === null) return json({ ok: false }, 400);
    if (!await matches(password, expected)) return json({ ok: false }, 401);

    const signer = createClient(url, anonKey, opts);
    const credentials = { email: TEAM_EMAIL, password: accountSecret };
    let { data, error } = await signer.auth.signInWithPassword(credentials);
    if (error?.code === "invalid_credentials") {
      // Primeiro acesso de um ambiente novo. Duas tentativas simultâneas podem
      // disputar a criação; só a autenticação normal e a atestação liberam acesso.
      await admin.auth.admin.createUser({ ...credentials, email_confirm: true });
      ({ data, error } = await signer.auth.signInWithPassword(credentials));
    }
    if (error || !data.session || !data.user) return json({ ok: false }, 503);

    const { error: attestError } = await admin.rpc("grl019_finish_team_login", {
      p_version: version, p_attempt: attempt, p_user: data.user.id, p_session: sessionId(data.session.access_token),
    });
    if (attestError) {
      await signer.auth.signOut({ scope: "local" });
      return json({ ok: false }, 503);
    }
    return json({ ok: true, access_token: data.session.access_token, refresh_token: data.session.refresh_token });
  } catch {
    return json({ ok: false }, 503);
  }
});
