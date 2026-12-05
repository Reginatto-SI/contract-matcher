import { randomUUID } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { readFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const [baseline, ...sizes] = process.argv.slice(2);
const tag = "0002_grl019_hardening";
const migration = baseline && baseline !== "working"
  ? execFileSync("git", ["show", `${baseline}:drizzle/migrations/${tag}.sql`], { cwd: root, encoding: "utf8" })
  : await readFile(new URL(`drizzle/migrations/${tag}.sql`, root), "utf8");
const previous = await Promise.all(["0000_grl019_conciliacoes", "0001_grl019_persistencia_completa"].map((name) =>
  readFile(new URL(`drizzle/migrations/${name}.sql`, root), "utf8")));
const volumes = sizes.length ? sizes.map(Number) : [10000, 50000];
if (volumes.some((count) => !Number.isSafeInteger(count) || count < 100)) throw new Error("Volume inválido");

const container = `grl019-bench-${randomUUID()}`;
function docker(args, input = "", onOutput = () => {}) {
  return new Promise((resolve, reject) => {
    const child = spawn("docker", ["--host=unix:///var/run/docker.sock", ...args]);
    let output = "";
    let error = "";
    child.stdout.on("data", (chunk) => { output += chunk; onOutput(chunk); });
    child.stderr.on("data", (chunk) => { error += chunk; });
    child.stdin.on("error", () => {});
    child.on("error", reject);
    child.on("close", (code) => code ? reject(new Error(error)) : resolve(output));
    child.stdin.end(input);
  });
}
const query = (db, sql, onOutput) => docker(["exec", "-i", container, "psql", "-XAtq", "-v", "ON_ERROR_STOP=1",
  "-U", "postgres", "-d", db], sql, onOutput);
const first = "00000000-0000-4000-8000-000000000401";
const same = "00000000-0000-4000-8000-000000000402";
const changed = "00000000-0000-4000-8000-000000000403";
const user = "00000000-0000-4000-8000-000000000100";
const session = "00000000-0000-4000-8000-000000000201";
const version = "00000000-0000-4000-8000-000000000300";
const claims = JSON.stringify({ sub: user, email: "equipe@jm-contratos.app", session_id: session });
const auth = `SET ROLE authenticated; SET request.jwt.claims = '${claims}';`;
const fixtures = `
  CREATE SCHEMA auth;
  CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$
    SELECT coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb
  $$;
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT (auth.jwt()->>'sub')::uuid $$;
  GRANT USAGE ON SCHEMA auth TO authenticated, anon, service_role;
`;

function workload(count) {
  const compact = !baseline || baseline === "working";
  const runImport = (label, id, prior, revision, edit) => `
    SELECT clock_timestamp() AS start \\gset
    ${auth}
    SELECT octet_length(result::text) AS reply_bytes FROM (
      SELECT public.grl019_registrar_importacao('${id}', 'synthetic.xlsx', ${count}, ${count}, 0,
        (SELECT report FROM pg_temp.fixture WHERE edited = ${edit}), ${prior ? `'${prior}'` : "NULL"}, '${revision}') AS result
    ) imported \\gset
    RESET ROLE;
    SELECT pg_stat_force_next_flush();
    SELECT '${label}', round(extract(epoch FROM clock_timestamp() - :'start'::timestamptz)*1000)::int,
      n_tup_ins, n_tup_upd, :'reply_bytes' FROM pg_stat_user_tables WHERE relname='grl019_contratos';
  `;
  return `
    CREATE TEMP TABLE fixture AS
    WITH source AS (
      SELECT i, jsonb_build_object('CONTRATO', i, 'COD.EMPRESA', '004', 'EMPRESA', 'Cooperativa Sintética',
        'MOEDA', CASE WHEN i%10=0 THEN 'USD' ELSE 'R$' END, 'VALOR NEGOCIAÇÃO', 100000+i,
        'CLIFOR CONTR. VINCULADO', 'Trading Sintética', 'CONTRATO VINCULADO', i+100000,
        'COD.CLIFOR', 100000+i, 'CPF/CNPJ', '', 'NOME/RAZÃO SOCIAL', 'Agricultor Sintético '||i,
        'TP FATURAMENTO', 'RECEBIMENTO') || (
          SELECT jsonb_object_agg('Coluna extra '||j, CASE WHEN j%4=0 THEN (i*j)::text
            WHEN j%4=1 THEN 'Sintético ' || ((i*j)%1937)
            WHEN j%4=2 THEN 'Classificação ' || (j%9)
            ELSE NULL END) FROM generate_series(1,47) j
        ) AS original FROM generate_series(1,${count}) i
    ), headers AS (
      SELECT label
      FROM jsonb_object_keys((SELECT original FROM source WHERE i=1)) label
    ), prepared AS (
      SELECT edited, i, CASE WHEN edited AND i<=5 THEN
        original || jsonb_build_object('EMPRESA','Cooperativa Sintética Renomeada') ELSE original END AS edited_original
      FROM (VALUES (false), (true)) versions(edited) CROSS JOIN source
    )
    SELECT edited, (
      jsonb_build_object('columns', (SELECT jsonb_agg(jsonb_build_object('label', label, 'key', label, 'id', label,
        'date', false, 'date1904', false) ORDER BY label) FROM headers),
      'contratos', jsonb_agg(jsonb_build_object('original', ${compact
        ? "(SELECT jsonb_agg(edited_original->label ORDER BY label) FROM headers)" : "edited_original"},
        'contrato', i::text, 'contratoVinculado', (i+100000)::text, 'status', 'Atendido',
        'empresa', CASE WHEN edited AND i<=5 THEN 'Cooperativa Sintética Renomeada' ELSE 'Cooperativa Sintética' END,
        'valorNegociacaoCents', (100000+i)*100, 'codClifor', (100000+i)::text,
        'agricultor', 'Agricultor Sintético '||i, 'moeda', CASE WHEN i%10=0 THEN 'USD' ELSE 'BRL' END,
        'trading', 'Trading Sintética') ORDER BY i),
      'arquivo', 'synthetic.xlsx', 'totalArquivo', ${count}, 'expedicoes', 0)
      ${compact ? "|| jsonb_build_object('originalEncoding', 'columns')" : ""}
    )::text AS report
    FROM prepared GROUP BY edited;
    GRANT SELECT ON fixture TO authenticated;
    SELECT 'payload_import', octet_length(report) FROM fixture WHERE NOT edited;
    ${runImport("initial", first, null, 0, false)}
    ${runImport("unchanged", same, first, 1, false)}
    ${runImport("changed_5", changed, same, 2, true)}
    SELECT 'storage', pg_total_relation_size('grl019_contratos'), pg_total_relation_size('grl019_imports'),
      sum(coalesce(pg_column_size(report),0)), sum(coalesce(pg_column_size(contract_keys),0)),
      sum(coalesce(octet_length(report),0)), sum(coalesce(octet_length(contract_keys::text),0))
    FROM grl019_imports;
    VACUUM FULL grl019_contratos, grl019_imports;
    SELECT 'compact_storage', pg_total_relation_size('grl019_contratos'), pg_total_relation_size('grl019_imports');
    INSERT INTO grl019_conciliacoes (id, received_cents, confirmed_at, allocations)
    SELECT 'synthetic-history-'||i, 10, now() - i * interval '1 minute', jsonb_build_array(jsonb_build_object(
      'contract', snapshot, 'units', 10, 'brlCents',10,'ptaxMicros', null))
    FROM generate_series(1,1200) i JOIN grl019_contratos c ON c.key = format('["code","4","%s"]', i);
    ANALYZE grl019_conciliacoes;
    ANALYZE grl019_contratos;
    ANALYZE grl019_imports;
    SELECT 'history_bytes', sum(octet_length(row_to_json(h)::text)) FROM (
      SELECT id, confirmed_at, received_cents, allocations, reversed_at FROM grl019_conciliacoes
    ) h;
    ${auth}
    \\echo plan_history
    EXPLAIN (ANALYZE, BUFFERS, SUMMARY)
      SELECT id, confirmed_at, received_cents, allocations, reversed_at FROM public.grl019_conciliacoes
      ORDER BY confirmed_at, id OFFSET 1000 LIMIT 500;
    \\echo plan_report
    EXPLAIN (ANALYZE, BUFFERS, SERIALIZE TEXT)
      SELECT id, imported_at, report, contract_keys FROM public.grl019_imports
      WHERE report IS NOT NULL ORDER BY imported_at DESC,id DESC LIMIT 1;
    \\echo plan_confirmation_50
    BEGIN;
    EXPLAIN (ANALYZE, BUFFERS, SUMMARY) SELECT public.grl019_confirmar('synthetic-bench', 500,
      (SELECT jsonb_agg(jsonb_build_object('key', format('["code","4","%s"]',i),'units',10,'brlCents',10))
       FROM generate_series(1,55) i WHERE i%10<>0),
      '${changed}', '3');
    ROLLBACK;
  `;
}

try {
  await docker(["run", "-d", "--rm", "--name", container, "--network", "none", "--shm-size=256m",
    "--tmpfs", "/var/lib/postgresql/data", "-e", "POSTGRES_HOST_AUTH_METHOD=trust", "postgres:17"]);
  let ready = false;
  for (let attempt = 0; attempt < 50; attempt++) {
    try {
      await docker(["exec", container, "pg_isready", "-h", "127.0.0.1"]);
      ready = true;
      break;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
  if (!ready) throw new Error("PostgreSQL isolado indisponível");
  process.stdout.write(await query("postgres", "SHOW server_version; CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;"));
  for (const count of volumes) {
    const database = `bench_${count}`;
    await query("postgres", `CREATE DATABASE ${database};`);
    await query(database, `${fixtures}\nBEGIN;\n${previous.join("\n")}\n${migration}\nCOMMIT;
      SELECT public.grl019_rotate_team_sessions('${version}');
      SELECT public.grl019_finish_team_login('${version}',public.grl019_begin_team_login('${version}','synthetic'),'${user}','${session}');
    `);
    console.log(`\n${count} contratos (${baseline ?? "working"}) · import ms, inserções cumulativas, atualizações cumulativas, bytes resposta`);
    await query(database, workload(count), (chunk) => process.stdout.write(chunk));
    await query("postgres", `DROP DATABASE ${database};`);
  }
} finally {
  await docker(["stop", container]).catch(() => undefined);
}
