import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";

// O servidor deste teste é sempre novo, sem rede, e recebe somente fixtures sintéticas.
const container = `grl019-test-${randomUUID()}`;
const dockerHost = "unix:///var/run/docker.sock";
function docker(args, input = "") {
  return new Promise((resolve, reject) => {
    const child = spawn("docker", [`--host=${dockerHost}`, ...args], { stdio: ["pipe", "pipe", "pipe"] });
    let output = "";
    let diagnostic = "";
    child.stdout.on("data", (data) => { output += data; });
    child.stderr.on("data", (data) => { diagnostic += data; });
    child.stdin.on("error", () => {});
    child.on("error", reject);
    child.on("close", (code) => code === 0 ? resolve(output.trim()) : reject(new Error(diagnostic.trim())));
    child.stdin.end(input);
  });
}
const sql = (statement, transaction = false) => docker([
  "exec", "-i", container, "psql", "-XqAt", "-U", "postgres", "-v", "ON_ERROR_STOP=1",
  ...(transaction ? ["--single-transaction"] : []),
], statement);
const literal = (value) => value == null ? "NULL"
  : "'" + (typeof value === "string" ? value : JSON.stringify(value)).replaceAll("'", "''") + "'";
const user = "00000000-0000-4000-8000-000000000100";
const oldSession = "00000000-0000-4000-8000-000000000200";
const session = "00000000-0000-4000-8000-000000000201";
const generation = "00000000-0000-4000-8000-000000000300";
const nextGeneration = "00000000-0000-4000-8000-000000000301";
const legacyImport = "00000000-0000-4000-8000-000000000400";
const firstImport = "00000000-0000-4000-8000-000000000401";
const secondImport = "00000000-0000-4000-8000-000000000402";
const claims = (id, extra = {}) => ({
  sub: user, email: "equipe@jm-contratos.app", session_id: id, ...extra,
});
const role = (name, statement, jwt = {}) =>
  sql(`SET ROLE ${name}; SET request.jwt.claims TO ${literal(jwt)}; ${statement}`);
const auth = (statement) => role("authenticated", statement, claims(session));
const service = (statement) => role("service_role", statement);
const revision = () => auth("SELECT public.grl019_data_revision()->>'revision';");

function contract(id, options = {}) {
  const { company = "Cooperativa A", code = "004", currency = "R$", aj = 100, trading = "Trading A", linked = "201", owner = "21", client = "" } = options;
  return {
    original: {
      "CONTRATO": id, "CONTRATO CLIENTE": client, "EMPRESA": company, "COD.EMPRESA": code, "MOEDA": currency, "VALOR NEGOCIAÇÃO": aj,
      "CLIFOR CONTR. VINCULADO": trading, "CONTRATO VINCULADO": linked, "COD.CLIFOR": owner,
      "TP FATURAMENTO": "RECEBIMENTO",
    },
    // O cadastro precisa usar as colunas da origem, mesmo se campos derivados discordarem.
    contrato: id, empresa: "empresa inventada", valorNegociacaoCents: 123456789, moeda: "EUR", trading: "Trading inventada",
  };
}
function report(rows, compact = false) {
  const columns = Object.keys(rows[0].original).map((label) => ({ label, key: label }));
  const base = { columns, contratos: rows, arquivo: "synthetic.xlsx" };
  return compact ? { ...base, originalEncoding: "columns", contratos: rows.map((row) => ({
    ...row, original: columns.map(({ key }) => row.original[key] ?? null),
  })) } : base;
}
const importReportSql = (id, previous, rev, rows, compact) => `SELECT public.grl019_registrar_importacao(
  ${literal(id)}, 'synthetic.xlsx', ${rows.length}, ${rows.length}, 0, ${literal(JSON.stringify(report(rows, compact)))}, ${literal(previous)}, ${literal(rev)});`;
const importReport = (id, previous, rev, rows, compact = false) => auth(importReportSql(id, previous, rev, rows, compact))
  .then(JSON.parse).then((saved) => {
    const keys = Array(rows.length).fill(null);
    for (const [key, pos] of Object.entries(saved.keys)) keys[pos] = key;
    return { ...saved, keys };
  });
const confirm = (id, amount, lines, importId, rev, receivedOn) => auth(`SELECT public.grl019_confirmar(
  ${literal(id)}, ${amount}, ${literal(lines)}::jsonb, ${literal(importId)}, ${literal(rev)}${receivedOn === undefined ? "" : ", " + literal(receivedOn)});`).then(JSON.parse);
const allocation = (key, cents, units = cents, ptaxMicros = null) => ({ key, brlCents: cents, units, ptaxMicros });
const keyOf = (code, id) => JSON.stringify(["code", code, id]);

const stubs = `
  CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
  CREATE SCHEMA auth;
  CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$
    SELECT coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb
  $$;
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT (auth.jwt()->>'sub')::uuid $$;
  GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
`;
const legacyKey = keyOf("4", "LEGACY");
const legacySnapshot = {
  key: legacyKey, contract: "LEGACY", company: "Cooperativa A", companyCode: "4", identity: '["21","",""]',
  currency: "BRL", negotiatedCents: 10000, linkedContract: "201", trading: "Trading A",
};
const legacyRows = [contract("LEGACY")];
const legacyAllocations = [{ contract: legacySnapshot, brlCents: 4000, units: 4000, ptaxMicros: null }];

