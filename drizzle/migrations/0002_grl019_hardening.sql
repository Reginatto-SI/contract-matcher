ALTER TABLE public.grl019_auth_state ADD COLUMN data_revision bigint NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE public.grl019_contratos ADD COLUMN snapshot jsonb, ADD COLUMN company_scope text;
--> statement-breakpoint
ALTER TABLE public.grl019_imports ADD COLUMN contract_keys jsonb;
--> statement-breakpoint
ALTER TABLE public.grl019_conciliacoes ADD COLUMN request_hash text;
--> statement-breakpoint

CREATE INDEX grl019_conciliacoes_history_idx ON public.grl019_conciliacoes (confirmed_at, id);
--> statement-breakpoint
CREATE INDEX grl019_conciliacoes_active_allocations_idx ON public.grl019_conciliacoes
  USING gin (allocations jsonb_path_ops) WHERE reversed_at IS NULL;
--> statement-breakpoint
CREATE INDEX grl019_login_attempts_time_idx ON public.grl019_login_attempts (attempted_at);
--> statement-breakpoint

CREATE TABLE public.grl019_team_sessions (
  session_id uuid PRIMARY KEY,
  version text NOT NULL
);
--> statement-breakpoint
ALTER TABLE public.grl019_team_sessions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.grl019_team_sessions FROM PUBLIC, anon, authenticated, service_role;
--> statement-breakpoint
REVOKE ALL ON public.grl019_auth_state, public.grl019_login_attempts, public.grl019_imports,
  public.grl019_contratos, public.grl019_conciliacoes, public.grl019_preferencias FROM service_role;
--> statement-breakpoint
REVOKE ALL ON SEQUENCE public.grl019_login_attempts_id_seq FROM service_role;
--> statement-breakpoint

-- A versão anterior não atestava sessões individuais. A ativação exige uma nova geração.
INSERT INTO public.grl019_auth_state (id, version) VALUES (1, NULL)
  ON CONFLICT (id) DO UPDATE SET version = NULL, updated_at = clock_timestamp();
--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.grl019_is_team()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT (SELECT auth.jwt()->>'email') IS NOT DISTINCT FROM 'equipe@jm-contratos.app'
    AND EXISTS (
      SELECT 1 FROM public.grl019_auth_state state
      JOIN public.grl019_team_sessions session ON session.version = state.version
      WHERE state.id = 1 AND state.user_id = (SELECT auth.uid())
        AND session.session_id = CASE WHEN (SELECT auth.jwt()->>'session_id') ~*
          '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          THEN (SELECT auth.jwt()->>'session_id')::uuid END
    )
$$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.grl019_session_ok()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT public.grl019_is_team()
$$;
--> statement-breakpoint

