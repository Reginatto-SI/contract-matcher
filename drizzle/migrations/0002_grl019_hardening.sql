ALTER TABLE public.grl019_auth_state ADD COLUMN data_revision bigint NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE public.grl019_contratos ADD COLUMN snapshot jsonb, ADD COLUMN company_scope text;
--> statement-breakpoint
ALTER TABLE public.grl019_imports ADD COLUMN contract_keys jsonb, ADD COLUMN validated_revision bigint;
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
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF NOT public.grl019_is_team() THEN RAISE EXCEPTION 'grl019_forbidden'; END IF;
  RETURN jsonb_build_object(
    'revision', (SELECT data_revision::text FROM public.grl019_auth_state WHERE id = 1),
    'importId', (SELECT id FROM public.grl019_imports WHERE report IS NOT NULL ORDER BY imported_at DESC, id DESC LIMIT 1),
    'sessionId', auth.jwt()->>'session_id',
    'preferences', (SELECT columns FROM public.grl019_preferencias WHERE id = 'shared')
  );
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
  WITH headers AS MATERIALIZED (
    SELECT grl019_private.norm(col->>'label') AS label, coalesce(col->>'key', col->>'label') AS key, ord - 1 AS pos
    FROM jsonb_array_elements(p_report->'columns') WITH ORDINALITY AS cols(col, ord)
  ), layout AS (
    SELECT count(*) AS width, array_agg(key) FILTER (WHERE key IS NOT NULL) AS keys,
      jsonb_object_agg(label, CASE WHEN p_report->>'originalEncoding' = 'columns' THEN pos::text ELSE key END) FILTER (WHERE label IN
        ('CONTRATO', 'COD.EMPRESA', 'EMPRESA', 'MOEDA', 'VALOR NEGOCIAÇÃO', 'CONTRATO VINCULADO', 'CLIFOR CONTR. VINCULADO',
         'COD.CLIFOR', 'CPF/CNPJ', 'NOME/RAZÃO SOCIAL', 'TP FATURAMENTO')) AS lookup
    FROM headers
  )
  SELECT ord, displayed.contract, grl019_private.number(a.raw_contract), a.company, grl019_private.norm(a.company),
    grl019_private.number(fields->>'COD.EMPRESA'),
    format('[%s,%s,%s]', to_json(grl019_private.norm(a.owner_code)), to_json(regexp_replace(a.cpf, '[^0-9]', '', 'g')),
      to_json(CASE WHEN a.owner_code = '' AND a.cpf = '' THEN grl019_private.norm(fields->>'NOME/RAZÃO SOCIAL') ELSE '' END)),
    grl019_private.currency(fields->>'MOEDA'), grl019_private.aj(fields->'VALOR NEGOCIAÇÃO'),
    nullif(btrim(replace(coalesce(fields->>'CLIFOR CONTR. VINCULADO', ''), chr(160), ' ')), ''), displayed.linked
  FROM jsonb_array_elements(p_report->'contratos') WITH ORDINALITY AS rows(row_value, ord)
  CROSS JOIN layout
  CROSS JOIN LATERAL (SELECT row_value->'original' AS source) raw
  CROSS JOIN LATERAL (
    SELECT jsonb_object_agg(label, CASE WHEN p_report->>'originalEncoding' = 'columns'
      THEN source->(key::int) ELSE source->key END) AS fields
    FROM jsonb_each_text(layout.lookup) mapping(label, key)
  ) selected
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
  WHERE CASE WHEN p_report->>'originalEncoding' = 'columns' THEN
          CASE WHEN jsonb_typeof(source) = 'array' THEN jsonb_array_length(source) = layout.width ELSE false END
        ELSE jsonb_typeof(source) = 'object' AND source - layout.keys = '{}'::jsonb END
    AND grl019_private.norm(fields->>'TP FATURAMENTO') LIKE 'RECEB%'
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
  v_reuse boolean;
  v_at timestamptz;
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
  IF p_id IS NULL THEN RAISE EXCEPTION 'grl019_invalid_import'; END IF;
  v_reuse := v_latest.contract_keys IS NOT NULL AND p_revision = v_latest.validated_revision::text
    AND p_arquivo = v_latest.arquivo AND p_total = v_latest.total_arquivo AND p_recebimentos = v_latest.recebimentos
    AND p_expedicoes = v_latest.expedicoes AND p_report = v_latest.report;
  IF v_reuse IS TRUE THEN
    -- Mesmo conteúdo e mesma revisão: as validações do cadastro continuam válidas.
    v_keys := v_latest.contract_keys;
  ELSE
    v_report := p_report::jsonb;
    IF p_arquivo IS NULL OR p_total IS NULL OR p_recebimentos IS NULL OR p_expedicoes IS NULL
      OR p_total < 0 OR p_recebimentos < 0 OR p_expedicoes < 0 OR p_total::bigint <> p_recebimentos::bigint + p_expedicoes
      OR (v_report ? 'originalEncoding' AND v_report->>'originalEncoding' IS DISTINCT FROM 'columns')
      OR jsonb_typeof(v_report->'columns') IS DISTINCT FROM 'array'
      OR jsonb_typeof(v_report->'contratos') IS DISTINCT FROM 'array'
      OR jsonb_typeof(v_report->'arquivo') IS DISTINCT FROM 'string' THEN RAISE EXCEPTION 'grl019_invalid_import'; END IF;
    IF jsonb_array_length(v_report->'contratos') <> p_recebimentos OR EXISTS (
      SELECT 1 FROM jsonb_array_elements(v_report->'columns') col
      WHERE grl019_private.norm(col->>'label') IN
        ('CONTRATO', 'COD.EMPRESA', 'EMPRESA', 'MOEDA', 'VALOR NEGOCIAÇÃO', 'CONTRATO VINCULADO', 'CLIFOR CONTR. VINCULADO',
         'COD.CLIFOR', 'CPF/CNPJ', 'NOME/RAZÃO SOCIAL', 'TP FATURAMENTO')
      GROUP BY grl019_private.norm(col->>'label') HAVING count(*) > 1
    ) OR EXISTS (
      SELECT 1 FROM jsonb_array_elements(v_report->'columns') col
      CROSS JOIN LATERAL (SELECT grl019_private.norm(col->>'label') AS label,
        grl019_private.norm(coalesce(col->>'key', col->>'label')) AS key) names
      WHERE names.label <> names.key AND (names.label IN
        ('CONTRATO', 'COD.EMPRESA', 'EMPRESA', 'MOEDA', 'VALOR NEGOCIAÇÃO', 'CONTRATO VINCULADO', 'CLIFOR CONTR. VINCULADO',
         'COD.CLIFOR', 'CPF/CNPJ', 'NOME/RAZÃO SOCIAL', 'TP FATURAMENTO') OR names.key IN
        ('CONTRATO', 'COD.EMPRESA', 'EMPRESA', 'MOEDA', 'VALOR NEGOCIAÇÃO', 'CONTRATO VINCULADO', 'CLIFOR CONTR. VINCULADO',
         'COD.CLIFOR', 'CPF/CNPJ', 'NOME/RAZÃO SOCIAL', 'TP FATURAMENTO'))
    ) OR (v_report->>'originalEncoding' = 'columns' AND EXISTS (
      SELECT 1 FROM jsonb_array_elements(v_report->'columns') col
      GROUP BY col->>'key' HAVING count(*) > 1 OR bool_or(jsonb_typeof(col->'key') IS DISTINCT FROM 'string')
    )) THEN RAISE EXCEPTION 'grl019_invalid_import'; END IF;

    CREATE TEMP TABLE grl019_input ON COMMIT DROP AS
      SELECT s.*, NULL::text AS key, NULL::text AS company_scope,
        jsonb_build_object('contract', s.contract, 'company', s.company, 'companyCode', s.code, 'identity', s.owner,
          'currency', s.currency, 'negotiatedCents', s.cents, 'linkedContract', s.linked, 'trading', s.trading) AS snapshot
      FROM grl019_private.source_contracts(v_report) s;
    IF v_report->>'originalEncoding' = 'columns' AND (SELECT count(*) FROM pg_temp.grl019_input) <> p_recebimentos THEN
      RAISE EXCEPTION 'grl019_invalid_import';
    END IF;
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
      FROM grl019_private.source_contracts(CASE WHEN v_latest.contract_keys IS NULL THEN v_latest.report::jsonb END) l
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
    ANALYZE pg_temp.grl019_input;
    ANALYZE pg_temp.grl019_prior;

    WITH scoped_codes AS MATERIALIZED (
      SELECT name, min(code) AS code, count(DISTINCT code) AS total
      FROM (
        SELECT name, code FROM pg_temp.grl019_input WHERE code <> ''
        UNION ALL SELECT name, code FROM pg_temp.grl019_prior WHERE code <> ''
      ) names GROUP BY name
    ), prior_codes AS (
      SELECT key, min(code) AS code, count(DISTINCT code) AS total
      FROM pg_temp.grl019_prior WHERE code <> '' GROUP BY key
    ), matches AS (
      SELECT i.pos, min(p.key) AS previous_key
      FROM pg_temp.grl019_input i
      LEFT JOIN pg_temp.grl019_prior p ON p.number = i.number
        AND grl019_private.same_company(i.code, i.name, p.code, p.name)
      WHERE i.number <> '' AND (i.name <> '' OR i.code <> '') AND i.currency IS NOT NULL AND i.cents IS NOT NULL
        AND i.cents <= CASE WHEN i.currency = 'USD' THEN 900719925474 ELSE 9007199254740991 END
        AND grl019_private.norm(i.trading) !~ '^([-—–]+|0*)$'
        AND NOT EXISTS (SELECT 1 FROM pg_temp.grl019_input peer WHERE peer.pos <> i.pos AND peer.number = i.number
          AND grl019_private.same_company(i.code, i.name, peer.code, peer.name))
      GROUP BY i.pos HAVING count(DISTINCT p.key) <= 1
    ), eligible AS (
      SELECT i.pos, i.snapshot, i.name,
        coalesce(m.previous_key, format('[%s,%s,%s]',
          to_json(CASE WHEN i.code <> '' THEN 'code' ELSE 'name' END),
          to_json(CASE WHEN i.code <> '' THEN i.code ELSE i.name END), to_json(grl019_private.norm(i.contract)))) AS key,
        coalesce(nullif(i.code, ''), pc.code, sc.code, '') AS code
      FROM pg_temp.grl019_input i
      JOIN matches m ON m.pos = i.pos
      LEFT JOIN prior_codes pc ON pc.key = m.previous_key
      LEFT JOIN scoped_codes sc ON sc.name = i.name AND i.code = '' AND pc.code IS NULL
      WHERE coalesce(pc.total, 0) <= 1 AND coalesce(sc.total, 0) <= 1
        -- Sem código em um dos lados, só admite a chave se a outra identidade tiver associação inequívoca.
        AND NOT EXISTS (
          SELECT 1 FROM pg_temp.grl019_prior p WHERE p.number = i.number AND p.key IS DISTINCT FROM m.previous_key
            AND (i.code = '' OR p.code = '' OR (m.previous_key IS NULL AND i.name = p.name))
            AND (SELECT count(*) FROM pg_temp.grl019_input peer WHERE peer.number = i.number
              AND grl019_private.same_company(peer.code, peer.name, p.code, p.name)
              AND grl019_private.agrees(p.snapshot, peer.snapshot)) <> 1
        )
        AND NOT EXISTS (
          SELECT 1 FROM pg_temp.grl019_prior p WHERE p.key = m.previous_key
            AND (grl019_private.agrees(p.snapshot, i.snapshot) IS NOT TRUE
              OR (i.code <> '' AND p.code <> '' AND p.code <> i.code)
              OR EXISTS (SELECT 1 FROM pg_temp.grl019_input peer WHERE peer.pos <> i.pos AND peer.number = p.number
                AND grl019_private.same_company(peer.code, peer.name, p.code, p.name)))
        )
    ), resolved AS (
      SELECT eligible.*, count(*) OVER (PARTITION BY key) AS occurrences FROM eligible
    )
    UPDATE pg_temp.grl019_input input SET key = r.key,
      company_scope = CASE WHEN r.code <> '' THEN 'code:' || r.code ELSE 'name:' || r.name END,
      snapshot = r.snapshot || jsonb_build_object('key', r.key, 'companyCode', r.code)
    FROM resolved r WHERE input.pos = r.pos AND r.occurrences = 1;
    SELECT coalesce(jsonb_object_agg(key, pos - 1), '{}'::jsonb) INTO v_keys
      FROM pg_temp.grl019_input WHERE key IS NOT NULL;
  END IF;
  v_at := clock_timestamp();
  INSERT INTO public.grl019_imports (id, arquivo, imported_at, total_arquivo, recebimentos, expedicoes, report,
    contract_keys, validated_revision)
    VALUES (p_id, left(p_arquivo, 300), v_at, p_total, p_recebimentos, p_expedicoes, p_report, v_keys, p_revision::bigint + 1);
  -- As importações antigas preservam seus metadados. O conteúdo e a lista vigentes são substituídos juntos.
  UPDATE public.grl019_imports SET report = NULL, contract_keys = NULL WHERE id = v_latest.id;

  IF v_reuse IS NOT TRUE THEN
    INSERT INTO public.grl019_contratos (key, contract, company, currency, negotiated_units, trading,
      import_id, updated_at, snapshot, company_scope)
    SELECT i.key, i.contract, i.company, i.currency, i.cents * CASE WHEN i.currency = 'USD' THEN 10000 ELSE 1 END,
      i.trading, p_id, v_at, i.snapshot, i.company_scope
    FROM pg_temp.grl019_input i LEFT JOIN public.grl019_contratos c ON c.key = i.key
    WHERE i.key IS NOT NULL AND (c.snapshot, c.company_scope) IS DISTINCT FROM (i.snapshot, i.company_scope)
    ON CONFLICT (key) DO UPDATE SET contract = excluded.contract, company = excluded.company, currency = excluded.currency,
      negotiated_units = excluded.negotiated_units, trading = excluded.trading, import_id = excluded.import_id,
      updated_at = excluded.updated_at, snapshot = excluded.snapshot, company_scope = excluded.company_scope;
    DROP TABLE pg_temp.grl019_input, pg_temp.grl019_prior;
  END IF;
  UPDATE public.grl019_auth_state SET data_revision = data_revision + 1 WHERE id = 1;
  RETURN jsonb_build_object('importedAt', v_at, 'keys', v_keys, 'revision', (p_revision::bigint + 1)::text);
