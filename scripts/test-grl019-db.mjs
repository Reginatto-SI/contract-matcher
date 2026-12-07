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

  await sql(await readFile(new URL("../drizzle/migrations/0009_grl019_conciliacao_integrada.sql", import.meta.url), "utf8"), true);
  const integratedId = randomUUID();
  const bankContract = (id, options) => {
    const row = volumeRow(id, options);
    row.original.EMPRESA = "Cooperativa Volumétrica";
    row.original["COD.EMPRESA"] = "71";
    return row;
  };
  const integrated = await importReport(integratedId, renamedId, await revision(), [
    bankContract("INT-BRL"), bankContract("INT-USD", { weight: 60, price: 10, aj: 10, currency: "US$" }),
    contract("INT-BRL", { company: "Cooperativa B", code: "72" }),
    contract("INT-TRADING", { company: "Cooperativa Volumétrica", code: "71", trading: "Trading B" }),
  ]);
  const [bankBrl, bankUsd, otherCompany, otherTrading] = integrated.keys;
  const statementDay = "2026-12-02";
  const integratedFile = bankFile(accountsOfx[0], [
    rowOfx("int-multi", 12000), rowOfx("int-usd", 1600), rowOfx("int-manual", 5000),
    rowOfx("int-race", 100), rowOfx("int-debit", -100), rowOfx("int-non-grain", 50),
  ]);
  assert.deepEqual(await ofxImport([integratedFile]), { new: 6, duplicates: 0, review: 0 });
  const bankRow = async (fitid, cents) => (await ofxList({ query: fitid })).rows.find((row) =>
    row.fitid === fitid && (cents === undefined || row.cents === cents));
  const multi = await bankRow("int-multi");
  const usdOnly = await bankRow("int-usd");
  const manualBank = await bankRow("int-manual");
  const raceBank = await bankRow("int-race");
  const debit = await bankRow("int-debit");
  const nonGrain = await bankRow("int-non-grain");
  const blockedLegacy = (await ofxList({ scope: nameScopeBank })).rows[0];
  assert.equal(blockedLegacy.status, "review");
  assert.equal(multi.status, "pending");
  assert.equal(multi.availableCents, 12000);
  const confirmBank = async (id, credit, amount, lines, rev, date = statementDay, distinct) => auth(
    `SELECT public.grl019_confirmar(${literal(id)}, ${amount}, ${literal(lines)}::jsonb,
      ${literal(integratedId)}, ${literal(rev ?? await revision())}, ${literal(date)}, ${literal(credit.id)}${distinct === undefined ? "" : ", " + distinct});`).then(JSON.parse);
  const linkManual = async (id, credit, rev) => auth(`SELECT public.grl019_ofx_link_manual(
    ${literal(credit.id)}, ${literal(id)}, ${literal(rev ?? await revision())});`).then(JSON.parse);
  await assert.rejects(confirmBank("int-block-debit", debit, 10, [allocation(bankBrl, 10)]), /grl019_ofx_unavailable/);
  await assert.rejects(confirmBank("int-block-legacy", blockedLegacy, 10, [allocation(bankBrl, 10)]), /grl019_ofx_unavailable/);
  await auth(`SELECT public.grl019_ofx_classify(${literal(nonGrain.id)}, true);`);
  assert.equal((await bankRow("int-non-grain")).status, "nonGrain");
  await assert.rejects(confirmBank("int-block-non-grain", nonGrain, 10, [allocation(bankBrl, 10)]), /grl019_ofx_unavailable/);
  await assert.rejects(confirmBank("int-invalid-total", multi, 21, [allocation(bankBrl, 20)]), /grl019_total_mismatch/);
  await assert.rejects(confirmBank("int-other-company", multi, 20, [allocation(otherCompany, 20)]), /grl019_ofx_scope/);
  await assert.rejects(confirmBank("int-other-trading", multi, 20, [
    allocation(bankBrl, 10), allocation(otherTrading, 10),
  ]), /grl019_trading_mismatch/);
  await assert.rejects(confirmBank("int-other-date", multi, 20, [allocation(bankBrl, 20)], null, day), /grl019_ofx_date/);
  await assert.rejects(confirmBank("int-overflow", multi, 12001, [allocation(bankBrl, 12001)]), /grl019_ofx_balance/);
  assert.equal((await bankRow("int-multi")).usedCents, 0);

  const initialRevision = await revision();
  const split = [allocation(bankBrl, 3000), allocation(bankUsd, 3000, 6_000_000, 5_000_000)];
  const splitPayment = await confirmBank("int-split", multi, 6000, split, initialRevision);
  assert.deepEqual(await confirmBank("int-split", multi, 6000, split, initialRevision), splitPayment);
  await assert.rejects(confirmBank("int-split", manualBank, 6000, split, initialRevision), /grl019_id_conflict/);
  await assert.rejects(confirm("int-split", 6000, split, integratedId, initialRevision, statementDay), /grl019_id_conflict/);
  assert.equal(splitPayment.bankLink.origin, "ofx");
  assert.equal(splitPayment.bankLink.bank.account, multi.account);
  assert.ok(!JSON.stringify(splitPayment).includes(accountsOfx[0]));
  assert.deepEqual(splitPayment.allocations.map(({ volume }) => kilograms(volume.kg)), [18, 36]);
  assert.deepEqual((await ofxList({ situation: "partial", query: "int-multi" })).rows.map(({ usedCents, availableCents }) =>
    [usedCents, availableCents]), [[6000, 6000]]);

  const usdSettled = await confirmBank("int-usd-final", usdOnly, 1600, [allocation(bankUsd, 1600, 4_000_000, 4_000_000)]);
  assert.equal(usdSettled.allocations[0].financialBalanceUnits, 0);
  assert.equal(kilograms(usdSettled.allocations[0].volume.kg), 24);
  await assert.rejects(confirmBank("int-over-remainder", multi, 6001, [allocation(bankBrl, 6001)]), /grl019_ofx_balance/);
  const finalBrl = await confirmBank("int-brl-rest", multi, 6000, [allocation(bankBrl, 6000)]);
  assert.equal(finalBrl.allocations[0].financialBalanceUnits, 91000);
  assert.equal((await bankRow("int-multi")).status, "reconciled");
  await assert.rejects(auth(`SELECT public.grl019_ofx_classify(${literal(multi.id)}, true);`), /grl019_ofx_unavailable/);
  await reverse("int-split");
  assert.equal((await bankRow("int-multi")).availableCents, 6000);
  const restoredBank = await confirmBank("int-restored", multi, 6000, [
    allocation(bankBrl, 3000), allocation(bankUsd, 3000, 6_000_000, 5_000_000),
  ]);
  assert.equal(restoredBank.allocations[1].financialBalanceUnits, 0);
  assert.equal(kilograms(restoredBank.allocations[1].volume.kg), 36);
  assert.equal(await auth("SELECT count(*) FROM public.grl019_ofx_vinculos WHERE reconciliation_id = 'int-split';"), "1");

  assert.deepEqual(await ofxImport([integratedFile]), { new: 0, duplicates: 6, review: 0 });
  assert.equal((await bankRow("int-multi")).usedCents, 12000);
  await ofxImport([bankFile(accountsOfx[0], [rowOfx("int-multi", 12001)])]);
  const conflictAfter = await bankRow("int-multi", 12000);
  assert.equal(conflictAfter.status, "review");
  assert.equal((await bankRow("int-multi", 12001)).status, "review");
  assert.equal(conflictAfter.usedCents, 12000);
  await reverse("int-restored");
  assert.equal((await bankRow("int-multi", 12000)).availableCents, 6000);
  await assert.rejects(confirmBank("int-block-conflict", conflictAfter, 10, [allocation(bankBrl, 10)]), /grl019_ofx_unavailable/);
  const replay = await confirmBank("int-split", multi, 6000, split, initialRevision);
  assert.ok(replay.reversedAt);
  assert.deepEqual(replay.allocations, splitPayment.allocations);

  await confirm("int-manual-date", 100, [allocation(bankBrl, 100)], integratedId, await revision(), day);
  await assert.rejects(linkManual("int-manual-date", manualBank), /grl019_ofx_date/);
  await confirm("int-manual-company", 100, [allocation(otherCompany, 100)], integratedId, await revision(), statementDay);
  await assert.rejects(linkManual("int-manual-company", manualBank), /grl019_ofx_scope/);
  await assert.rejects(linkManual("int-split", multi), /grl019_ofx_manual/);
  await assert.rejects(linkManual("int-usd-final", usdOnly), /grl019_ofx_manual/);
  await assert.rejects(linkManual("legacy-payment", manualBank), /grl019_ofx_scope/);
  await confirm("int-manual-payment", 3000, [allocation(bankBrl, 3000)], integratedId, await revision(), statementDay);
  const beforeLink = await sql("SELECT to_jsonb(r) FROM public.grl019_conciliacoes r WHERE id = 'int-manual-payment';");
  const beforeLinkRevision = await revision();
  await assert.rejects(linkManual("int-manual-payment", manualBank, initialRevision), /grl019_history_changed/);
  const manualLink = await linkManual("int-manual-payment", manualBank, beforeLinkRevision);
  assert.deepEqual(await linkManual("int-manual-payment", manualBank, beforeLinkRevision), manualLink);
  assert.equal(Number(manualLink.revision), Number(beforeLinkRevision) + 1);
  assert.equal(await sql("SELECT to_jsonb(r) FROM public.grl019_conciliacoes r WHERE id = 'int-manual-payment';"), beforeLink);
  assert.equal((await bankRow("int-manual")).availableCents, 2000);
  await reverse("int-manual-payment");
  assert.equal((await bankRow("int-manual")).availableCents, 5000);
  await assert.rejects(linkManual("int-manual-payment", manualBank), /grl019_ofx_manual/);

  await ofxImport([bankFile("000-SINT-MANUAL-LEGADO", [rowOfx("int-manual-legacy", 4000)], "code:4")]);
  await linkManual("legacy-payment", await bankRow("int-manual-legacy"));
  assert.equal((await bankRow("int-manual-legacy")).status, "reconciled");
  assert.equal(await sql("SELECT allocations->0 ? 'receivedOn' FROM public.grl019_conciliacoes WHERE id = 'legacy-payment';"), "f");

  await auth(`SELECT public.grl019_ofx_classify(${literal(nonGrain.id)}, false);`);
  const staleCreditRevision = await revision();
  const classification = auth(`BEGIN; SELECT public.grl019_ofx_classify(${literal(nonGrain.id)}, true);
    ${queuedWrites(1)} COMMIT;`);
  await waitForGrantedLock();
  const staleConfirmation = auth(`BEGIN ISOLATION LEVEL REPEATABLE READ;
    SELECT public.grl019_confirmar('int-stale-snapshot', 10, ${literal([allocation(bankBrl, 10)])}::jsonb,
      ${literal(integratedId)}, ${literal(staleCreditRevision)}, ${literal(statementDay)}, ${literal(nonGrain.id)});
    COMMIT;`);
  const [classified, staleCredit] = await Promise.allSettled([classification, staleConfirmation]);
  assert.equal(classified.status, "fulfilled", classified.reason?.message);
  assert.equal(staleCredit.status, "rejected");
  assert.match(staleCredit.reason.message, /could not serialize access due to concurrent update/);
  assert.equal(await sql("SELECT count(*) FROM public.grl019_conciliacoes WHERE id = 'int-stale-snapshot';"), "0");

  const bankRaceRev = await revision();
  const racing = await Promise.allSettled(["int-race-a", "int-race-b"].map((id) =>
    confirmBank(id, raceBank, 100, [allocation(bankBrl, 100)], bankRaceRev)));
  assert.equal(racing.filter(({ status }) => status === "fulfilled").length, 1);
  assert.match(racing.find(({ status }) => status === "rejected").reason.message, /grl019_history_changed/);
  await assert.rejects(confirmBank("int-race-c", raceBank, 1, [allocation(bankBrl, 1)]), /grl019_ofx_balance/);
  assert.equal((await bankRow("int-race")).usedCents, 100);

  await assert.rejects(role("anon", "SELECT * FROM public.grl019_ofx_vinculos;"), /permission denied/);
  assert.equal(await role("authenticated", "SELECT count(*) FROM public.grl019_ofx_vinculos;", claims(oldSession)), "0");
  await assert.rejects(auth("DELETE FROM public.grl019_ofx_vinculos;"), /permission denied/);
  await assert.rejects(auth("SELECT grl019_private.grl019_confirmar(NULL,NULL,NULL,NULL,NULL,NULL);"), /permission denied/);
  await assert.rejects(auth("SELECT public.grl019_confirmar(NULL,NULL,NULL,NULL,NULL);"), /permission denied/);

  // O pagamento legado antecede a migration e conserva o snapshot sem data.
  await sql(`INSERT INTO public.grl019_conciliacoes (id, received_cents, allocations)
    SELECT 'ref-legacy-manual', received_cents, allocations FROM public.grl019_conciliacoes WHERE id = 'legacy-payment';`);
  await sql(await readFile(new URL("../drizzle/migrations/0010_grl019_revisao_bancaria.sql", import.meta.url), "utf8"), true);
  assert.equal(await sql("SELECT to_regprocedure('public.grl019_confirmar(text,bigint,jsonb,uuid,text,text,uuid)') IS NULL;"), "t");
  await assert.rejects(auth("SELECT public.grl019_confirmar(NULL,NULL,NULL,NULL,NULL);"), /permission denied/);

  const previousManual = await confirm("ref-active-manual", 3000, [allocation(bankBrl, 3000)], integratedId, await revision(), statementDay);
  const manualSnapshots = await sql("SELECT allocations FROM public.grl019_conciliacoes WHERE id = 'ref-active-manual';");
  const matchingStatement = bankFile(accountsOfx[0], [rowOfx("ref-link-credit", 6000), rowOfx("ref-equal-credit", 3000)]);
  assert.deepEqual(await ofxImport([matchingStatement]), { new: 2, duplicates: 0, review: 0 });
  await ofxImport([bankFile("000-SINT-MANUAL-LEGADO", [rowOfx("ref-legacy-credit", 4000)])]);
  const pendingLink = await bankRow("ref-link-credit");
  const equalCredit = await bankRow("ref-equal-credit");
  const legacyCredit = await bankRow("ref-legacy-credit");

  const reviewRevision = await revision();
  await assert.rejects(confirmBank("ref-unreviewed", equalCredit, 3000, [allocation(bankBrl, 3000)],
    reviewRevision), /grl019_ofx_manual_review/);
  await assert.rejects(confirmBank("ref-partial-unreviewed", pendingLink, 100, [allocation(bankBrl, 100)],
    reviewRevision, statementDay, false), /grl019_ofx_manual_review/);
  await assert.rejects(confirmBank("ref-legacy-unreviewed", legacyCredit, 100, [allocation(legacyKey, 100)],
    reviewRevision), /grl019_ofx_manual_review/);
  assert.equal(await revision(), reviewRevision);
  assert.equal(await sql("SELECT count(*) FROM public.grl019_conciliacoes WHERE id IN ('ref-unreviewed','ref-partial-unreviewed','ref-legacy-unreviewed');"), "0");

  const distinct = await confirmBank("ref-distinct", equalCredit, 3000, [allocation(bankBrl, 3000)],
    reviewRevision, statementDay, true);
  assert.deepEqual(await confirmBank("ref-distinct", equalCredit, 3000, [allocation(bankBrl, 3000)],
    reviewRevision, statementDay, true), distinct);
  assert.equal(distinct.allocations[0].financialBalanceUnits, previousManual.allocations[0].financialBalanceUnits - 3000);
  assert.equal((await bankRow("ref-equal-credit")).status, "reconciled");
  await assert.rejects(confirmBank("ref-old-review", pendingLink, 3000, [allocation(bankBrl, 3000)],
    reviewRevision, statementDay, true), /grl019_history_changed/);

  const linkRevision = await revision();
  const linking = auth(`BEGIN; SELECT public.grl019_ofx_link_manual(${literal(pendingLink.id)}, 'ref-active-manual',
    ${literal(linkRevision)}); ${queuedWrites(1)} COMMIT;`);
  await waitForGrantedLock();
  const [linked, deniedNewPayment] = await Promise.allSettled([linking, confirmBank("ref-racing-new", pendingLink, 3000,
    [allocation(bankBrl, 3000)], linkRevision, statementDay, true)]);
  assert.equal(linked.status, "fulfilled", linked.reason?.message);
  assert.equal(deniedNewPayment.status, "rejected");
  assert.match(deniedNewPayment.reason.message, /grl019_history_changed/);
  assert.equal(await sql("SELECT count(*) FROM public.grl019_conciliacoes WHERE id = 'ref-racing-new';"), "0");
  assert.equal(await sql("SELECT allocations FROM public.grl019_conciliacoes WHERE id = 'ref-active-manual';"), manualSnapshots);
  await linkManual("ref-legacy-manual", legacyCredit);
  assert.equal(await sql("SELECT allocations->0 ? 'receivedOn' FROM public.grl019_conciliacoes WHERE id = 'ref-legacy-manual';"), "f");

  const exportRevision = await revision();
  const exportSql = (rev) => `SELECT public.grl019_ofx_export_state(${literal(rev)},
    ARRAY[${literal(pendingLink.id)}::uuid, ${literal(equalCredit.id)}::uuid]);`;
  const beforeConflict = JSON.parse(await auth(exportSql(exportRevision)));
  assert.equal(beforeConflict.sessionId, session);
  assert.equal(beforeConflict.revision, exportRevision);
  assert.deepEqual(beforeConflict.entries[pendingLink.id], {
    status: "partial", reason: null, availableCents: 3000, blockedCents: null,
  });
  assert.deepEqual(beforeConflict.entries[equalCredit.id], {
    status: "reconciled", reason: null, availableCents: 0, blockedCents: null,
  });
  const bankHistoryBefore = await auth("SELECT grl019_ofx_vinculos FROM public.grl019_ofx_vinculos WHERE reconciliation_id = 'ref-active-manual';");
  await ofxImport([bankFile(accountsOfx[0], [rowOfx("ref-link-credit", 7000)])]);
  assert.equal(await revision(), exportRevision);
  const afterConflict = JSON.parse(await auth(exportSql(exportRevision)));
  assert.deepEqual(afterConflict.entries[pendingLink.id], {
    status: "review", reason: "FITID em conflito", availableCents: null, blockedCents: 3000,
  });
  assert.deepEqual(afterConflict.entries[equalCredit.id], beforeConflict.entries[equalCredit.id]);
  assert.equal(await auth("SELECT grl019_ofx_vinculos FROM public.grl019_ofx_vinculos WHERE reconciliation_id = 'ref-active-manual';"), bankHistoryBefore);
  assert.equal(await sql("SELECT allocations FROM public.grl019_conciliacoes WHERE id = 'ref-active-manual';"), manualSnapshots);
  await assert.rejects(auth(exportSql(reviewRevision)), /grl019_history_changed/);
  await assert.rejects(role("authenticated", exportSql(exportRevision), claims(oldSession)), /grl019_forbidden/);
  await assert.rejects(role("anon", exportSql(exportRevision)), /permission denied/);

  const cnpj = (base) => {
    const digit = (text, weights) => {
      const remainder = weights.reduce((sum, weight, index) => sum + Number(text[index]) * weight, 0) % 11;
      return remainder < 2 ? "0" : String(11 - remainder);
    };
    const first = base + digit(base, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
    return first + digit(first, [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  };
  const mainDocument = cnpj("000004560001");
  const branchDocument = cnpj("000004560002");
  const unrelatedBranchDocument = cnpj("000004560003");
  const outsideDocument = cnpj("000004570001");
  const invalidDocument = mainDocument.slice(0, -1) + (Number(mainDocument.at(-1)) + 1) % 10;
  const formatted = mainDocument.replace(/^(..)(...)(...)(....)(..)$/, "$1.$2.$3/$4-$5");
  const tedMemo = (doc) => `TED 00001234567891 - ${doc} Trading Sintética`;
  const exactTedMemo = (separator, doc) => `TED${separator}00001234567891 ${doc} Trading Sintética`;
  const pixMemo = (doc) => `RECEBIMENTO PIX-PIX_CRED ${doc} Nome no Extrato`;
  await ofxImport([
    bankFile(accountsOfx[0], [
      rowOfx("fiscal-ted", 200, { memo: tedMemo(formatted) }),
      rowOfx("fiscal-pix", 201, { memo: pixMemo(mainDocument) }),
      rowOfx("fiscal-filial", 202, { memo: pixMemo(branchDocument) }),
      rowOfx("fiscal-invalid", 203, { memo: tedMemo(invalidDocument) }),
      rowOfx("fiscal-reference", 204, { memo: `TED ${mainDocument} Nome no Extrato`, reference: mainDocument }),
      rowOfx("fiscal-cpf", 205, { memo: pixMemo("000.000.001-91") }),
      rowOfx("fiscal-ambiguous", 206, { memo: pixMemo(`${mainDocument} Trading ${branchDocument}`) }),
      rowOfx("fiscal-generic", 207, { memo: `CRÉDITO ${mainDocument} Nome no Extrato` }),
      rowOfx("fiscal-ted-hifen", 210, { memo: exactTedMemo("-", mainDocument) }),
      rowOfx("fiscal-ted-espaco", 211, { memo: exactTedMemo(" ", mainDocument) }),
      rowOfx("fiscal-ted-hifen-invalido", 212, { memo: exactTedMemo("-", invalidDocument) }),
      rowOfx("fiscal-ted-hifen-ambiguo", 213, { memo: exactTedMemo("-", `${mainDocument} Trading ${branchDocument}`) }),
      rowOfx("fiscal-ted-hifen-so-referencia", 214, { memo: `TED-${mainDocument} Nome no Extrato`, reference: mainDocument }),
      rowOfx("fiscal-ted-mesma-raiz", 215, { memo: exactTedMemo("-", unrelatedBranchDocument) }),
      rowOfx("fiscal-pix-mesma-raiz", 216, { memo: `RECEBIMENTO PIX-PIX_CRED ${unrelatedBranchDocument} Trading Sintética` }),
    ]),
    bankFile(accountsOfx[8], [
      rowOfx("fiscal-outer-mismatch", 208, { memo: tedMemo(mainDocument) }),
      rowOfx("fiscal-outer", 209, { memo: tedMemo(outsideDocument) }),
    ]),
  ]);
  await sql(await readFile(new URL("../drizzle/migrations/0011_grl019_identificacao_pagador.sql", import.meta.url), "utf8"), true);
  assert.equal(await auth("SELECT public.grl019_data_revision()->>'catalogVersion';"), "8");
  const fiscalTed = await bankRow("fiscal-ted");
  const payerSql = (entry, rev) => `SELECT public.grl019_ofx_payer(${literal(entry)}, ${literal(rev)});`;
  const payer = async (entry) => JSON.parse(await auth(payerSql(entry, await revision())));
  assert.deepEqual(await payer(fiscalTed.id), { status: "unidentified" });
  const fiscalRow = (mx, farmer, exp, clifor, name, scope = "71") => {
    const row = contract(mx, { code: scope, company: `Cooperativa Sintética ${scope}`, owner: farmer,
      linked: exp, trading: `${clifor} - ${name}` });
    row.original["NOME/RAZÃO SOCIAL"] = `Agricultor ${farmer}`;
    row.original["CPF/CNPJ"] = "000.000.001-91";
    return row;
  };
  const shipment = (r, clifor, name, doc) => ({
    "CONTRATO": r.original["CONTRATO VINCULADO"], "COD.EMPRESA": r.original["COD.EMPRESA"], "EMPRESA": r.original.EMPRESA,
    "COD.CLIFOR": clifor, "NOME/RAZÃO SOCIAL": name, "CPF/CNPJ": doc, "TP FATURAMENTO": "EXPEDIÇÃO",
    "CONTRATO VINCULADO": r.original.CONTRATO, "CLIFOR CONTR. VINCULADO": `${r.original["COD.CLIFOR"]} - ${r.original["NOME/RAZÃO SOCIAL"]}`,
  });
  const firstFarmer = fiscalRow("FISCAL-A", "001", "000900", "035", "Trading Sintética");
  const secondFarmer = fiscalRow("FISCAL-B", "002", "000901", "035", "Trading Sintética");
  const branchFarmer = fiscalRow("FISCAL-C", "003", "000902", "036", "Trading Sintética");
  const outsideFarmer = fiscalRow("FISCAL-A", "004", "000900", "035", "Trading Sintética", "72");
  const noShipment = fiscalRow("FISCAL-SEM", "005", "000903", "035", "Trading Sintética");
  const mainShipment = shipment(firstFarmer, "035", "Trading Sintética", formatted);
  const otherShipment = shipment(secondFarmer, "035", "Trading Sintética", mainDocument);
  const branchShipment = shipment(branchFarmer, "036", "Trading Sintética", branchDocument);
  const outsideShipment = shipment(outsideFarmer, "035", "Trading Sintética", outsideDocument);
  const fiscalImportSql = (id, previousId, rev, rows, exp) => `SELECT public.grl019_registrar_importacao(
    ${literal(id)}, 'fiscal-sintetico.xlsx', ${rows.length + exp.length}, ${rows.length}, ${exp.length},
    ${literal(JSON.stringify({ ...report(rows, true), commercialShipments: exp }))}, ${literal(previousId)}, ${literal(rev)});`;
  const fiscalImportId = randomUUID();
  const fiscalRevision = await revision();
  const syntheticRows = [firstFarmer, secondFarmer, branchFarmer, outsideFarmer, noShipment];
  const sourceRows = [mainShipment, otherShipment, branchShipment, outsideShipment];
  const command = fiscalImportSql(fiscalImportId, integratedId, fiscalRevision, syntheticRows, sourceRows);
  const fiscalSaved = JSON.parse(await auth(command));
  assert.deepEqual(JSON.parse(await auth(command)), fiscalSaved);
  await assert.rejects(auth(fiscalImportSql(fiscalImportId, integratedId, fiscalRevision, syntheticRows, [])), /grl019_stale_import/);
  assert.equal(Object.keys(fiscalSaved.keys).length, 5);
  assert.equal(await sql("SELECT count(*) FROM public.grl019_vinculos_comerciais;"), "4");
  assert.equal(await sql("SELECT count(*) FROM public.grl019_contratos WHERE starts_with(contract, '00090');"), "0");
  assert.equal(await sql("SELECT report::jsonb ? 'commercialShipments' FROM public.grl019_imports WHERE report IS NOT NULL;"), "f");
  await assert.rejects(auth(payerSql(fiscalTed.id, fiscalRevision)), /grl019_history_changed/);
  const name = "TRADING SINTÉTICA";
  const matchesMain = { status: "identified", clifor: "035", name, contractKeys: [keyOf("71", "FISCAL-A"), keyOf("71", "FISCAL-B")] };
  const hyphenTed = await bankRow("fiscal-ted-hifen");
  const beforeCommercialReview = await revision();
  assert.deepEqual(await payer(hyphenTed.id), { status: "unidentified" });
  await sql(await readFile(new URL("../drizzle/migrations/0012_grl019_revisao_vinculos_comerciais.sql", import.meta.url), "utf8"), true);
  await assert.rejects(auth(payerSql(hyphenTed.id, beforeCommercialReview)), /grl019_history_changed/);
  assert.deepEqual(await payer(hyphenTed.id), matchesMain);
  assert.deepEqual(await payer((await bankRow("fiscal-ted-espaco")).id), matchesMain);
  assert.equal((await bankRow("fiscal-ted-hifen")).memo, exactTedMemo("-", mainDocument));
  assert.deepEqual(await payer(fiscalTed.id), matchesMain);
  assert.deepEqual(await payer((await bankRow("fiscal-pix")).id), matchesMain);
  assert.deepEqual(await payer((await bankRow("fiscal-filial")).id), { status: "identified", clifor: "036", name,
    contractKeys: [keyOf("71", "FISCAL-C")] });
  assert.deepEqual(await payer((await bankRow("fiscal-outer")).id), { status: "identified", clifor: "035", name,
    contractKeys: [keyOf("72", "FISCAL-A")] });
  // A mesma raiz e razão social não provam o vínculo quando a filial do MEMO está fora da extração.
  for (const fitid of ["fiscal-ted-mesma-raiz", "fiscal-pix-mesma-raiz"]) {
    const entry = await bankRow(fitid);
    assert.deepEqual(JSON.parse(await sql(`SELECT grl019_private.sicredi_payer(${literal(entry.memo)});`)),
      { status: "cnpj", cnpj: unrelatedBranchDocument });
    assert.deepEqual(await payer(entry.id), { status: "unidentified" });
  }
  for (const fitid of ["fiscal-outer-mismatch", "fiscal-invalid", "fiscal-reference", "fiscal-cpf", "fiscal-generic",
    "fiscal-ted-hifen-invalido", "fiscal-ted-hifen-so-referencia"]) {
    assert.deepEqual(await payer((await bankRow(fitid)).id), { status: "unidentified" });
  }
  assert.deepEqual(await payer((await bankRow("fiscal-ambiguous")).id), { status: "ambiguous" });
  assert.deepEqual(await payer((await bankRow("fiscal-ted-hifen-ambiguo")).id), { status: "ambiguous" });
  assert.equal((await bankRow("fiscal-ted")).memo, tedMemo(formatted));
  await assert.rejects(auth("SELECT count(*) FROM public.grl019_vinculos_comerciais;"), /permission denied/);
  await assert.rejects(role("authenticated", payerSql(fiscalTed.id, await revision()), claims(oldSession)), /grl019_forbidden/);

  const partialFiscalId = randomUUID();
  await auth(fiscalImportSql(partialFiscalId, fiscalImportId, await revision(), [firstFarmer, secondFarmer, branchFarmer, noShipment], []));
  assert.deepEqual(await payer(fiscalTed.id), matchesMain);
  assert.equal(await sql("SELECT count(*) FROM public.grl019_vinculos_comerciais;"), "4");

  const fiscalBranch = await bankRow("fiscal-filial");
  const fiscalOutside = await bankRow("fiscal-outer");
  const originalScope = await payer(fiscalOutside.id);
  const incompleteShipmentId = randomUUID();
  await auth(fiscalImportSql(incompleteShipmentId, partialFiscalId, await revision(), [firstFarmer, secondFarmer], [
    { ...mainShipment, "CPF/CNPJ": "", "NOME/RAZÃO SOCIAL": "", "CLIFOR CONTR. VINCULADO": "-" },
    branchShipment, outsideShipment,
  ]));
  assert.deepEqual(await payer(hyphenTed.id), matchesMain);
  assert.equal(await sql("SELECT count(*) FROM public.grl019_vinculos_comerciais;"), "4");

  const contradictedShipmentId = randomUUID();
  const partialConflict = fiscalImportSql(contradictedShipmentId, incompleteShipmentId, await revision(), [secondFarmer], [
    { ...mainShipment, "CPF/CNPJ": outsideDocument },
    { ...branchShipment, "CLIFOR CONTR. VINCULADO": "Agricultor Incompatível" },
  ]);
  const conflictSaved = await auth(partialConflict);
  assert.equal(await auth(partialConflict), conflictSaved);
  assert.deepEqual(await payer(hyphenTed.id), { status: "ambiguous" });
  assert.deepEqual(await payer(fiscalBranch.id), { status: "ambiguous" });
  assert.deepEqual(await payer(fiscalOutside.id), originalScope);
  assert.equal(await sql(`SELECT count(*) FROM public.grl019_vinculos_comerciais WHERE verified AND source_import_id = '${fiscalImportId}';`), "4");
  assert.equal(await sql(`SELECT count(*) FROM public.grl019_vinculos_comerciais WHERE NOT verified AND source_import_id = '${contradictedShipmentId}';`), "2");

  const reprisedReceiptId = randomUUID();
  await auth(fiscalImportSql(reprisedReceiptId, contradictedShipmentId, await revision(), [firstFarmer, secondFarmer, branchFarmer], []));
  assert.deepEqual(await payer(hyphenTed.id), { status: "ambiguous" });
  assert.deepEqual(await payer(fiscalBranch.id), { status: "ambiguous" });

  const confirmedBranchId = randomUUID();
  await auth(fiscalImportSql(confirmedBranchId, reprisedReceiptId, await revision(), [firstFarmer, secondFarmer, branchFarmer], [branchShipment]));
  assert.deepEqual(await payer(hyphenTed.id), { status: "ambiguous" });
  assert.deepEqual(await payer(fiscalBranch.id), { status: "identified", clifor: "036", name,
    contractKeys: [keyOf("71", "FISCAL-C")] });
  assert.deepEqual(await payer(fiscalOutside.id), originalScope);

  const ambiguousFiscalId = randomUUID();
  await auth(fiscalImportSql(ambiguousFiscalId, confirmedBranchId, await revision(), [firstFarmer, secondFarmer, branchFarmer],
    [mainShipment, { ...mainShipment, "CPF/CNPJ": outsideDocument }, { ...branchShipment, "CONTRATO VINCULADO": "OUTRO-MX" }]));
  assert.deepEqual(await payer(fiscalTed.id), { status: "ambiguous" });
  assert.deepEqual(await payer(fiscalBranch.id), { status: "ambiguous" });
  const revalidatedFiscalId = randomUUID();
  await auth(fiscalImportSql(revalidatedFiscalId, ambiguousFiscalId, await revision(), [firstFarmer, secondFarmer, branchFarmer],
    [mainShipment, otherShipment, branchShipment]));
  assert.deepEqual(await payer(fiscalTed.id), { status: "ambiguous" });
  assert.deepEqual(await payer(fiscalBranch.id), { status: "identified", clifor: "036", name,
    contractKeys: [keyOf("71", "FISCAL-C")] });
  assert.equal(await sql("SELECT count(*) FROM public.grl019_vinculos_comerciais;"), "5");
  assert.equal(await sql("SELECT allocations FROM public.grl019_conciliacoes WHERE id = 'ref-active-manual';"), manualSnapshots);
  assert.equal(await auth("SELECT grl019_ofx_vinculos FROM public.grl019_ofx_vinculos WHERE reconciliation_id = 'ref-active-manual';"), bankHistoryBefore);

  await sql(await readFile(new URL("../drizzle/migrations/0013_grl019_seguranca_comercial.sql", import.meta.url), "utf8"), true);
  assert.equal(await auth("SELECT public.grl019_data_revision()->>'ofxCommercialGuard';"), "true");
  await assert.rejects(auth("SELECT count(*) FROM public.grl019_ofx_validacoes_comerciais;"), /permission denied/);
  await assert.rejects(auth("SELECT grl019_private.commercial_targets('code:71', '00000000000000');"), /permission denied/);

  const headOffice = cnpj("000645610001");
  const localOffice = cnpj("000645610002");
  const multiPayer = cnpj("000645620001");
  const multiBranchA = cnpj("000645620002");
  const multiBranchB = cnpj("000645620003");
  const differentDocument = cnpj("000645630001");
  const office = fiscalRow("COM-A", "011", "910", "041", "Trading Alfa");
  const unrelated = fiscalRow("COM-B", "012", "911", "042", "Trading Beta");
  const multiA = fiscalRow("COM-C", "013", "912", "043", "Trading Gama");
  const multiB = fiscalRow("COM-D", "014", "913", "044", "Trading Gama");
  const scopeOther = fiscalRow("COM-A", "015", "910", "041", "Trading Alfa", "72");
  const officeProof = shipment(office, "041", "Trading Alfa", localOffice);
  let commercialId = randomUUID();
  await auth(fiscalImportSql(commercialId, revalidatedFiscalId, await revision(), [office, unrelated, multiA, multiB, scopeOther], [
    officeProof, shipment(unrelated, "042", "Trading Beta", differentDocument),
    shipment(multiA, "043", "Trading Gama", multiBranchA), shipment(multiB, "044", "Trading Gama", multiBranchB),
    shipment(scopeOther, "041", "Trading Alfa", localOffice),
  ]));
  await ofxImport([
    bankFile(accountsOfx[0], [
      rowOfx("commercial-exact", 500, { memo: exactTedMemo("-", localOffice) }),
      rowOfx("commercial-head", 510, { memo: exactTedMemo("-", headOffice) }),
      rowOfx("commercial-repeat", 520, { memo: pixMemo(headOffice) }),
      rowOfx("commercial-multi", 530, { memo: exactTedMemo("-", multiPayer) }),
      rowOfx("commercial-multi-next", 540, { memo: pixMemo(multiPayer) }),
      rowOfx("commercial-proof", 550, { memo: "CRÉDITO BANCÁRIO" }),
    ]),
    bankFile(accountsOfx[8], [rowOfx("commercial-second-scope", 560, { memo: exactTedMemo("-", headOffice) })]),
  ]);
  const [exactCredit, headCredit, repeatCredit, multiCredit, nextMultiCredit, proofCredit, secondScopeCredit] =
    await Promise.all(["exact", "head", "repeat", "multi", "multi-next", "proof", "second-scope"].map((tag) => bankRow(`commercial-${tag}`)));
  const officeKey = keyOf("71", "COM-A");
  const unrelatedKey = keyOf("71", "COM-B");
  const validateSql = (entry, rev, contractor, clifor, trading, document = null, reviewed = true) =>
    `SELECT public.grl019_ofx_validate_payer(${literal(entry.id)}, ${literal(rev)}, ${literal(document)},
      ${literal(contractor)}, ${literal(clifor)}, ${literal(trading)}, ${reviewed});`;
  const validate = async (entry, contractor = localOffice, clifor = "041", trading = "041 - TRADING ALFA", document = null) =>
    auth(validateSql(entry, await revision(), contractor, clifor, trading, document));
  const checkBank = async (id, credit, key = officeKey, distinct = true, rev) => JSON.parse(await auth(
    `SELECT public.grl019_confirmar(${literal(id)}, 100, ${literal([allocation(key, 100)])}::jsonb,
      ${literal(commercialId)}, ${literal(rev ?? await revision())}, ${literal(statementDay)}, ${literal(credit.id)}, ${distinct});`));

  const exactPayer = await payer(exactCredit.id);
  assert.equal(exactPayer.basis, "exact");
  assert.deepEqual(exactPayer.contractKeys, [officeKey]);
  await assert.rejects(checkBank("commercial-wrong-trading", exactCredit, unrelatedKey), /grl019_ofx_commercial/);
  await assert.rejects(checkBank("commercial-wrong-scope", exactCredit, keyOf("72", "COM-A")), /grl019_ofx_scope/);
  const exactRevision = await revision();
  const exactPayment = await checkBank("commercial-exact-payment", exactCredit, officeKey, true, exactRevision);
  assert.deepEqual(await checkBank("commercial-exact-payment", exactCredit, officeKey, true, exactRevision), exactPayment);
  await reverse("commercial-exact-payment");
  assert.equal((await bankRow("commercial-exact")).availableCents, exactCredit.cents);

  const pendingPayer = await payer(headCredit.id);
  assert.equal(pendingPayer.status, "review");
  assert.deepEqual(pendingPayer.options.map(({ cnpj, contractKeys }) => [cnpj, contractKeys]), [[localOffice, [officeKey]]]);
  await assert.rejects(checkBank("commercial-unreviewed", headCredit), /grl019_ofx_commercial/);
  await assert.rejects(validate(headCredit, differentDocument, "042", "042 - TRADING BETA"), /grl019_ofx_commercial/);
  await assert.rejects(validate(headCredit, localOffice, "041", "041 - TRADING ALFA", localOffice), /grl019_ofx_commercial/);
  const preValidation = await revision();
  await assert.rejects(auth(validateSql(headCredit, preValidation, localOffice, "041", "041 - TRADING ALFA", null, false)),
    /grl019_ofx_commercial/);
  const approvedRevision = await validate(headCredit);
  assert.equal(await validate(headCredit), approvedRevision);
  await assert.rejects(auth(payerSql(headCredit.id, preValidation)), /grl019_history_changed/);
  assert.equal((await payer(headCredit.id)).basis, "association");
  assert.equal((await payer(repeatCredit.id)).basis, "association");
  assert.equal((await payer(secondScopeCredit.id)).status, "review");
  await assert.rejects(checkBank("commercial-scope-association", secondScopeCredit, keyOf("72", "COM-A")), /grl019_ofx_commercial/);

  const alternatives = await payer(multiCredit.id);
  assert.deepEqual(alternatives.options.map(({ cnpj, clifor }) => [cnpj, clifor]), [[multiBranchA, "043"], [multiBranchB, "044"]]);
  await validate(multiCredit, multiBranchB, "044", "044 - TRADING GAMA");
  assert.deepEqual((await payer(multiCredit.id)).contractKeys, [keyOf("71", "COM-D")]);
  assert.equal((await payer(nextMultiCredit.id)).status, "review");
  await assert.rejects(checkBank("commercial-other-establishment", multiCredit, keyOf("71", "COM-C")), /grl019_ofx_commercial/);
  await checkBank("commercial-multi-partial", multiCredit, keyOf("71", "COM-D"));
  await assert.rejects(validate(multiCredit, multiBranchA, "043", "043 - TRADING GAMA"), /grl019_ofx_commercial/);
  const commercialRaceRevision = await revision();
  const commercialRace = await Promise.allSettled([
    auth(validateSql(nextMultiCredit, commercialRaceRevision, multiBranchA, "043", "043 - TRADING GAMA")),
    auth(validateSql(nextMultiCredit, commercialRaceRevision, multiBranchB, "044", "044 - TRADING GAMA")),
  ]);
  assert.equal(commercialRace.filter(({ status }) => status === "fulfilled").length, 1);
  assert.match(commercialRace.find(({ status }) => status === "rejected").reason.message, /grl019_history_changed/);
  assert.equal((await payer(nextMultiCredit.id)).contractKeys.length, 1);

  assert.deepEqual(await payer(proofCredit.id), { status: "unidentified" });
  assert.equal((await payer((await bankRow("fiscal-ted-hifen-invalido")).id)).status, "ambiguous");
  assert.equal((await payer((await bankRow("fiscal-ted-hifen-ambiguo")).id)).status, "ambiguous");
  assert.equal((await payer(hyphenTed.id)).status, "ambiguous");
  await assert.rejects(checkBank("commercial-unknown", proofCredit), /grl019_ofx_commercial/);
  await assert.rejects(validate(proofCredit, localOffice, "041", "041 - TRADING ALFA", invalidDocument), /grl019_ofx_document/);
  const proofPreview = JSON.parse(await auth(`SELECT public.grl019_ofx_payer(${literal(proofCredit.id)},
    ${literal(await revision())}, ${literal(headOffice)});`));
  assert.equal(proofPreview.status, "review");
  assert.equal((await payer(proofCredit.id)).status, "unidentified");
  await validate(proofCredit, localOffice, "041", "041 - TRADING ALFA", headOffice);
  assert.equal((await payer(proofCredit.id)).basis, "association");

  const manualTradeB = await confirm("commercial-manual-beta", 200, [allocation(unrelatedKey, 200)], commercialId, await revision(), statementDay);
  await assert.rejects(linkManual("commercial-manual-beta", headCredit), /grl019_ofx_commercial/);
  const manualTradeA = await confirm("commercial-manual-alpha", 200, [allocation(officeKey, 200)], commercialId, await revision(), statementDay);
  await assert.rejects(checkBank("commercial-unchecked-duplicate", headCredit, officeKey, false), /grl019_ofx_manual_review/);
  const manualLinkRevision = await revision();
  const linkedTradeA = await linkManual("commercial-manual-alpha", headCredit, manualLinkRevision);
  assert.deepEqual(await linkManual("commercial-manual-alpha", headCredit, manualLinkRevision), linkedTradeA);
  assert.equal((await bankRow("commercial-head")).usedCents, 200);
  const usedBeforeConflict = await checkBank("commercial-root-payment", repeatCredit);
  assert.equal(usedBeforeConflict.allocations[0].financialBalanceUnits, manualTradeA.allocations[0].financialBalanceUnits - 100);

  const commercialConflictId = randomUUID();
  await auth(fiscalImportSql(commercialConflictId, commercialId, await revision(), [unrelated], [
    { ...officeProof, "CLIFOR CONTR. VINCULADO": "Produtor divergente" },
  ]));
  commercialId = commercialConflictId;
  assert.equal(await sql(`SELECT review FROM public.grl019_ofx_validacoes_comerciais WHERE entry_id = ${literal(headCredit.id)};`), "t");
  assert.equal((await payer(headCredit.id)).status, "ambiguous");
  assert.equal((await payer(proofCredit.id)).status, "ambiguous");
  assert.equal((await payer(secondScopeCredit.id)).status, "review");
  await assert.rejects(checkBank("commercial-invalidated", repeatCredit), /grl019_ofx_commercial/);
  assert.equal((await bankRow("commercial-repeat")).usedCents, 100);
  for (const [id, expected] of [["commercial-manual-alpha", manualTradeA], ["commercial-manual-beta", manualTradeB],
    ["commercial-root-payment", usedBeforeConflict], ["commercial-exact-payment", exactPayment]]) {
    assert.deepEqual(JSON.parse(await sql(`SELECT allocations FROM public.grl019_conciliacoes WHERE id = ${literal(id)};`)), expected.allocations);
  }
  await reverse("commercial-manual-alpha");
  assert.equal((await bankRow("commercial-head")).availableCents, headCredit.cents);
  const restoredId = randomUUID();
  await auth(fiscalImportSql(restoredId, commercialId, await revision(), [office], [officeProof]));
  commercialId = restoredId;
  assert.equal((await payer(headCredit.id)).status, "review");
  assert.equal((await payer(repeatCredit.id)).status, "review");
  await validate(headCredit);
  assert.equal((await payer(repeatCredit.id)).basis, "association");
  assert.equal(await sql(`SELECT count(*) FROM public.grl019_ofx_validacoes_comerciais WHERE entry_id = ${literal(headCredit.id)};`), "1");
  const receiptOnlyConflict = randomUUID();
  await auth(fiscalImportSql(receiptOnlyConflict, commercialId, await revision(), [
    { ...office, original: { ...office.original, "CLIFOR CONTR. VINCULADO": "042 - Trading Beta" } },
  ], []));
  commercialId = receiptOnlyConflict;
  assert.equal((await payer(headCredit.id)).status, "ambiguous");
  assert.equal(await sql(`SELECT review FROM public.grl019_ofx_validacoes_comerciais WHERE entry_id = ${literal(headCredit.id)};`), "t");
  assert.equal((await payer(secondScopeCredit.id)).status, "review");
  assert.equal(await auth("SELECT grl019_ofx_vinculos FROM public.grl019_ofx_vinculos WHERE reconciliation_id = 'ref-active-manual';"), bankHistoryBefore);

  const globalAttempts = await Promise.all(Array.from({ length: 36 }, (_, index) =>
    service(`SELECT public.grl019_begin_team_login('${generation}', 'unique-${index}');`)));
  assert.equal(globalAttempts.filter(Boolean).length, 33);
  // A rotação só confirma após as escritas bancárias e financeiras entrarem na fila.
  const rotationRev = await revision();
  const rotation = service(`BEGIN; SELECT public.grl019_rotate_team_sessions('${nextGeneration}');
    ${queuedWrites(6)} COMMIT;`);
  await waitForGrantedLock();
  const [rotateResult, deniedImport, deniedClassify, deniedConfirmation, deniedLink, deniedFiscalImport, deniedValidation] = await Promise.allSettled([
    rotation, ofxImport([bankFile(accountsOfx[0], [rowOfx("sessao-revogada")])]),
    auth(`SELECT public.grl019_ofx_classify(${literal(mark.id)}, true);`),
    confirmBank("int-revoked", manualBank, 100, [allocation(bankBrl, 100)], rotationRev),
    linkManual("int-manual-date", manualBank, rotationRev),
    auth(fiscalImportSql(randomUUID(), commercialId, rotationRev, [branchFarmer], [branchShipment])),
    auth(validateSql(nextMultiCredit, rotationRev, multiBranchA, "043", "043 - TRADING GAMA")),
  ]);
  assert.equal(rotateResult.status, "fulfilled", rotateResult.reason?.message);
  for (const denial of [deniedImport, deniedClassify, deniedConfirmation, deniedLink, deniedFiscalImport, deniedValidation]) {
    assert.equal(denial.status, "rejected");
    assert.match(denial.reason.message, /grl019_forbidden/);
  }
  assert.equal(await sql("SELECT count(*) FROM public.grl019_ofx_lancamentos WHERE fitid = 'sessao-revogada'"), "0");
  assert.equal(await sql(`SELECT non_grain FROM public.grl019_ofx_lancamentos WHERE id = ${literal(mark.id)};`), "f");
  assert.equal(await auth("SELECT public.grl019_session_ok();"), "f");
  assert.equal(await role("authenticated", "SELECT public.grl019_session_ok();", claims(session, { app_metadata: { pwv: nextGeneration } })), "f");
  await assert.rejects(auth("SELECT public.grl019_data_revision();"), /grl019_forbidden/);
  await assert.rejects(auth(exportSql(exportRevision)), /grl019_forbidden/);
  await assert.rejects(auth(payerSql(fiscalTed.id, rotationRev)), /grl019_forbidden/);
  assert.equal(await auth("SELECT count(*) FROM public.grl019_imports;"), "0");
  assert.equal(await auth("SELECT count(*) FROM public.grl019_pendencias;"), "0");
  await assert.rejects(auth("SELECT public.grl019_catalog_page('');"), /grl019_forbidden/);
  await assert.rejects(service(`SELECT public.grl019_finish_team_login('${generation}', ${attempt}, '${user}', gen_random_uuid());`),
    /grl019_login_disabled/);
  console.log("Postgres 17 isolado: migrations até 0013, RLS, revogação concorrente, cadastro consolidado, BRL/USD, estornos, OFX, dupla baixa e proteção comercial aprovados.");
} finally {
  await docker(["stop", container]).catch(() => undefined);
}
