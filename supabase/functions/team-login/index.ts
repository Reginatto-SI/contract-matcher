import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const TEAM_EMAIL = "equipe@jm-contratos.app";

async function digest(value: string) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
}
async function matches(input: string, expected: string) {
  const [a, b] = await Promise.all([digest(input), digest(expected)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
  try {
    const expected = Deno.env.get("TEAM_PASSWORD");
    if (!expected) return json({ ok: false, error: "not_configured" }, 500);
    const { password } = await req.json().catch(() => ({ password: "" }));
    if (typeof password !== "string" || !(await matches(password, expected))) return json({ ok: false }, 401);

    // Senha interna da conta compartilhada: derivada, longa e nunca exposta.
    const accountPassword = Array.from(await digest(`jm-grl019-team:${expected}`), (b) => b.toString(16).padStart(2, "0")).join("");
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
      { auth: { persistSession: false, autoRefreshToken: false } });
    const { error } = await admin.auth.admin.createUser({ email: TEAM_EMAIL, password: accountPassword, email_confirm: true });
    if (error && !/already|registered|exists/i.test(error.message)) throw error;

    const signer = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
      { auth: { persistSession: false, autoRefreshToken: false } });
    const { data, error: signError } = await signer.auth.signInWithPassword({ email: TEAM_EMAIL, password: accountPassword });
    if (signError || !data.session) throw signError ?? new Error("no session");
    return json({ ok: true, access_token: data.session.access_token, refresh_token: data.session.refresh_token });
  } catch (e) {
    console.error("team-login failed", e instanceof Error ? e.message : e);
    return json({ ok: false, error: "server_error" }, 500);
  }
});