END
$$;
--> statement-breakpoint

CREATE FUNCTION public.grl019_confirmar(p_id text, p_received_cents bigint, p_allocations jsonb, p_import_id uuid, p_revision text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_existing public.grl019_conciliacoes%ROWTYPE;
  v_latest_id uuid;
  c public.grl019_contratos%ROWTYPE;
  r record;
  v_hash text;
  v_company text;
  v_trading text;
  v_members jsonb;
  v_requested text[];
  v_contains jsonb[];
  v_balances jsonb;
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
  SELECT id, contract_keys INTO v_latest_id, v_members FROM public.grl019_imports
    WHERE report IS NOT NULL ORDER BY imported_at DESC, id DESC LIMIT 1;
  IF p_import_id IS NULL OR p_import_id IS DISTINCT FROM v_latest_id THEN RAISE EXCEPTION 'grl019_stale_import'; END IF;

  SELECT array_agg(key), array_agg(jsonb_build_array(jsonb_build_object('contract', jsonb_build_object('key', key))))
    INTO v_requested, v_contains
    FROM (SELECT DISTINCT a->>'key' AS key FROM jsonb_array_elements(p_allocations) a) requested;
  IF array_position(v_requested, NULL) IS NOT NULL OR '' = ANY(v_requested)
    OR cardinality(v_requested) <> jsonb_array_length(p_allocations) THEN RAISE EXCEPTION 'grl019_invalid_payload'; END IF;
  IF v_members IS NULL OR NOT (v_members ?& v_requested) THEN RAISE EXCEPTION 'grl019_contract_unavailable'; END IF;

  SELECT jsonb_object_agg(key, paid) INTO v_balances FROM (
    SELECT item->'contract'->>'key' AS key, sum((item->>'units')::numeric) AS paid
    FROM public.grl019_conciliacoes h CROSS JOIN LATERAL jsonb_array_elements(h.allocations) item
    WHERE h.reversed_at IS NULL AND h.allocations @> ANY(v_contains)
      AND item->'contract'->>'key' = ANY(v_requested)
    GROUP BY 1
  ) paid_per_key;

  FOR r IN SELECT a->>'key' AS k, a FROM jsonb_array_elements(p_allocations) a ORDER BY 1 LOOP
    SELECT * INTO c FROM public.grl019_contratos WHERE key = r.k;
    IF NOT FOUND OR c.snapshot IS NULL OR c.company_scope IS NULL THEN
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

    v_paid := coalesce((v_balances->>r.k)::numeric, 0);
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