CREATE FUNCTION public.grl019_rotate_team_sessions(p_version uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  -- Mesma ordem das operações financeiras e reservas de login.
  PERFORM pg_advisory_xact_lock(19019, 1);
  PERFORM pg_advisory_xact_lock(19019, 2);
  IF p_version IS NULL OR EXISTS (
    SELECT 1 FROM public.grl019_auth_state WHERE id = 1 AND version = p_version::text
  ) THEN RAISE EXCEPTION 'grl019_invalid_generation'; END IF;
  UPDATE public.grl019_auth_state SET version = p_version::text, updated_at = clock_timestamp() WHERE id = 1;
  DELETE FROM public.grl019_team_sessions;
END
$$;
--> statement-breakpoint

CREATE FUNCTION public.grl019_begin_team_login(p_version uuid, p_ip text)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_ip text := left(coalesce(nullif(p_ip, ''), 'unknown'), 80);
  v_now timestamptz;
  v_id bigint;
  v_failed_ip bigint;
  v_failed_total bigint;
  v_issued_ip bigint;
  v_issued_total bigint;
BEGIN
  PERFORM pg_advisory_xact_lock(19019, 2);
  IF NOT EXISTS (SELECT 1 FROM public.grl019_auth_state WHERE id = 1 AND version = p_version::text) THEN
    RAISE EXCEPTION 'grl019_login_disabled';
  END IF;
  v_now := clock_timestamp();
  DELETE FROM public.grl019_login_attempts WHERE attempted_at < v_now - interval '1 day';
  SELECT count(*) FILTER (WHERE NOT ok AND ip = v_ip), count(*) FILTER (WHERE NOT ok),
    count(*) FILTER (WHERE ip = v_ip), count(*)
    INTO v_failed_ip, v_failed_total, v_issued_ip, v_issued_total
    FROM public.grl019_login_attempts WHERE attempted_at >= v_now - interval '15 minutes';
  IF v_failed_ip >= 8 OR v_failed_total >= 40 OR v_issued_ip >= 20 OR v_issued_total >= 100 THEN
    RETURN NULL;
  END IF;
  -- A reserva conta como falha até a conclusão autenticada, inclusive sob concorrência.
  INSERT INTO public.grl019_login_attempts (ip, ok, attempted_at) VALUES (v_ip, false, v_now) RETURNING id INTO v_id;
  RETURN v_id;
END
$$;
--> statement-breakpoint

CREATE FUNCTION public.grl019_finish_team_login(p_version uuid, p_attempt bigint, p_user uuid, p_session uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(19019, 2);
  UPDATE public.grl019_auth_state SET user_id = p_user
    WHERE id = 1 AND version = p_version::text AND (user_id IS NULL OR user_id = p_user);
  IF NOT FOUND OR p_user IS NULL OR p_session IS NULL THEN RAISE EXCEPTION 'grl019_login_disabled'; END IF;
  UPDATE public.grl019_login_attempts SET ok = true WHERE id = p_attempt AND NOT ok
    AND attempted_at >= clock_timestamp() - interval '15 minutes';
  IF NOT FOUND THEN RAISE EXCEPTION 'grl019_login_disabled'; END IF;
  INSERT INTO public.grl019_team_sessions (session_id, version) VALUES (p_session, p_version::text);
END
$$;
--> statement-breakpoint

REVOKE ALL ON FUNCTION public.grl019_rotate_team_sessions(uuid), public.grl019_begin_team_login(uuid, text),
  public.grl019_finish_team_login(uuid, bigint, uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.grl019_rotate_team_sessions(uuid), public.grl019_begin_team_login(uuid, text),
  public.grl019_finish_team_login(uuid, bigint, uuid, uuid) TO service_role;
--> statement-breakpoint

CREATE FUNCTION public.grl019_data_revision()
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF NOT public.grl019_is_team() THEN RAISE EXCEPTION 'grl019_forbidden'; END IF;
  RETURN (SELECT data_revision::text FROM public.grl019_auth_state WHERE id = 1);
END
$$;
--> statement-breakpoint

CREATE SCHEMA grl019_private;
--> statement-breakpoint
REVOKE ALL ON SCHEMA grl019_private FROM PUBLIC, anon, authenticated, service_role;
--> statement-breakpoint

CREATE FUNCTION grl019_private.norm(value text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT upper(btrim(regexp_replace(normalize(replace(coalesce(value, ''), chr(160), ' '), NFC), '[[:space:]]+', ' ', 'g')))
$$;
--> statement-breakpoint

CREATE FUNCTION grl019_private.number(value text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT regexp_replace(grl019_private.norm(value), '^0+(?=[0-9]+$)', '')
$$;
--> statement-breakpoint

CREATE FUNCTION grl019_private.currency(value text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT CASE WHEN usd AND NOT brl THEN 'USD' WHEN brl AND NOT usd THEN 'BRL' END
  FROM (
    SELECT bool_or(label ~ '^(US\$|US|USD|DOLAR( AMERICANO)?)$') AS usd,
           bool_or(label ~ '^(R\$|BRL|REAL( BRASILEIRO)?|REAIS)$') AS brl
    FROM regexp_split_to_table(regexp_replace(normalize(grl019_private.norm(value), NFD), '[̀-ͯ]', '', 'g'), ' *- *') label
  ) flags
$$;
--> statement-breakpoint

CREATE FUNCTION grl019_private.aj(value jsonb)
RETURNS bigint LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog AS $$
DECLARE v text := btrim(replace(value#>>'{}', chr(160), ' ')); n numeric;
BEGIN
  IF jsonb_typeof(value) NOT IN ('number', 'string') OR v IS NULL OR length(v) > 330 THEN RETURN NULL; END IF;
  IF v ~ '^-?[0-9]{1,3}(\.[0-9]{3})+,[0-9]+$' THEN v := replace(v, '.', ''); END IF;
  v := replace(v, ',', '.');
  IF v !~ '^-?[0-9]+(\.[0-9]+)?$' THEN RETURN NULL; END IF;
  n := round(v::numeric * 100);
  IF n > 0 AND n <= 9007199254740991 THEN RETURN n::bigint; END IF;
  RETURN NULL;
END
$$;
--> statement-breakpoint

CREATE FUNCTION grl019_private.source_contracts(p_report jsonb)
RETURNS TABLE (pos bigint, contract text, number text, company text, name text, code text, owner text,
               currency text, cents bigint, trading text, linked text)
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT ord, displayed.contract, grl019_private.number(a.raw_contract), a.company, grl019_private.norm(a.company),
    grl019_private.number(fields->>'COD.EMPRESA'),
    format('[%s,%s,%s]', to_json(grl019_private.norm(a.owner_code)), to_json(regexp_replace(a.cpf, '[^0-9]', '', 'g')),
      to_json(CASE WHEN a.owner_code = '' AND a.cpf = '' THEN grl019_private.norm(fields->>'NOME/RAZÃO SOCIAL') ELSE '' END)),
    grl019_private.currency(fields->>'MOEDA'), grl019_private.aj(fields->'VALOR NEGOCIAÇÃO'),
    nullif(btrim(replace(coalesce(fields->>'CLIFOR CONTR. VINCULADO', ''), chr(160), ' ')), ''), displayed.linked
  FROM jsonb_array_elements(p_report->'contratos') WITH ORDINALITY AS rows(row_value, ord)
  CROSS JOIN LATERAL (
    SELECT jsonb_object_agg(grl019_private.norm(key), value) AS fields
    FROM jsonb_each(CASE WHEN jsonb_typeof(row_value->'original') = 'object' THEN row_value->'original' ELSE '{}'::jsonb END)
    HAVING count(*) FILTER (WHERE grl019_private.norm(key) IN
      ('CONTRATO', 'COD.EMPRESA', 'EMPRESA', 'MOEDA', 'VALOR NEGOCIAÇÃO', 'CONTRATO VINCULADO', 'CLIFOR CONTR. VINCULADO',
       'COD.CLIFOR', 'CPF/CNPJ', 'NOME/RAZÃO SOCIAL', 'TP FATURAMENTO')) =
      count(DISTINCT grl019_private.norm(key)) FILTER (WHERE grl019_private.norm(key) IN
      ('CONTRATO', 'COD.EMPRESA', 'EMPRESA', 'MOEDA', 'VALOR NEGOCIAÇÃO', 'CONTRATO VINCULADO', 'CLIFOR CONTR. VINCULADO',
       'COD.CLIFOR', 'CPF/CNPJ', 'NOME/RAZÃO SOCIAL', 'TP FATURAMENTO'))
  ) raw
  CROSS JOIN LATERAL (
    SELECT btrim(replace(coalesce(fields->>'CONTRATO', ''), chr(160), ' ')) AS raw_contract,
      btrim(replace(coalesce(fields->>'CONTRATO VINCULADO', ''), chr(160), ' ')) AS raw_linked,
      btrim(replace(coalesce(fields->>'EMPRESA', ''), chr(160), ' ')) AS company,
      btrim(replace(coalesce(fields->>'COD.CLIFOR', ''), chr(160), ' ')) AS owner_code,
      btrim(replace(coalesce(fields->>'CPF/CNPJ', ''), chr(160), ' ')) AS cpf
  ) a
  CROSS JOIN LATERAL (
    SELECT CASE WHEN jsonb_typeof(fields->'CONTRATO') = 'number' AND row_value->>'contrato' ~ '^0[0-9]+$'
                AND grl019_private.number(row_value->>'contrato') = grl019_private.number(a.raw_contract)
           THEN row_value->>'contrato' ELSE a.raw_contract END AS contract,
      CASE WHEN jsonb_typeof(fields->'CONTRATO VINCULADO') = 'number' AND row_value->>'contratoVinculado' ~ '^0[0-9]+$'
                AND grl019_private.number(row_value->>'contratoVinculado') = grl019_private.number(a.raw_linked)
           THEN row_value->>'contratoVinculado' ELSE a.raw_linked END AS linked
  ) displayed
  WHERE grl019_private.norm(fields->>'TP FATURAMENTO') LIKE 'RECEB%'
$$;
--> statement-breakpoint

CREATE FUNCTION grl019_private.same_company(code_a text, name_a text, code_b text, name_b text)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT CASE WHEN code_a <> '' AND code_b <> '' THEN code_a = code_b ELSE name_a <> '' AND name_a = name_b END
$$;
--> statement-breakpoint

CREATE FUNCTION grl019_private.agrees(stored jsonb, incoming jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT grl019_private.norm(stored->>'contract') = grl019_private.norm(incoming->>'contract')
     AND stored->>'currency' = incoming->>'currency'
     AND stored->'negotiatedCents' = incoming->'negotiatedCents'
     AND grl019_private.norm(stored->>'trading') = grl019_private.norm(incoming->>'trading')
     AND (NOT stored ? 'identity' OR stored->>'identity' = incoming->>'identity')
     AND (NOT stored ? 'linkedContract' OR grl019_private.norm(stored->>'linkedContract') = grl019_private.norm(incoming->>'linkedContract'))
$$;
--> statement-breakpoint

-- As versões sem vínculo à importação vigente ficam inacessíveis pela API.
REVOKE ALL ON FUNCTION public.grl019_registrar_importacao(uuid, text, int, int, int, text, jsonb),
  public.grl019_confirmar(text, bigint, jsonb) FROM PUBLIC, anon, authenticated, service_role;
--> statement-breakpoint

CREATE FUNCTION public.grl019_registrar_importacao(
  p_id uuid, p_arquivo text, p_total int, p_recebimentos int, p_expedicoes int, p_report text, p_previous_import_id uuid, p_revision text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_latest public.grl019_imports%ROWTYPE;
  v_existing public.grl019_imports%ROWTYPE;
  v_report jsonb;
  v_keys jsonb;
  v_at timestamptz;
  r record;
  v_matches text[];
  v_key text;
  v_codes text[];
  v_code text;
  v_scope text;
BEGIN
  PERFORM pg_advisory_xact_lock(19019, 1);
  IF NOT public.grl019_is_team() THEN RAISE EXCEPTION 'grl019_forbidden'; END IF;
  SELECT * INTO v_latest FROM public.grl019_imports WHERE report IS NOT NULL ORDER BY imported_at DESC, id DESC LIMIT 1;
  SELECT * INTO v_existing FROM public.grl019_imports WHERE id = p_id;
  IF FOUND THEN
    IF v_existing.id = v_latest.id AND v_existing.report = p_report AND v_existing.contract_keys IS NOT NULL THEN
      IF p_revision IS DISTINCT FROM (SELECT (data_revision - 1)::text FROM public.grl019_auth_state WHERE id = 1) THEN
        RAISE EXCEPTION 'grl019_history_changed';
      END IF;
      RETURN jsonb_build_object('importedAt', v_existing.imported_at, 'keys', v_existing.contract_keys,
        'revision', (p_revision::bigint + 1)::text);
    END IF;
    RAISE EXCEPTION 'grl019_stale_import';
  END IF;
  IF p_revision IS DISTINCT FROM (SELECT data_revision::text FROM public.grl019_auth_state WHERE id = 1) THEN
    RAISE EXCEPTION 'grl019_history_changed';
  END IF;
  IF p_previous_import_id IS DISTINCT FROM v_latest.id THEN RAISE EXCEPTION 'grl019_stale_import'; END IF;
  v_report := p_report::jsonb;
  IF p_id IS NULL OR p_arquivo IS NULL OR p_total IS NULL OR p_recebimentos IS NULL OR p_expedicoes IS NULL
    OR p_total < 0 OR p_recebimentos < 0 OR p_expedicoes < 0 OR p_total::bigint <> p_recebimentos::bigint + p_expedicoes
    OR jsonb_typeof(v_report->'columns') IS DISTINCT FROM 'array'
    OR jsonb_typeof(v_report->'contratos') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'grl019_invalid_import'; END IF;
  IF jsonb_array_length(v_report->'contratos') <> p_recebimentos OR EXISTS (
    SELECT 1 FROM jsonb_array_elements(v_report->'columns') col
    WHERE grl019_private.norm(col->>'label') IN
      ('CONTRATO', 'COD.EMPRESA', 'EMPRESA', 'MOEDA', 'VALOR NEGOCIAÇÃO', 'CONTRATO VINCULADO', 'CLIFOR CONTR. VINCULADO',
       'COD.CLIFOR', 'CPF/CNPJ', 'NOME/RAZÃO SOCIAL', 'TP FATURAMENTO')
    GROUP BY grl019_private.norm(col->>'label') HAVING count(*) > 1
  ) THEN RAISE EXCEPTION 'grl019_invalid_import'; END IF;

  CREATE TEMP TABLE grl019_input ON COMMIT DROP AS
    SELECT s.*, NULL::text AS key, NULL::text AS company_scope,
      jsonb_build_object('contract', s.contract, 'company', s.company, 'companyCode', s.code, 'identity', s.owner,
        'currency', s.currency, 'negotiatedCents', s.cents, 'linkedContract', s.linked, 'trading', s.trading) AS snapshot
    FROM grl019_private.source_contracts(v_report) s;
  CREATE INDEX ON pg_temp.grl019_input (number);

  IF EXISTS (SELECT 1 FROM public.grl019_conciliacoes WHERE reversed_at IS NULL
    AND jsonb_typeof(allocations) IS DISTINCT FROM 'array') THEN RAISE EXCEPTION 'grl019_history_incomplete'; END IF;
  IF EXISTS (
    SELECT 1 FROM public.grl019_conciliacoes h
    WHERE h.reversed_at IS NULL AND (h.received_cents <= 0 OR NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(h.allocations) item
      HAVING count(*) > 0
        AND bool_and(coalesce(item->>'units' ~ '^[1-9][0-9]{0,15}$' AND item->>'brlCents' ~ '^[1-9][0-9]{0,15}$', false))
        AND sum(CASE WHEN item->>'brlCents' ~ '^[1-9][0-9]{0,15}$' THEN (item->>'brlCents')::numeric END) = h.received_cents
    ))
  ) THEN RAISE EXCEPTION 'grl019_history_incomplete'; END IF;

  -- Mantém todas as chaves anteriores e confronta o último cadastro com os snapshots ativos.
  -- O relatório legado vigente fornece identidade/AS quando ainda não existiam no cadastro.
  CREATE TEMP TABLE grl019_prior ON COMMIT DROP AS
  WITH legacy AS (
    SELECT l.*, count(*) OVER (PARTITION BY l.number, l.name) AS matching_rows
    FROM grl019_private.source_contracts(v_latest.report::jsonb) l
  ), official AS (
    SELECT c.key, c.contract, c.company, coalesce(c.snapshot->>'companyCode', l.code, '') AS code,
      coalesce(c.snapshot, jsonb_strip_nulls(jsonb_build_object(
        'contract', c.contract, 'currency', c.currency, 'trading', c.trading,
        'negotiatedCents', CASE WHEN c.currency = 'USD' THEN c.negotiated_units / 10000 ELSE c.negotiated_units END,
        'identity', l.owner, 'linkedContract', l.linked
      ))) AS snapshot
    FROM public.grl019_contratos c
    LEFT JOIN legacy l ON c.snapshot IS NULL AND c.import_id = v_latest.id AND l.matching_rows = 1
      AND l.number = grl019_private.number(c.contract) AND l.name = grl019_private.norm(c.company)
  ), snapshots AS (
    SELECT key, contract, company, code, snapshot FROM official
    UNION
    SELECT data->>'key', data->>'contract', data->>'company', coalesce(data->>'companyCode', ''), data
    FROM public.grl019_conciliacoes h
    CROSS JOIN LATERAL jsonb_array_elements(h.allocations) item
    CROSS JOIN LATERAL (SELECT item->'contract' AS data) a
    WHERE h.reversed_at IS NULL
  )
  SELECT key, grl019_private.number(contract) AS number, grl019_private.norm(company) AS name,
    grl019_private.number(code) AS code, snapshot FROM snapshots;
  IF EXISTS (SELECT 1 FROM pg_temp.grl019_prior WHERE key IS NULL OR key = '' OR number = '') THEN
    RAISE EXCEPTION 'grl019_history_incomplete';
  END IF;
  CREATE INDEX ON pg_temp.grl019_prior (number);
  CREATE INDEX ON pg_temp.grl019_prior (key);
  CREATE INDEX ON pg_temp.grl019_prior (name);
  CREATE INDEX ON pg_temp.grl019_input (name);

  FOR r IN SELECT * FROM pg_temp.grl019_input WHERE number <> '' AND (name <> '' OR code <> '')
    AND currency IS NOT NULL AND cents IS NOT NULL
    AND cents <= CASE WHEN currency = 'USD' THEN 900719925474 ELSE 9007199254740991 END
    AND grl019_private.norm(trading) !~ '^([-—–]+|0*)$'
  LOOP
    IF EXISTS (SELECT 1 FROM pg_temp.grl019_input peer WHERE peer.pos <> r.pos AND peer.number = r.number
      AND grl019_private.same_company(r.code, r.name, peer.code, peer.name)) THEN CONTINUE; END IF;

    SELECT array_agg(DISTINCT prior.key) INTO v_matches FROM pg_temp.grl019_prior prior WHERE prior.number = r.number
      AND grl019_private.same_company(r.code, r.name, prior.code, prior.name);
    IF cardinality(v_matches) > 1 THEN CONTINUE; END IF;
    v_key := v_matches[1];

    -- Sem código em um dos lados, não cria um saldo novo quando a chave anterior ainda pode ser a mesma.
    IF EXISTS (
      SELECT 1 FROM pg_temp.grl019_prior prior WHERE prior.number = r.number AND prior.key IS DISTINCT FROM v_key
        AND (r.code = '' OR prior.code = '' OR (v_key IS NULL AND r.name = prior.name))
        AND (
          SELECT count(*) FROM pg_temp.grl019_input peer WHERE peer.number = r.number
            AND grl019_private.same_company(peer.code, peer.name, prior.code, prior.name)
            AND grl019_private.agrees(prior.snapshot, peer.snapshot)
        ) <> 1
    ) THEN CONTINUE; END IF;

    IF v_key IS NOT NULL AND EXISTS (
      SELECT 1 FROM pg_temp.grl019_prior prior WHERE prior.key = v_key
        AND (grl019_private.agrees(prior.snapshot, r.snapshot) IS NOT TRUE
             OR (r.code <> '' AND prior.code <> '' AND prior.code <> r.code)
             OR EXISTS (SELECT 1 FROM pg_temp.grl019_input peer WHERE peer.pos <> r.pos AND peer.number = prior.number
               AND grl019_private.same_company(peer.code, peer.name, prior.code, prior.name)))
    ) THEN CONTINUE; END IF;

    SELECT array_agg(DISTINCT code) INTO v_codes FROM pg_temp.grl019_prior WHERE key = v_key AND code <> '';
    IF cardinality(v_codes) > 1 THEN CONTINUE; END IF;
    v_code := coalesce(nullif(r.code, ''), v_codes[1], '');
    IF v_code = '' THEN
      SELECT array_agg(DISTINCT code) INTO v_codes FROM (
        SELECT code FROM pg_temp.grl019_input WHERE name = r.name AND code <> ''
        UNION SELECT code FROM pg_temp.grl019_prior WHERE name = r.name AND code <> ''
      ) scopes;
      IF cardinality(v_codes) > 1 THEN CONTINUE; END IF;
    ELSE
      v_codes := ARRAY[v_code];
    END IF;

    v_scope := CASE WHEN v_codes[1] IS NOT NULL THEN 'code:' || v_codes[1] ELSE 'name:' || r.name END;
    v_key := coalesce(v_key, format('[%s,%s,%s]', to_json(CASE WHEN r.code <> '' THEN 'code' ELSE 'name' END),
      to_json(CASE WHEN r.code <> '' THEN r.code ELSE r.name END), to_json(grl019_private.norm(r.contract))));
    UPDATE pg_temp.grl019_input SET key = v_key, company_scope = v_scope,
      snapshot = r.snapshot || jsonb_build_object('key', v_key, 'companyCode', coalesce(v_codes[1], v_code)) WHERE pos = r.pos;
  END LOOP;

  -- Uma chave resolvida por mais de uma linha jamais fica elegível.
  UPDATE pg_temp.grl019_input SET key = NULL WHERE key IN (
    SELECT key FROM pg_temp.grl019_input WHERE key IS NOT NULL GROUP BY key HAVING count(*) > 1
  );
  SELECT coalesce(jsonb_agg(input.key ORDER BY pos), '[]'::jsonb) INTO v_keys
    FROM generate_series(1, p_recebimentos) pos LEFT JOIN pg_temp.grl019_input input USING (pos);
  v_at := clock_timestamp();
  INSERT INTO public.grl019_imports (id, arquivo, imported_at, total_arquivo, recebimentos, expedicoes, report, contract_keys)
    VALUES (p_id, left(p_arquivo, 300), v_at, p_total, p_recebimentos, p_expedicoes, p_report, v_keys);
  UPDATE public.grl019_imports SET report = NULL WHERE id <> p_id AND report IS NOT NULL;

  INSERT INTO public.grl019_contratos (key, contract, company, currency, negotiated_units, trading, import_id, updated_at, snapshot, company_scope)
  SELECT key, contract, company, currency, cents * CASE WHEN currency = 'USD' THEN 10000 ELSE 1 END,
    trading, p_id, v_at, snapshot, company_scope FROM pg_temp.grl019_input WHERE key IS NOT NULL
  ON CONFLICT (key) DO UPDATE SET contract = excluded.contract, company = excluded.company, currency = excluded.currency,
    negotiated_units = excluded.negotiated_units, trading = excluded.trading, import_id = excluded.import_id,
    updated_at = excluded.updated_at, snapshot = excluded.snapshot, company_scope = excluded.company_scope;
  UPDATE public.grl019_auth_state SET data_revision = data_revision + 1 WHERE id = 1;
  DROP TABLE pg_temp.grl019_input, pg_temp.grl019_prior;
  RETURN jsonb_build_object('importedAt', v_at, 'keys', v_keys, 'revision', (p_revision::bigint + 1)::text);
END
$$;
--> statement-breakpoint

CREATE FUNCTION public.grl019_confirmar(p_id text, p_received_cents bigint, p_allocations jsonb, p_import_id uuid, p_revision text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_existing public.grl019_conciliacoes%ROWTYPE;
  c public.grl019_contratos%ROWTYPE;
  r record;
  v_hash text;
  v_company text;
  v_trading text;
  v_key text;
  v_sum numeric := 0;
  v_paid numeric;
  v_balance numeric;
  v_units bigint;
  v_brl bigint;
  v_ptax bigint;
  v_cap numeric;
  v_expected numeric;
  v_canonical jsonb := '[]'::jsonb;
  v_at timestamptz;
BEGIN
  PERFORM pg_advisory_xact_lock(19019, 1);
  IF NOT public.grl019_is_team() THEN RAISE EXCEPTION 'grl019_forbidden'; END IF;
  IF p_id IS NULL OR length(p_id) NOT BETWEEN 8 AND 100 OR p_received_cents IS NULL
    OR p_received_cents NOT BETWEEN 1 AND 9007199254740991 OR jsonb_typeof(p_allocations) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'grl019_invalid_payload';
  END IF;
  IF jsonb_array_length(p_allocations) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'grl019_invalid_payload'; END IF;

  v_hash := encode(sha256(convert_to(jsonb_build_array(p_import_id, p_revision, p_received_cents, p_allocations)::text, 'UTF8')), 'hex');
  SELECT * INTO v_existing FROM public.grl019_conciliacoes WHERE id = p_id;
  IF FOUND THEN
    IF v_existing.request_hash = v_hash THEN
      RETURN jsonb_build_object('confirmedAt', v_existing.confirmed_at, 'allocations', v_existing.allocations, 'reversedAt', v_existing.reversed_at, 'revision', (p_revision::bigint + 1)::text);
    END IF;
    RAISE EXCEPTION 'grl019_id_conflict';
  END IF;

  IF p_revision IS DISTINCT FROM (SELECT data_revision::text FROM public.grl019_auth_state WHERE id = 1) THEN
    RAISE EXCEPTION 'grl019_history_changed';
  END IF;
  IF p_import_id IS NULL OR p_import_id IS DISTINCT FROM (
    SELECT id FROM public.grl019_imports WHERE report IS NOT NULL ORDER BY imported_at DESC, id DESC LIMIT 1
  ) THEN RAISE EXCEPTION 'grl019_stale_import'; END IF;

  FOR r IN SELECT a->>'key' AS k, a FROM jsonb_array_elements(p_allocations) a ORDER BY 1 LOOP
    IF r.k IS NULL OR r.k = '' OR r.k = v_key THEN RAISE EXCEPTION 'grl019_invalid_payload'; END IF;
    v_key := r.k;
    SELECT * INTO c FROM public.grl019_contratos WHERE key = r.k;
    IF NOT FOUND OR c.import_id <> p_import_id OR c.snapshot IS NULL OR c.company_scope IS NULL THEN
      RAISE EXCEPTION 'grl019_contract_unavailable';
    END IF;
    IF v_company IS NOT NULL AND c.company_scope <> v_company THEN RAISE EXCEPTION 'grl019_company_mismatch'; END IF;
    v_company := c.company_scope;
    IF grl019_private.norm(c.trading) ~ '^([-—–]+|0*)$'
       OR (v_trading IS NOT NULL AND grl019_private.norm(c.trading) <> v_trading) THEN RAISE EXCEPTION 'grl019_trading_mismatch'; END IF;
    v_trading := grl019_private.norm(c.trading);

    IF r.a->>'units' IS NULL OR r.a->>'units' !~ '^[0-9]{1,16}$' OR r.a->>'brlCents' IS NULL OR r.a->>'brlCents' !~ '^[0-9]{1,16}$'
      OR (r.a->>'ptaxMicros' IS NOT NULL AND r.a->>'ptaxMicros' !~ '^[0-9]{1,16}$') THEN
      RAISE EXCEPTION 'grl019_invalid_amount';
    END IF;
    v_units := (r.a->>'units')::bigint;
    v_brl := (r.a->>'brlCents')::bigint;
    v_ptax := (r.a->>'ptaxMicros')::bigint;
    IF v_units NOT BETWEEN 1 AND 9007199254740991 OR v_brl NOT BETWEEN 1 AND 9007199254740991 THEN
      RAISE EXCEPTION 'grl019_invalid_amount';
    END IF;

    SELECT coalesce(sum((item->>'units')::numeric), 0) INTO v_paid
      FROM public.grl019_conciliacoes h CROSS JOIN LATERAL jsonb_array_elements(h.allocations) item
      WHERE h.reversed_at IS NULL
        AND h.allocations @> jsonb_build_array(jsonb_build_object('contract', jsonb_build_object('key', c.key)))
        AND item->'contract'->>'key' = c.key;
    v_balance := c.negotiated_units - v_paid;
    IF v_units > v_balance THEN RAISE EXCEPTION 'grl019_insufficient_balance'; END IF;
    IF c.currency = 'BRL' THEN
      IF v_ptax IS NOT NULL OR v_brl <> v_units THEN RAISE EXCEPTION 'grl019_invalid_amount'; END IF;
    ELSE
      IF v_ptax IS NULL OR v_ptax NOT BETWEEN 1 AND 9007199254740991 THEN RAISE EXCEPTION 'grl019_invalid_ptax'; END IF;
      v_cap := div(v_balance * v_ptax + 5000000000, 10000000000::numeric);
      IF v_cap > 9007199254740991 OR v_brl > v_cap THEN RAISE EXCEPTION 'grl019_insufficient_balance'; END IF;
      -- Divisão inteira com arredondamento half-up, inclusive junto ao limite de precisão.
      v_expected := CASE WHEN v_brl = v_cap THEN v_balance
        ELSE div(v_brl::numeric * 10000000000 + div(v_ptax::numeric, 2), v_ptax::numeric) END;
      IF v_units <> v_expected OR (v_brl < v_cap AND v_units = v_balance) THEN RAISE EXCEPTION 'grl019_conversion_mismatch'; END IF;
    END IF;
    v_sum := v_sum + v_brl;
    v_canonical := v_canonical || jsonb_build_array(jsonb_build_object(
      'contract', c.snapshot, 'brlCents', v_brl, 'units', v_units, 'ptaxMicros', v_ptax
    ));
  END LOOP;
  IF v_sum <> p_received_cents THEN RAISE EXCEPTION 'grl019_total_mismatch'; END IF;
  v_at := clock_timestamp();
  INSERT INTO public.grl019_conciliacoes (id, confirmed_at, received_cents, allocations, request_hash)
    VALUES (p_id, v_at, p_received_cents, v_canonical, v_hash);
  UPDATE public.grl019_auth_state SET data_revision = data_revision + 1 WHERE id = 1;
  RETURN jsonb_build_object('confirmedAt', v_at, 'allocations', v_canonical, 'reversedAt', NULL, 'revision', (p_revision::bigint + 1)::text);
END
$$;
--> statement-breakpoint

REVOKE ALL ON FUNCTION public.grl019_estornar(text) FROM PUBLIC, anon, authenticated, service_role;
--> statement-breakpoint

CREATE FUNCTION public.grl019_estornar(p_id text, p_revision text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE v_at timestamptz;
BEGIN
  PERFORM pg_advisory_xact_lock(19019, 1);
  IF NOT public.grl019_is_team() THEN RAISE EXCEPTION 'grl019_forbidden'; END IF;
  IF p_revision IS DISTINCT FROM (SELECT data_revision::text FROM public.grl019_auth_state WHERE id = 1) THEN
    RAISE EXCEPTION 'grl019_history_changed';
  END IF;
  UPDATE public.grl019_conciliacoes SET reversed_at = clock_timestamp() WHERE id = p_id AND reversed_at IS NULL
    RETURNING reversed_at INTO v_at;
  IF NOT FOUND THEN
    IF EXISTS (SELECT 1 FROM public.grl019_conciliacoes WHERE id = p_id) THEN RAISE EXCEPTION 'grl019_already_reversed'; END IF;
    RAISE EXCEPTION 'grl019_not_found';
  END IF;
  UPDATE public.grl019_auth_state SET data_revision = data_revision + 1 WHERE id = 1;
  RETURN jsonb_build_object('reversedAt', v_at, 'revision', (p_revision::bigint + 1)::text);
END
$$;
--> statement-breakpoint

REVOKE ALL ON FUNCTION public.grl019_data_revision(), public.grl019_confirmar(text, bigint, jsonb, uuid, text),
  public.grl019_registrar_importacao(uuid, text, int, int, int, text, uuid, text), public.grl019_estornar(text, text)
  FROM PUBLIC, anon, authenticated, service_role;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.grl019_data_revision(), public.grl019_confirmar(text, bigint, jsonb, uuid, text),
  public.grl019_registrar_importacao(uuid, text, int, int, int, text, uuid, text), public.grl019_estornar(text, text) TO authenticated;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.grl019_session_ok(), public.grl019_is_team()
  FROM PUBLIC, anon, service_role;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.grl019_session_ok(), public.grl019_is_team() TO authenticated;
--> statement-breakpoint

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA grl019_private FROM PUBLIC, anon, authenticated, service_role;