try {
  await docker(["run", "-d", "--rm", "--name", container, "--network", "none", "--tmpfs", "/var/lib/postgresql/data",
    "-e", "POSTGRES_HOST_AUTH_METHOD=trust", "postgres:17"]);
  let ready = false;
  for (let i = 0; i < 50; i++) {
    try {
      // A instância transitória do initdb só escuta no socket Unix.
      await docker(["exec", container, "pg_isready", "-h", "127.0.0.1"]);
      ready = true;
      break;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
  assert.ok(ready, "Postgres local não iniciou");
  await sql(stubs);
  for (const file of ["0000_grl019_conciliacoes", "0001_grl019_persistencia_completa"]) {
    await sql(await readFile(new URL(`../drizzle/migrations/${file}.sql`, import.meta.url), "utf8"), true);
  }
  await sql(`
    INSERT INTO public.grl019_auth_state (id, version, user_id) VALUES (1, 'old', ${literal(user)});
    INSERT INTO public.grl019_imports (id, arquivo, report, recebimentos, total_arquivo)
      VALUES (${literal(legacyImport)}, 'legacy', ${literal(JSON.stringify(report(legacyRows)))}, 1, 1);
    INSERT INTO public.grl019_contratos (key, contract, company, currency, negotiated_units, trading, import_id)
      VALUES (${literal(legacyKey)}, 'LEGACY', 'Cooperativa A', 'BRL', 10000, 'Trading A', ${literal(legacyImport)});
    INSERT INTO public.grl019_conciliacoes (id, received_cents, allocations)
      VALUES ('legacy-payment', 4000, ${literal(legacyAllocations)});
  `);
  const oldClaims = claims(oldSession, { app_metadata: { pwv: "old" } });
  assert.equal(await role("authenticated", "SELECT public.grl019_session_ok();", oldClaims), "t");
  await sql(await readFile(new URL("../drizzle/migrations/0002_grl019_hardening.sql", import.meta.url), "utf8"), true);
  assert.equal(await role("authenticated", "SELECT public.grl019_session_ok();", oldClaims), "f");
  assert.equal(await sql("SELECT count(*) FROM public.grl019_conciliacoes;"), "1");

  await assert.rejects(auth(`SELECT public.grl019_rotate_team_sessions('${generation}');`), /permission denied/);
  await service(`SELECT public.grl019_rotate_team_sessions('${generation}');`);
  await assert.rejects(service(`SELECT public.grl019_begin_team_login('${nextGeneration}', 'test');`), /grl019_login_disabled/);
  const attempts = await Promise.all(Array.from({ length: 11 }, () =>
    service(`SELECT public.grl019_begin_team_login('${generation}', 'same-ip');`)));
  assert.equal(attempts.filter(Boolean).length, 8);
  const attempt = attempts.find(Boolean);
  await service(`SELECT public.grl019_finish_team_login('${generation}', ${attempt}, '${user}', '${session}');`);
  await assert.rejects(service(`SELECT public.grl019_finish_team_login('${generation}', ${attempt}, '${user}', gen_random_uuid());`),
    /grl019_login_disabled/);
  assert.equal(await auth("SELECT public.grl019_session_ok();"), "t");
  assert.equal(await role("authenticated", "SELECT count(*) FROM public.grl019_conciliacoes;", oldClaims), "0");
  await auth("INSERT INTO public.grl019_preferencias (columns) VALUES ('[{\"id\":\"original\",\"visible\":true}]');");
  assert.equal(await auth("SELECT columns->0->>'id' FROM public.grl019_preferencias;"), "original");
  assert.deepEqual(JSON.parse(await auth("SELECT public.grl019_data_revision();")), {
    revision: "0", importId: legacyImport, sessionId: session, preferences: [{ id: "original", visible: true }],
  });
  assert.equal(await role("authenticated", "SELECT count(*) FROM public.grl019_preferencias;", oldClaims), "0");
  await assert.rejects(role("anon", "SELECT count(*) FROM public.grl019_conciliacoes;"), /permission denied/);
  await assert.rejects(auth("UPDATE public.grl019_contratos SET negotiated_units = 50000;"), /permission denied/);
  await assert.rejects(auth("SELECT * FROM public.grl019_team_sessions;"), /permission denied/);
  await assert.rejects(service("SELECT * FROM public.grl019_auth_state;"), /permission denied/);
  await assert.rejects(auth("SELECT public.grl019_confirmar('legacy-rpc', 1, '[]'::jsonb);"), /permission denied/);
  await assert.rejects(confirm("legacy-attempt", 100, [allocation(legacyKey, 100)], legacyImport, "0"), /grl019_contract_unavailable/);

  const rows = [
    ...legacyRows, contract("BRL-B", { code: "005", company: "Cooperativa B" }), contract("SAME-NAME", { code: "006" }),
    contract("NO-CODE", { code: "" }), contract("RENAMED", { company: "Cooperativa Renomeada" }),
    contract("USD-FULL", { currency: "US$", aj: 1 }), contract("USD-PART", { currency: "USD", aj: 10 }),
    contract("CONCURRENT", { aj: 10 }), contract("OTHER-TRADING", { trading: "Trading B" }),
  ];
  const saved = await importReport(firstImport, legacyImport, "0", rows, true);
  assert.equal(saved.revision, "1");
  assert.deepEqual(saved.keys, [legacyKey, keyOf("5", "BRL-B"), keyOf("6", "SAME-NAME"), null, keyOf("4", "RENAMED"),
    keyOf("4", "USD-FULL"), keyOf("4", "USD-PART"), keyOf("4", "CONCURRENT"), keyOf("4", "OTHER-TRADING")]);
  const malformed = report(legacyRows, true);
  malformed.contratos[0].original.pop();
  await assert.rejects(auth(`SELECT public.grl019_registrar_importacao(gen_random_uuid(), 'malformed.xlsx', 1, 1, 0,
    ${literal(JSON.stringify(malformed))}, ${literal(firstImport)}, '1');`), /grl019_invalid_import/);
  assert.equal(await revision(), "1");
  await assert.rejects(confirm("mixed-company", 200, [allocation(legacyKey, 100), allocation(saved.keys[2], 100)], firstImport, "1"),
    /grl019_company_mismatch/);
  await assert.rejects(confirm("mixed-trading", 200, [allocation(legacyKey, 100), allocation(saved.keys[8], 100)], firstImport, "1"),
    /grl019_trading_mismatch/);
  await assert.rejects(confirm("fake-units", 100, [allocation(legacyKey, 100, 1)], firstImport, "1"), /grl019_invalid_amount/);
  await assert.rejects(confirm("legacy-overpay", 6001, [allocation(legacyKey, 6001)], firstImport, "1"), /grl019_insufficient_balance/);

  const fakeSnapshot = { ...allocation(legacyKey, 100), contract: { ...legacySnapshot, currency: "USD", negotiatedCents: 1000000 } };
  const valid = [fakeSnapshot, allocation(saved.keys[4], 100)];
  const result = await confirm("official-source", 200, valid, firstImport, "1");
  assert.deepEqual(result.allocations.find(({ contract }) => contract.key === legacyKey).contract, legacySnapshot);
  assert.deepEqual(await confirm("official-source", 200, valid, firstImport, "1"), result);
  await assert.rejects(confirm("official-source", 201, valid, firstImport, "1"), /grl019_id_conflict/);

  await assert.rejects(confirm("usd-wrong-full", 512, [allocation(saved.keys[5], 512, 999999, 5123456)], firstImport, "2"),
    /grl019_conversion_mismatch/);
  const usdFull = await confirm("usd-full", 512, [allocation(saved.keys[5], 512, 1000000, 5123456)], firstImport, "2");
  assert.equal(usdFull.allocations[0].units, 1000000);
  await assert.rejects(confirm("usd-wrong-part", 100, [allocation(saved.keys[6], 100, 195182, 5123456)], firstImport, "3"),
    /grl019_conversion_mismatch/);
  const partial = await confirm("usd-part", 100, [allocation(saved.keys[6], 100, 195181, 5123456)], firstImport, "3");
  assert.equal(partial.allocations[0].ptaxMicros, 5123456);
  const undone = JSON.parse(await auth("SELECT public.grl019_estornar('usd-full', '4');"));
  assert.equal(undone.revision, "5");
  await confirm("usd-full-again", 512, [allocation(saved.keys[5], 512, 1000000, 5123456)], firstImport, "5");

  const simultaneous = await Promise.allSettled(["parallel-a", "parallel-b"].map((id) =>
    confirm(id, 800, [allocation(saved.keys[7], 800)], firstImport, "6")));
  assert.equal(simultaneous.filter(({ status }) => status === "fulfilled").length, 1);
  assert.match(simultaneous.find(({ status }) => status === "rejected").reason.message, /grl019_history_changed/);
  await assert.rejects(confirm("overdraw-after-parallel", 800, [allocation(saved.keys[7], 800)], firstImport, "7"),
    /grl019_insufficient_balance/);

  // A migração só promove chaves aprovadas no relatório vigente da 0002.
  await sql(await readFile(new URL("../drizzle/migrations/0003_grl019_cadastro_consolidado.sql", import.meta.url), "utf8"), true);
  assert.equal(await auth("SELECT public.grl019_data_revision()->>'catalogVersion';"), "6");
  assert.equal(await auth("SELECT jsonb_array_length(public.grl019_catalog_page('')->'rows');"), String(saved.keys.filter(Boolean).length));

  const changedRows = [contract("LEGACY", { company: "Cooperativa Renomeada" }), contract("USD-PART", { currency: "USD", aj: 10, linked: "999" }),
    contract("BRL-B", { code: "005", company: "Cooperativa B", owner: "999" }),
    contract("CONCURRENT", { aj: 11 }), contract("USD-FULL", { currency: "R$", aj: 1, trading: "Trading B" })];
  const importRace = await Promise.allSettled([
    importReport(secondImport, firstImport, "7", changedRows),
    confirm("import-race", 100, [allocation(saved.keys[7], 100)], firstImport, "7"),
  ]);
  assert.equal(importRace.filter(({ status }) => status === "fulfilled").length, 1);
  assert.match(importRace.find(({ status }) => status === "rejected").reason.message, /grl019_history_changed/);
  const current = importRace[0].status === "fulfilled" ? importRace[0].value
    : await importReport(secondImport, firstImport, await revision(), changedRows);
  assert.deepEqual(current.keys, [legacyKey, null, null, null, null]);
  await assert.rejects(confirm("old-import", 1, [allocation(legacyKey, 1)], firstImport, current.revision), /grl019_stale_import/);
  await assert.rejects(confirm("blocked-contract", 1, [allocation(saved.keys[6], 1, 2000, 5000000)], secondImport, current.revision),
    /grl019_contract_unavailable/);
  await assert.rejects(confirm("absent-contract", 1, [allocation(saved.keys[4], 1)], secondImport, current.revision),
    /grl019_contract_unavailable/);
  await assert.rejects(confirm("renamed-overdraw", 5901, [allocation(legacyKey, 5901)], secondImport, current.revision),
    /grl019_insufficient_balance/);
  await confirm("renamed-full", 5900, [allocation(legacyKey, 5900)], secondImport, current.revision);
  assert.equal(await sql("SELECT allocations->0->'contract'->>'company' FROM public.grl019_conciliacoes WHERE id = 'legacy-payment';"), "Cooperativa A");

  const fallbackImport = randomUUID();
  const fallbackRows = [contract("FALLBACK", { company: "Cooperativa C", code: "" })];
  const fallback = await importReport(fallbackImport, secondImport, await revision(), fallbackRows, true);
  assert.deepEqual(fallback.keys, [JSON.stringify(["name", "COOPERATIVA C", "FALLBACK"])]);
  const unchangedImport = randomUUID();
  const unchanged = await importReport(unchangedImport, fallbackImport, fallback.revision, fallbackRows, true);
  assert.deepEqual(unchanged.keys, fallback.keys);
  assert.equal(await sql("SELECT import_id FROM public.grl019_contratos WHERE contract = 'FALLBACK';"), fallbackImport);
  assert.equal(await sql("SELECT count(*) FROM public.grl019_imports WHERE report IS NOT NULL OR contract_keys IS NOT NULL;"), "1");
  await confirm("fallback-payment", 4000, [allocation(fallback.keys[0], 4000)], unchangedImport, unchanged.revision);
  const codeImport = randomUUID();
  const identified = await importReport(codeImport, unchangedImport, await revision(), [contract("FALLBACK", { company: "Cooperativa C", code: "7" })]);
  assert.deepEqual(identified.keys, fallback.keys);
  const renamedImport = randomUUID();
  const renamed = await importReport(renamedImport, codeImport, await revision(), [contract("FALLBACK", { company: "Cooperativa Nova", code: "7" })]);
  assert.deepEqual(renamed.keys, fallback.keys);
  await assert.rejects(confirm("fallback-overdraw", 6001, [allocation(fallback.keys[0], 6001)], renamedImport, renamed.revision),
    /grl019_insufficient_balance/);

  const a = { company: "Cooperativa Sintética A", code: "40", client: "00071" };
  const b = { company: "Cooperativa Sintética B", code: "41", client: "" };
  const aId = randomUUID();
  const aRows = [contract("SAME-MX", a), contract("A-ABSENT", a)];
  const aSaved = await importReport(aId, renamedImport, await revision(), aRows, true);
  const [aKey, absentKey] = aSaved.keys;
  const aPayment = await confirm("phase-six-a", 4000, [allocation(aKey, 4000)], aId, aSaved.revision);
  assert.equal(aPayment.allocations[0].contract.clientContract, "00071");
  const bId = randomUUID();
  const bSaved = await importReport(bId, aId, await revision(), [contract("SAME-MX", b)]);
  const [bKey] = bSaved.keys;
  assert.notEqual(aKey, bKey);
  const bPayment = await confirm("phase-six-b", 1, [allocation(bKey, 1)], bId, bSaved.revision);
  assert.equal(bPayment.allocations[0].contract.clientContract, "");
  await confirm("phase-six-other-coop", 100, [allocation(aKey, 100)], bId, await revision());
  const partialId = randomUUID();
  const partialA = await importReport(partialId, bId, await revision(), [contract("SAME-MX", { ...a, client: "00072" })]);
  assert.deepEqual(partialA.keys, [aKey]);
  assert.equal(await sql(`SELECT source_current FROM public.grl019_contratos WHERE key = ${literal(absentKey)};`), "f");
  await assert.rejects(confirm("phase-six-absent", 1, [allocation(absentKey, 1)], partialId, partialA.revision),
    /grl019_contract_unavailable/);
  await assert.rejects(confirm("phase-six-balance", 5901, [allocation(aKey, 5901)], partialId, partialA.revision),
    /grl019_insufficient_balance/);
  await assert.rejects(confirm("phase-six-mix", 2, [allocation(aKey, 1), allocation(bKey, 1)], partialId, partialA.revision),
    /grl019_company_mismatch/);

  const mixedId = randomUUID();
  const mixed = await importReport(mixedId, partialId, await revision(), [contract("SAME-MX", a), contract("SAME-MX", b)]);
  assert.deepEqual(mixed.keys, [aKey, bKey]);
  const conflictId = randomUUID();
  const conflict = await importReport(conflictId, mixedId, await revision(), [
    contract("SAME-MX", { ...a, aj: 101 }), contract("SAME-MX", b), contract("SAME-MX", b),
  ]);
  assert.deepEqual(conflict.keys, [null, null, null]);
  await assert.rejects(confirm("phase-six-conflict", 1, [allocation(aKey, 1)], conflictId, conflict.revision),
    /grl019_contract_unavailable/);
  const catalog = JSON.parse(await auth("SELECT public.grl019_catalog_page('');"));
  assert.equal(catalog.rows.filter(({ key }) => key === aKey || key === bKey).length, 2);
  assert.equal(catalog.rows.find(({ key }) => key === aKey).source_import_id, mixedId);
  assert.equal(await sql("SELECT allocations->0->'contract'->>'clientContract' FROM public.grl019_conciliacoes WHERE id = 'phase-six-a';"), "00071");
  assert.equal(await sql("SELECT count(*) FROM public.grl019_imports WHERE report IS NOT NULL;"), "1");

  await sql(await readFile(new URL("../drizzle/migrations/0004_grl019_referencias_pendencias.sql", import.meta.url), "utf8"), true);
  assert.equal(await auth("SELECT public.grl019_data_revision()->>'catalogVersion';"), "7");
  const page = async () => JSON.parse(await auth("SELECT public.grl019_catalog_page('');"));
  const findPending = async () => (await page()).rows.filter(({ reason }) => reason);
  assert.deepEqual((await findPending()).map(({ reason }) => reason).sort(), ["conflict", "duplicate"]);
  await assert.rejects(auth(`SELECT grl019_private.grl019_registrar_importacao(NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL);`),
    /permission denied/);

  const aNext = { company: "Cooperativa A revisão", code: "51", client: "000071" };
  const bNext = { company: "Cooperativa B revisão", code: "52", client: "000099" };
  const correctedA = randomUUID();
  const aRows59 = [contract("COMERCIAL", aNext), contract("PENDENTE", { ...aNext, trading: "" }),
    contract("DUPLICADO", aNext), contract("DUPLICADO", aNext)];
  const aRevision = await revision();
  const a59 = await importReport(correctedA, conflictId, aRevision, aRows59, true);
  assert.deepEqual(await importReport(correctedA, conflictId, aRevision, aRows59, true), a59);
  const commercialKey = a59.keys[0];
  await confirm("comercial-original", 2000, [allocation(commercialKey, 2000)], correctedA, a59.revision);
  const bNextId = randomUUID();
  const b59 = await importReport(bNextId, correctedA, await revision(), [contract("COMERCIAL", bNext), contract("PENDENTE", bNext)], true);
  assert.notEqual(commercialKey, b59.keys[0]);
  const archivedPending = (await findPending()).filter(({ company_code }) => company_code === "51");
  assert.deepEqual(archivedPending.map(({ reason }) => reason).sort(), ["duplicate", "trading"]);
  for (const pending of archivedPending) {
    assert.equal(pending.source_import_id, correctedA);
    assert.ok(Array.isArray(pending.source_row.original));
    await assert.rejects(confirm("pendente-bloqueado", 1, [allocation(pending.key, 1)], bNextId, b59.revision),
      /grl019_contract_unavailable/);
  }
  await assert.rejects(confirm("pendente-chave-financeira", 1, [allocation(keyOf("51", "PENDENTE"), 1)], bNextId, b59.revision),
    /grl019_contract_unavailable/);

  const legacyA = randomUUID();
  const withoutClientColumn = (id) => {
    const row = contract(id, aNext);
    delete row.original["CONTRATO CLIENTE"];
    return row;
  };
  const a58 = await importReport(legacyA, bNextId, b59.revision,
    ["COMERCIAL", "PENDENTE", "DUPLICADO"].map(withoutClientColumn), true);
  assert.deepEqual(a58.keys, [commercialKey, keyOf("51", "PENDENTE"), keyOf("51", "DUPLICADO")]);
  assert.equal((await findPending()).filter(({ company_code }) => company_code === "51").length, 0);
  assert.notEqual(a58.keys[1], b59.keys[1]);
  const carried = (await page()).rows.find(({ key }) => key === commercialKey);
  assert.equal(carried.client_contract, "000071");
  assert.equal(carried.client_contract_carried, true);
  assert.equal((await page()).rows.find(({ key }) => key === b59.keys[0]).client_contract, "000099");
  await assert.rejects(confirm("comercial-excesso", 8001, [allocation(commercialKey, 8001)], legacyA, a58.revision),
    /grl019_insufficient_balance/);
  const carriedPayment = await confirm("comercial-herdado", 300, [allocation(commercialKey, 300)], legacyA, a58.revision);
  assert.equal(carriedPayment.allocations[0].contract.clientContract, "000071");
  assert.equal(carriedPayment.allocations[0].contract.clientContractCarried, true);
  await auth(`SELECT public.grl019_estornar('comercial-herdado', ${literal(carriedPayment.revision)});`);

  const clearedA = randomUUID();
  const cleared = await importReport(clearedA, legacyA, await revision(), [contract("COMERCIAL", { ...aNext, client: "" })], true);
  const clearedRow = (await page()).rows.find(({ key }) => key === commercialKey);
  assert.equal(clearedRow.client_contract, "");
  assert.equal(clearedRow.client_contract_carried, null);
  const clearedPayment = await confirm("comercial-vazio", 8000, [allocation(commercialKey, 8000)], clearedA, cleared.revision);
  assert.equal(clearedPayment.allocations[0].contract.clientContract, "");
  assert.equal(await sql("SELECT allocations->0->'contract'->>'clientContract' FROM public.grl019_conciliacoes WHERE id = 'comercial-original';"), "000071");
  assert.equal(await sql("SELECT reversed_at IS NOT NULL FROM public.grl019_conciliacoes WHERE id = 'comercial-herdado';"), "t");
  assert.equal(await sql("SELECT count(*) FROM public.grl019_imports WHERE report IS NOT NULL;"), "1");
  assert.equal(await role("anon", "SELECT has_table_privilege('public.grl019_pendencias', 'SELECT');"), "f");

  const ambiguousId = randomUUID();
  const nameScope = { company: "Cooperativa Sintética por Nome", code: "" };
  const ambiguous = await importReport(ambiguousId, clearedA, await revision(),
    [contract("RESOLVER-NOME", nameScope), contract("RESOLVER-NOME", { ...nameScope, code: "53" })]);
  assert.deepEqual(ambiguous.keys, [null, null]);
  const scopePending = async () => (await findPending()).filter(({ key }) => key.includes("RESOLVER-NOME"));
  assert.equal((await scopePending()).length, 2);
  const regularized = await importReport(randomUUID(), ambiguousId, ambiguous.revision, [contract("RESOLVER-NOME", nameScope)]);
  assert.ok(regularized.keys[0]);
  assert.equal((await scopePending()).length, 0);

  const volumeRow = (mx, { weight = 600, price = 100, aj = 1000, currency = "R$" } = {}) => {
    const row = contract(mx, { code: "71", company: "Cooperativa Volumétrica", aj, currency });
    Object.assign(row.original, { "PESO CONTRATADO": weight, "PREÇO UNIT. S/ICMS": price, "DESC.ITEM": "Milho sintético",
      "DATA EMISSÃO": "17/10/2026", "DATA VENCTO": "15/12/2026", "DATA PAGAMENTO": "06/12/2026" });
    return row;
  };
  const legacyVolumeId = randomUUID();
  const legacyVolumeImport = await importReport(legacyVolumeId,
    await auth("SELECT public.grl019_data_revision()->>'importId';"), await revision(), [volumeRow("VOLUME-LEGADO")], true);
  await confirm("volume-legado-anterior", 10000, [allocation(legacyVolumeImport.keys[0], 10000)], legacyVolumeId, legacyVolumeImport.revision);
  const paymentCount = await sql("SELECT count(*) FROM public.grl019_conciliacoes;");
  await sql(await readFile(new URL("../drizzle/migrations/0005_grl019_volume_datas.sql", import.meta.url), "utf8"), true);
  assert.equal(await sql("SELECT count(*) FROM public.grl019_conciliacoes;"), paymentCount);
  assert.equal(await sql("SELECT allocations->0 ? 'receivedOn' FROM public.grl019_conciliacoes WHERE id='legacy-payment';"), "f");
  const kilograms = (volume) => Number(BigInt(volume.numerator) * 1_000_000n / BigInt(volume.denominator)) / 1_000_000;
  const datedImport = randomUUID();
  const dated = await importReport(datedImport, (await auth("SELECT public.grl019_data_revision()->>'importId';")), await revision(), [
    volumeRow("VOLUME"), volumeRow("USD-VOL", { weight: 60, price: 100, aj: 100, currency: "US$" }),
    volumeRow("RESIDUO", { weight: 100, price: 10, aj: 16.67 }),
    volumeRow("SEM-PRECO", { price: "erro" }), volumeRow("DIVERGE", { weight: 601 }), volumeRow("VOLUME-LEGADO"),
  ], true);
  const [brlKey, usdKey, residualKey, invalidKey, divergenceKey, legacyVolumeKey] = dated.keys;
  await assert.rejects(confirm("sem-data-nova", 100, [allocation(brlKey, 100)], datedImport, dated.revision), /permission denied/);
  await assert.rejects(confirm("data-impossivel", 100, [allocation(brlKey, 100)], datedImport, dated.revision, "2026-02-30"),
    /grl019_invalid_received_date/);
  const brlPartial = await confirm("volume-parcial", 90000, [allocation(brlKey, 90000)], datedImport, dated.revision, "2026-12-04");
  const part = brlPartial.allocations[0];
  assert.equal(kilograms(part.volume.kg), 540);
  assert.equal(kilograms(part.volume.balanceKg), 60);
  assert.equal(part.financialBalanceUnits, 10000);
  assert.equal(part.receivedOn, "2026-12-04");
  assert.equal(part.terms.issuedOn, "2026-10-17");
  assert.equal(part.terms.dueOn, "2026-12-15");
  assert.equal(part.terms.erpPaidOn, "2026-12-06");
  assert.equal(part.terms.product, "Milho sintético");
  assert.ok(Number.isFinite(Date.parse(brlPartial.confirmedAt)));
  assert.deepEqual(await confirm("volume-parcial", 90000, [allocation(brlKey, 90000)], datedImport, dated.revision, "2026-12-04"), brlPartial);
  await assert.rejects(confirm("volume-parcial", 90000, [allocation(brlKey, 90000)], datedImport, dated.revision, "2026-12-05"),
    /grl019_id_conflict/);
  const mixedVolume = await confirm("volume-distribuido", 20000, [
    allocation(brlKey, 10000), allocation(usdKey, 10000, 20_000_000, 5_000_000),
  ], datedImport, await revision(), "2026-12-05");
  const brlIntegral = mixedVolume.allocations.find(({ contract }) => contract.key === brlKey);
  assert.equal(kilograms(brlIntegral.volume.kg), 60);
  assert.equal(kilograms(brlIntegral.volume.balanceKg), 0);
  const usdNext = await confirm("volume-usd-taxa-2", 8000, [allocation(usdKey, 8000, 20_000_000, 4_000_000)],
    datedImport, await revision(), "2026-12-06");
  assert.equal(kilograms(usdNext.allocations[0].volume.kg), 12);
  assert.equal(kilograms(usdNext.allocations[0].volume.balanceKg), 36);
  const residual = await confirm("volume-residuo-parcial", 1666, [allocation(residualKey, 1666)], datedImport, await revision(), "2026-12-07");
  assert.equal(kilograms(residual.allocations[0].volume.kg), 99.96);
  const residualDone = await confirm("volume-residuo-integral", 1, [allocation(residualKey, 1)], datedImport, await revision(), "2026-12-07");
  assert.equal(kilograms(residualDone.allocations[0].volume.kg), 0.04);
  assert.equal(kilograms(residualDone.allocations[0].volume.balanceKg), 0);
  const invalid = await confirm("volume-invalido", 200, [allocation(invalidKey, 100), allocation(divergenceKey, 100)],
    datedImport, await revision(), "2026-12-07");
  assert.deepEqual(invalid.allocations.map(({ volume }) => volume.issue).sort(), ["basis", "divergence"]);
  await auth(`SELECT public.grl019_estornar('volume-distribuido', ${literal(await revision())});`);
  const restored = await confirm("volume-restaurado", 10000, [allocation(brlKey, 10000)], datedImport, await revision(), "2026-12-07");
  assert.equal(kilograms(restored.allocations[0].volume.kg), 60);
  assert.equal(kilograms(restored.allocations[0].volume.balanceKg), 0);
  const knownAfterLegacy = await confirm("volume-após-legado", 10000, [allocation(legacyVolumeKey, 10000)],
    datedImport, await revision(), "2026-12-07");
  assert.equal(kilograms(knownAfterLegacy.allocations[0].volume.kg), 60);
  assert.equal(knownAfterLegacy.allocations[0].volume.issue, "history");
  assert.equal(knownAfterLegacy.allocations[0].volume.balanceKg, null);
  const outerCoop = volumeRow("OUTRA-COOPERATIVA");
  outerCoop.original["COD.EMPRESA"] = "72";
  outerCoop.original.EMPRESA = "Cooperativa Isolada";
  const otherVolumeId = randomUUID();
  await importReport(otherVolumeId, datedImport, await revision(), [outerCoop]);
  const archivedVolume = await confirm("volume-origem-arquivada", 5000, [allocation(usdKey, 5000, 10_000_000, 5_000_000)],
    otherVolumeId, await revision(), "2026-12-07");
  assert.equal(kilograms(archivedVolume.allocations[0].volume.kg), 6);
  assert.equal(archivedVolume.allocations[0].terms.sackPrice, "100");
  const changedVolumeId = randomUUID();
  await importReport(changedVolumeId, otherVolumeId, await revision(), [
    volumeRow("USD-VOL", { weight: 120, price: 50, aj: 100, currency: "US$" }),
  ]);
  const changedVolume = await confirm("volume-base-mudou", 5000, [allocation(usdKey, 5000, 10_000_000, 5_000_000)],
    changedVolumeId, await revision(), "2026-12-07");
  assert.equal(changedVolume.allocations[0].volume.issue, "changed");
  assert.equal(changedVolume.allocations[0].volume.balanceKg, null);
  assert.equal(await sql("SELECT allocations->0->'terms'->>'sackPrice' FROM public.grl019_conciliacoes WHERE id='volume-usd-taxa-2';"), "100");

  const up = { weight: 100, price: 10, aj: 16.67, currency: "US$" };
  const down = { weight: 99.98, price: 10, aj: 16.66, currency: "US$" };
  const volumePending = volumeRow("RESIDUO-PENDENTE", up);
  volumePending.original["CLIFOR CONTR. VINCULADO"] = "";
  const distinctCoop = volumeRow("RESIDUO-PENDENTE", up);
  distinctCoop.original["COD.EMPRESA"] = "72";
  distinctCoop.original.EMPRESA = "Cooperativa Isolada";
  const roundImportId = randomUUID();
  const roundImport = await importReport(roundImportId, changedVolumeId, await revision(), [
    volumeRow("RESIDUO-USD-V1", up), volumeRow("RESIDUO-USD-V2", up), volumeRow("RESIDUO-USD-BAIXO", down),
    volumePending, volumeRow("RESIDUO-DUPLICADO", up), volumeRow("RESIDUO-DUPLICADO", up), distinctCoop,
  ], true);
  const [oldKey, newKey, downKey, pendingKey, duplicate1, duplicate2, distinctKey] = roundImport.keys;
  assert.deepEqual([pendingKey, duplicate1, duplicate2], [null, null, null]);
  assert.ok(distinctKey);
  const day = "2026-12-07";
  const settle = async (id, key, cents, units, rate = 5_000_000) =>
    (await confirm(id, cents, [allocation(key, cents, units, rate)], roundImportId, await revision(), day)).allocations[0];
  const oldPartial = await settle("residuo-0005-parcial", oldKey, 8334, 16_668_000);
  assert.equal(kilograms(oldPartial.volume.kg), 100.008);
  assert.equal(kilograms(oldPartial.volume.balanceKg), -0.008);
  const storedOld = await sql("SELECT allocations::text FROM public.grl019_conciliacoes WHERE id='residuo-0005-parcial';");
  await sql(await readFile(new URL("../drizzle/migrations/0006_grl019_residuos_volumetricos.sql", import.meta.url), "utf8"), true);
  const oldClose = await settle("residuo-0005-fechamento", oldKey, 1, 2000);
  assert.equal(oldClose.volume.issue, "residual");
  assert.equal(oldClose.volume.balanceKg, null);
  assert.equal(await sql("SELECT allocations::text FROM public.grl019_conciliacoes WHERE id='residuo-0005-parcial';"), storedOld);

  const adjusted = await settle("residuo-0006-parcial", newKey, 8334, 16_668_000);
  assert.equal(adjusted.units, 16_668_000);
  assert.equal(adjusted.financialBalanceUnits, 2000);
  assert.equal(adjusted.volume.version, 2);
  assert.equal(kilograms(adjusted.volume.kg), 100);
  assert.equal(kilograms(adjusted.volume.nominalKg), 100.008);
  assert.equal(kilograms(adjusted.volume.balanceKg), 0);
  const close = await settle("residuo-0006-integral", newKey, 1, 2000);
  assert.equal(close.financialBalanceUnits, 0);
  assert.equal(kilograms(close.volume.kg), 0);
  assert.equal(kilograms(close.volume.nominalKg), 0.012);
  assert.equal(kilograms(close.volume.balanceKg), 0);

  const reverse = async (id) => auth(`SELECT public.grl019_estornar(${literal(id)}, ${literal(await revision())});`);
  await reverse("residuo-0006-parcial");
  const closeWithOtherRate = await settle("residuo-0006-outra-ptax", newKey, 6667, 16_668_000, 4_000_000);
  assert.equal(closeWithOtherRate.ptaxMicros, 4_000_000);
  assert.equal(kilograms(closeWithOtherRate.volume.kg), 100);
  assert.equal(kilograms(closeWithOtherRate.volume.balanceKg), 0);
  await reverse("residuo-0006-integral");
  const closeAfterReverse = await settle("residuo-0006-estorno-inverso", newKey, 1, 2000, 7_000_000);
  assert.equal(kilograms(closeAfterReverse.volume.kg), 0);
  assert.equal(kilograms(closeAfterReverse.volume.balanceKg), 0);

  const roundedDown = await settle("residuo-0006-para-baixo", downKey, 8330, 16_660_000);
  assert.equal(kilograms(roundedDown.volume.kg), 99.98);
  assert.equal(kilograms(roundedDown.volume.nominalKg), 99.96);
  assert.equal(kilograms(roundedDown.volume.balanceKg), 0);
  await assert.rejects(settle("residuo-0006-bloqueio", keyOf("71", "RESIDUO-PENDENTE"), 1, 2000), /grl019_contract_unavailable/);
  await assert.rejects(settle("residuo-0006-duplicado", keyOf("71", "RESIDUO-DUPLICADO"), 1, 2000), /grl019_contract_unavailable/);
  await settle("residuo-0006-coop-distinta", distinctKey, 1, 2000);

  const resolvedVolId = randomUUID();
  const resolvedVol = await importReport(resolvedVolId, roundImportId, await revision(), [
    volumeRow("RESIDUO-PENDENTE", up), volumeRow("RESIDUO-DUPLICADO", up),
  ], true);
  assert.deepEqual(resolvedVol.keys, [keyOf("71", "RESIDUO-PENDENTE"), keyOf("71", "RESIDUO-DUPLICADO")]);
  assert.equal((await findPending()).filter(({ key, company_code }) => company_code === "71" &&
    (key.includes("RESIDUO-PENDENTE") || key.includes("RESIDUO-DUPLICADO"))).length, 0);
  const regularizedVolume = await confirm("residuo-regularizado", 8335, [allocation(resolvedVol.keys[0], 8335, 16_670_000, 5_000_000)],
    resolvedVolId, resolvedVol.revision, day);
  assert.equal(kilograms(regularizedVolume.allocations[0].volume.kg), 100);

  await sql(await readFile(new URL("../drizzle/migrations/0007_grl019_extratos_ofx.sql", import.meta.url), "utf8"), true);
  const ofxContext = async (accounts) => JSON.parse(await auth(`SELECT public.grl019_ofx_context(${literal(accounts)}::jsonb);`));
  const ofxImport = async (files) => JSON.parse(await auth(`SELECT public.grl019_ofx_import(${literal(files)}::jsonb);`));
  const ofxList = async (filters) => JSON.parse(await auth(`SELECT public.grl019_ofx_list(${literal(filters)}::jsonb);`));
  const rowOfx = (fitid, amount = 12001, extras = {}) => ({ fitid, cents: amount, postedOn: "2026-12-02",
    type: amount > 0 ? "CREDIT" : "DEBIT", memo: "Operação sintética", reference: null, ...extras });
  const bankFile = (account, entries, scope) => ({ bank: "748", currency: "BRL", accountType: "CHECKING", account, startOn: "2026-12-01", endOn: "2026-12-09", entries, scope });
  const accountsOfx = Array.from({ length: 9 }, (_, index) => `000-SINT-${index}`);
  const batch = accountsOfx.map((account, index) => bankFile(account,
    Array.from({ length: index === 8 ? 108 : 110 }, (_, seq) => rowOfx(String(seq).padStart(5, "0"),
      seq < (index === 8 ? 60 : 59) ? 12001 : -123)), index === 8 ? "code:72" : "code:71"));
  assert.deepEqual((await ofxContext(accountsOfx)).matches, Array(9).fill(null));
  assert.deepEqual(await ofxImport(batch), { new: 988, duplicates: 0, review: 0 });
  const bankAccounts = await ofxContext(accountsOfx);
  assert.equal(bankAccounts.accounts.length, 9);
  assert.ok(bankAccounts.matches.every(Boolean));
  assert.ok(!JSON.stringify(bankAccounts).includes(accountsOfx[0]));
  const repeat = batch.map(({ scope: _scope, ...file }) => ({ ...file, entries: [...file.entries].reverse() }));
  assert.deepEqual(await ofxImport(repeat), { new: 0, duplicates: 988, review: 0 });
  assert.equal(await sql("SELECT count(*) FROM public.grl019_ofx_importacoes"), "9");
  assert.equal((await ofxList({ nature: "credit" })).total, 532);
  assert.equal((await ofxList({ nature: "debit" })).total, 456);
  assert.equal((await ofxList({ scope: "code:72" })).total, 108);
  assert.equal((await ofxList({ accountId: bankAccounts.matches[0], from: "2026-12-03" })).total, 0);
  const sorted = await ofxList({ accountId: bankAccounts.matches[0], sort: "amount", direction: "asc", page: 0 });
  assert.equal(sorted.rows.length, 30);
  assert.ok(sorted.rows.every(({ cents, postedOn }) => cents === -123 && postedOn === "2026-12-02"));
  const next = await ofxList({ accountId: bankAccounts.matches[0], sort: "amount", direction: "asc", page: 1 });
  assert.ok(next.rows.every(({ id }) => !sorted.rows.some((row) => row.id === id)));

  const overlap = bankFile(accountsOfx[0], [rowOfx("00000"), rowOfx("00110", 200, { reference: "ref-ofx" })]);
  assert.deepEqual(await ofxImport([overlap]), { new: 1, duplicates: 1, review: 0 });
  const bankConflict = bankFile(accountsOfx[0], [
    rowOfx("00000", 12002), rowOfx("instavel", 200, { reference: "ref-ofx" }),
  ]);
  assert.deepEqual(await ofxImport([bankConflict]), { new: 2, duplicates: 0, review: 2 });
  assert.deepEqual(await ofxImport([bankConflict]), { new: 0, duplicates: 2, review: 0 });
  const review = await ofxList({ situation: "review" });
  assert.equal(review.total, 4);
  assert.deepEqual(review.rows.map(({ review: reason }) => reason).sort(), ["conflict", "conflict", "unstable", "unstable"]);
  assert.equal((await ofxList({ scope: "code:72", situation: "review" })).total, 0);
  const originalSource = await sql("SELECT count(DISTINCT import_id) FROM public.grl019_ofx_lancamentos WHERE fitid = '00000'");
  assert.equal(originalSource, "10");
  const mark = review.rows[0];
  await auth(`SELECT public.grl019_ofx_classify(${literal(mark.id)}, true);`);
  assert.equal((await ofxList({ situation: "nonGrain" })).total, 1);
  await auth(`SELECT public.grl019_ofx_classify(${literal(mark.id)}, false);`);
  assert.equal((await ofxList({ situation: "nonGrain" })).total, 0);
  assert.equal(await sql("SELECT count(*) FROM public.grl019_conciliacoes WHERE id='residuo-regularizado'"), "1");

  await assert.rejects(ofxImport([bankFile(accountsOfx[0], [rowOfx("new")], "code:72")]), /grl019_ofx_association/);
  const bad = bankFile("000-INVALIDA", [rowOfx("", 12001)], "code:71");
  await assert.rejects(ofxImport([bankFile("000-REVERTER", [rowOfx("ok")], "code:71"), bad]), /grl019_ofx_invalid/);
  assert.deepEqual((await ofxContext(["000-REVERTER", "000-INVALIDA"])).matches, [null, null]);
  await assert.rejects(ofxImport([bankFile(accountsOfx[0], [rowOfx("bad-sign", -1, { type: "CREDIT" })])]), /grl019_ofx_invalid/);
  await assert.rejects(ofxImport([{ ...overlap, currency: "USD" }]), /grl019_ofx_invalid/);
  assert.equal((await ofxList({ query: "OPERACAO SINTETICA", accountId: bankAccounts.matches[0] })).total, 113);
  const bankConcurrent = await Promise.all(Array.from({ length: 2 }, () => ofxImport([
    bankFile(accountsOfx[0], [rowOfx("concorrente")]),
  ])));
  assert.deepEqual(bankConcurrent.map((result) => result.new).sort(), [0, 1]);
  await assert.rejects(role("anon", "SELECT public.grl019_ofx_list('{}');"), /permission denied/);
  await assert.rejects(role("authenticated", "SELECT public.grl019_ofx_list('{}');", claims(oldSession)), /grl019_forbidden/);
  await assert.rejects(auth("SELECT account FROM public.grl019_ofx_contas"), /permission denied/);

  const fallbackBankImportId = randomUUID();
  const legacyOwner = "Cooperativa Sintética Legada";
  const namesake = "Cooperativa Sintética Homônima";
  const nameScopeBank = "name:COOPERATIVA SINTÉTICA LEGADA";
  const ambiguousScopeBank = "name:COOPERATIVA SINTÉTICA HOMÔNIMA";
  await importReport(fallbackBankImportId, resolvedVolId, await revision(), [
    contract("BANCO-LEGADO", { company: legacyOwner, code: "" }),
    contract("BANCO-HOMONIMO", { company: namesake, code: "" }),
  ], true);
  const oldBankAccounts = ["000-SINT-FALLBACK", "000-SINT-HOMONIMA"];
  for (const [index, scope] of [nameScopeBank, ambiguousScopeBank].entries()) {
    await ofxImport([bankFile(oldBankAccounts[index], [rowOfx("historico")], scope)]);
  }
  const beforeAssociated = await ofxContext(oldBankAccounts);
  const previousBankData = await ofxList({ scope: nameScopeBank });
  await sql(await readFile(new URL("../drizzle/migrations/0008_grl019_vinculos_ofx_seguros.sql", import.meta.url), "utf8"), true);
  const association = async (account) => {
    const context = await ofxContext([account]);
    return context.accounts.find(({ id }) => id === context.matches[0]);
  };
  assert.equal((await association(oldBankAccounts[0])).associationReview, null);
  assert.ok((await ofxContext(oldBankAccounts)).companies.every(({ scope }) => scope.startsWith("code:")));
  await assert.rejects(ofxImport([bankFile("000-SINT-SEM-CODIGO", [rowOfx("recusar")], nameScopeBank)]), /grl019_ofx_company_code/);
  assert.deepEqual(await ofxImport(repeat), { new: 0, duplicates: 988, review: 0 });
  assert.deepEqual(await ofxImport([bankFile(oldBankAccounts[0], [rowOfx("historico")])]), { new: 0, duplicates: 1, review: 0 });

  const queuedWrites = (count) => `DO $$ BEGIN
    FOR counter IN 1..160 LOOP
      IF (SELECT count(*) FROM pg_locks WHERE locktype = 'advisory' AND classid = 19019 AND objid = 1 AND NOT granted) = ${count}
        THEN RETURN; END IF;
      PERFORM pg_sleep(0.025);
    END LOOP;
    RAISE EXCEPTION 'escritas OFX não aguardaram a operação concorrente';
  END $$;`;
  async function waitForGrantedLock() {
    for (let attempt = 0; attempt < 30; attempt++) {
      if (await sql("SELECT EXISTS (SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND classid = 19019 AND objid = 1 AND granted);") === "t") return;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    assert.fail("a operação concorrente não adquiriu o lock");
  }
  const promotedId = randomUUID();
  const promotionCommand = importReportSql(promotedId, fallbackBankImportId, await revision(), [
    contract("BANCO-LEGADO", { company: legacyOwner, code: "81" }),
    contract("BANCO-HOMONIMO-1", { company: namesake, code: "82" }),
    contract("BANCO-HOMONIMO-2", { company: namesake, code: "83" }),
  ], true);
  const promotion = auth(`BEGIN; ${promotionCommand} ${queuedWrites(1)} COMMIT;`);
  await waitForGrantedLock();
  const [promoted, staleImport] = await Promise.allSettled([
    promotion, ofxImport([bankFile(oldBankAccounts[0], [rowOfx("durante-promocao")])]),
  ]);
  assert.equal(promoted.status, "fulfilled", promoted.reason?.message);
  assert.equal(Object.keys(JSON.parse(promoted.value).keys).length, 3);
  assert.equal(staleImport.status, "rejected");
  assert.match(staleImport.reason.message, /grl019_ofx_association_review/);
  assert.equal((await association(oldBankAccounts[0])).associationReview, "changed");
  assert.equal((await association(oldBankAccounts[1])).associationReview, "ambiguous");
  const namesakeChoices = (await ofxContext(oldBankAccounts)).companies.filter(({ company }) => company === namesake);
  assert.deepEqual(namesakeChoices.map(({ scope }) => scope).sort(), ["code:82", "code:83"]);
  const renamedId = randomUUID();
  await importReport(renamedId, promotedId, await revision(), [
    contract("BANCO-LEGADO", { company: "Cooperativa Sintética Nome Atual", code: "81" }),
  ], true);
  assert.equal((await association(oldBankAccounts[0])).associationReview, "changed");
  assert.deepEqual((await ofxContext(oldBankAccounts)).matches, beforeAssociated.matches);
  assert.equal((await association(oldBankAccounts[0])).scope, nameScopeBank);
  assert.deepEqual(await ofxList({ scope: nameScopeBank }), previousBankData);
  assert.equal((await ofxList({ scope: "code:81" })).total, 0);
  await assert.rejects(ofxImport([bankFile(oldBankAccounts[0], [rowOfx("recusar")], "code:81")]), /grl019_ofx_association_review/);
  await assert.rejects(ofxImport([bankFile(oldBankAccounts[1], [rowOfx("recusar")])]), /grl019_ofx_association_review/);
  const validAgain = await Promise.all(Array.from({ length: 2 }, () =>
    ofxImport([bankFile(accountsOfx[0], [rowOfx("concorrente-v8")])])));
  assert.deepEqual(validAgain.map((result) => result.new).sort(), [0, 1]);

  const globalAttempts = await Promise.all(Array.from({ length: 36 }, (_, index) =>
    service(`SELECT public.grl019_begin_team_login('${generation}', 'unique-${index}');`)));
  assert.equal(globalAttempts.filter(Boolean).length, 33);
  // A rotação fica não confirmada até as duas escritas estarem na fila do mesmo lock.
  const rotation = service(`BEGIN; SELECT public.grl019_rotate_team_sessions('${nextGeneration}');
    ${queuedWrites(2)} COMMIT;`);
  await waitForGrantedLock();
  const [rotateResult, deniedImport, deniedClassify] = await Promise.allSettled([
    rotation, ofxImport([bankFile(accountsOfx[0], [rowOfx("sessao-revogada")])]),
    auth(`SELECT public.grl019_ofx_classify(${literal(mark.id)}, true);`),
  ]);
  assert.equal(rotateResult.status, "fulfilled", rotateResult.reason?.message);
  for (const denial of [deniedImport, deniedClassify]) {
    assert.equal(denial.status, "rejected");
    assert.match(denial.reason.message, /grl019_forbidden/);
  }
  assert.equal(await sql("SELECT count(*) FROM public.grl019_ofx_lancamentos WHERE fitid = 'sessao-revogada'"), "0");
  assert.equal(await sql(`SELECT non_grain FROM public.grl019_ofx_lancamentos WHERE id = ${literal(mark.id)};`), "f");
  assert.equal(await auth("SELECT public.grl019_session_ok();"), "f");
  assert.equal(await role("authenticated", "SELECT public.grl019_session_ok();", claims(session, { app_metadata: { pwv: nextGeneration } })), "f");
  await assert.rejects(auth("SELECT public.grl019_data_revision();"), /grl019_forbidden/);
  assert.equal(await auth("SELECT count(*) FROM public.grl019_imports;"), "0");
  assert.equal(await auth("SELECT count(*) FROM public.grl019_pendencias;"), "0");
  await assert.rejects(auth("SELECT public.grl019_catalog_page('');"), /grl019_forbidden/);
  await assert.rejects(service(`SELECT public.grl019_finish_team_login('${generation}', ${attempt}, '${user}', gen_random_uuid());`),
    /grl019_login_disabled/);
  console.log("Postgres 17 isolado: migrations legadas e incremental, RLS, revogação, rate limit concorrente, cadastro consolidado, datas e volume financeiro em BRL e USD, estornos, concorrência e importação OFX de 988 lançamentos aprovados.");
} finally {
  await docker(["stop", container]).catch(() => undefined);
}
