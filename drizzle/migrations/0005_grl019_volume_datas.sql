-- Datas civis do ERP e do recebimento independem do fuso da sessão SQL.
CREATE FUNCTION grl019_private.civil_date(value jsonb, date_1904 boolean)
RETURNS text LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog AS $$
DECLARE
  raw text := btrim(value #>> '{}');
  parts text[];
  day_number numeric;
  result date;
BEGIN
  IF jsonb_typeof(value) = 'number' THEN
    day_number := floor(raw::numeric);
    IF day_number < (CASE WHEN date_1904 THEN 0 ELSE 1 END) OR day_number >= 3000000
      OR (day_number = 60 AND NOT date_1904) THEN RETURN NULL; END IF;
    result := CASE WHEN date_1904 THEN date '1904-01-01'
      WHEN day_number < 60 THEN date '1899-12-31' ELSE date '1899-12-30' END + day_number::int;
  ELSE
    parts := regexp_match(raw, '^([1-9][0-9]{3})-([0-9]{2})-([0-9]{2})$');
    IF parts IS NOT NULL THEN
      result := make_date(parts[1]::int, parts[2]::int, parts[3]::int);
    ELSE
      parts := regexp_match(raw, '^([0-9]{1,2})/([0-9]{1,2})/([1-9][0-9]{3})$');
      IF parts IS NULL THEN RETURN NULL; END IF;
      result := make_date(parts[3]::int, parts[2]::int, parts[1]::int);
    END IF;
  END IF;
  IF extract(year FROM result) BETWEEN 1000 AND 9999 THEN RETURN to_char(result, 'YYYY-MM-DD'); END IF;
  RETURN NULL;
EXCEPTION WHEN datetime_field_overflow THEN
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE FUNCTION grl019_private.volume_decimal(value jsonb)
RETURNS text LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog AS $$
DECLARE
  raw text := btrim(value #>> '{}');
BEGIN
  IF jsonb_typeof(value) NOT IN ('string', 'number') THEN RETURN NULL; END IF;
  IF raw ~ '^[0-9]{1,3}(\.[0-9]{3})+,[0-9]+$' THEN raw := replace(raw, '.', ''); END IF;
  raw := replace(raw, ',', '.');
  IF raw !~ '^[0-9]{1,18}(\.[0-9]{1,18})?$' OR raw IS NULL THEN RETURN NULL; END IF;
  IF raw::numeric > 0 THEN RETURN trim_scale(raw::numeric)::text; END IF;
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE FUNCTION grl019_private.contract_terms(source_row jsonb, columns jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  WITH fields AS (
    SELECT grl019_private.norm(col->>'label') AS label,
      CASE WHEN jsonb_typeof(source_row->'original') = 'array' THEN source_row->'original'->(pos::int - 1)
        ELSE source_row->'original'->coalesce(col->>'key', col->>'label') END AS value,
      coalesce(col->'date1904' = 'true'::jsonb, false) AS date_1904
    FROM jsonb_array_elements(columns) WITH ORDINALITY AS headers(col, pos)
  ), unique_fields AS (
    SELECT label, (jsonb_agg(value)->0) AS value, bool_or(date_1904) AS date_1904
    FROM fields WHERE label IN ('PESO CONTRATADO', 'PREÇO UNIT. S/ICMS', 'DESC.ITEM', 'DATA EMISSÃO', 'DATA VENCTO', 'DATA PAGAMENTO')
    GROUP BY label HAVING count(*) = 1
  )
  SELECT jsonb_build_object(
    'weightKg', max(grl019_private.volume_decimal(value)) FILTER (WHERE label = 'PESO CONTRATADO'),
    'sackPrice', max(grl019_private.volume_decimal(value)) FILTER (WHERE label = 'PREÇO UNIT. S/ICMS'),
    'product', max(nullif(btrim(value #>> '{}'), '')) FILTER (WHERE label = 'DESC.ITEM'),
    'issuedOn', max(grl019_private.civil_date(value, date_1904)) FILTER (WHERE label = 'DATA EMISSÃO'),
    'dueOn', max(grl019_private.civil_date(value, date_1904)) FILTER (WHERE label = 'DATA VENCTO'),
    'erpPaidOn', max(grl019_private.civil_date(value, date_1904)) FILTER (WHERE label = 'DATA PAGAMENTO')
  ) FROM unique_fields
$$;
--> statement-breakpoint
-- Numerador e denominador inteiros mantêm a fração exata, inclusive para preços
-- por saca com dízima. O saldo é registrado no instante da confirmação.
CREATE FUNCTION grl019_private.allocation_volume(terms jsonb, currency text, cap bigint, units bigint,
  financial_balance numeric, previous jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog AS $$
DECLARE
  scale constant numeric := 1000000000000000000;
  unit_scale constant numeric := CASE WHEN currency = 'BRL' THEN 100 ELSE 1000000 END;
  weight numeric := (terms->>'weightKg')::numeric;
  price numeric := (terms->>'sackPrice')::numeric;
  denominator numeric;
  full_weight numeric;
  part numeric;
  settled numeric;
  remaining numeric;
  issue text;
BEGIN
  IF weight IS NULL OR price IS NULL THEN
    issue := 'basis';
  ELSIF div(weight * price * 100 + 30, 60) <> div(cap * 100, unit_scale) THEN
    issue := 'divergence';
  ELSE
    denominator := trunc(unit_scale * price * scale * scale);
    full_weight := trunc(weight * denominator);
    part := units * 60 * scale * scale;
    SELECT CASE WHEN bool_or(item->'terms' IS NOT NULL AND
        (item->'terms'->>'weightKg', item->'terms'->>'sackPrice') IS DISTINCT FROM (terms->>'weightKg', terms->>'sackPrice'))
        THEN 'changed'
      WHEN bool_or((item->'volume'->'kg'->>'denominator') IS DISTINCT FROM denominator::text) THEN 'history' END,
      coalesce(sum((item->'volume'->'kg'->>'numerator')::numeric), 0)
    INTO issue, settled FROM jsonb_array_elements(coalesce(previous, '[]'::jsonb)) AS history(item);
    IF issue IS NULL THEN
      IF units = financial_balance AND full_weight >= settled THEN part := full_weight - settled; END IF;
      remaining := full_weight - settled - part;
    END IF;
  END IF;
  RETURN jsonb_build_object('version', 1, 'issue', issue,
    'kg', CASE WHEN part IS NOT NULL THEN jsonb_build_object('numerator', trunc(part)::text, 'denominator', denominator::text) END,
    'balanceKg', CASE WHEN remaining IS NOT NULL THEN jsonb_build_object('numerator', trunc(remaining)::text, 'denominator', denominator::text) END);
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.grl019_confirmar(p_id text, p_received_cents bigint, p_allocations jsonb, p_import_id uuid, p_revision text, p_received_on text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_existing public.grl019_conciliacoes%ROWTYPE;
  v_latest_id uuid;
  c public.grl019_contratos%ROWTYPE;
  r record;
  v_hash text;
  v_company text;
  v_trading text;
  v_requested text[];
  v_contains jsonb[];
  v_balances jsonb;
  v_history jsonb;
  v_report jsonb;
  v_latest_columns jsonb;
  v_latest_keys jsonb;
  v_source jsonb;
  v_columns jsonb;
  v_position int;
  v_terms jsonb;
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
  IF p_received_on IS NULL OR p_received_on !~ '^[1-9][0-9]{3}-[0-9]{2}-[0-9]{2}$'
    OR grl019_private.civil_date(to_jsonb(p_received_on), false) IS DISTINCT FROM p_received_on THEN
    RAISE EXCEPTION 'grl019_invalid_received_date';
  END IF;
  IF jsonb_array_length(p_allocations) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'grl019_invalid_payload'; END IF;

  v_hash := encode(sha256(convert_to(jsonb_build_array(p_import_id, p_revision, p_received_cents, p_allocations, p_received_on)::text, 'UTF8')), 'hex');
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
  SELECT id, report::jsonb, report_columns, contract_keys INTO v_latest_id, v_report, v_latest_columns, v_latest_keys FROM public.grl019_imports
    WHERE report IS NOT NULL ORDER BY imported_at DESC, id DESC LIMIT 1;
  IF p_import_id IS NULL OR p_import_id IS DISTINCT FROM v_latest_id THEN RAISE EXCEPTION 'grl019_stale_import'; END IF;

  SELECT array_agg(key), array_agg(jsonb_build_array(jsonb_build_object('contract', jsonb_build_object('key', key))))
    INTO v_requested, v_contains
    FROM (SELECT DISTINCT a->>'key' AS key FROM jsonb_array_elements(p_allocations) a) requested;
  IF array_position(v_requested, NULL) IS NOT NULL OR '' = ANY(v_requested)
    OR cardinality(v_requested) <> jsonb_array_length(p_allocations) THEN RAISE EXCEPTION 'grl019_invalid_payload'; END IF;

  SELECT jsonb_object_agg(key, paid), jsonb_object_agg(key, parcels) INTO v_balances, v_history FROM (
    SELECT item->'contract'->>'key' AS key, sum((item->>'units')::numeric) AS paid, jsonb_agg(item) AS parcels
    FROM public.grl019_conciliacoes h CROSS JOIN LATERAL jsonb_array_elements(h.allocations) item
    WHERE h.reversed_at IS NULL AND h.allocations @> ANY(v_contains)
      AND item->'contract'->>'key' = ANY(v_requested)
    GROUP BY 1
  ) paid_per_key;

  FOR r IN SELECT a->>'key' AS k, a FROM jsonb_array_elements(p_allocations) a ORDER BY 1 LOOP
    SELECT * INTO c FROM public.grl019_contratos WHERE key = r.k;
    IF NOT FOUND OR NOT c.source_current OR c.snapshot IS NULL OR c.company_scope IS NULL THEN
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
    IF c.source_import_id = v_latest_id THEN
      v_position := (v_latest_keys->>c.key)::int;
      v_columns := v_latest_columns;
      v_source := v_report->'contratos'->v_position;
    ELSE
      SELECT report_columns INTO v_columns FROM public.grl019_imports WHERE id = c.source_import_id;
      v_source := c.source_row;
    END IF;
    v_terms := grl019_private.contract_terms(v_source, v_columns);
    v_sum := v_sum + v_brl;
    v_canonical := v_canonical || jsonb_build_array(jsonb_build_object(
      'contract', c.snapshot, 'brlCents', v_brl, 'units', v_units, 'ptaxMicros', v_ptax,
      'receivedOn', p_received_on, 'terms', v_terms,
      'volume', grl019_private.allocation_volume(v_terms, c.currency, c.negotiated_units, v_units, v_balance, v_history->r.k),
      'financialBalanceUnits', v_balance - v_units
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
REVOKE ALL ON FUNCTION public.grl019_confirmar(text, bigint, jsonb, uuid, text)
  FROM PUBLIC, anon, authenticated, service_role;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.grl019_confirmar(text, bigint, jsonb, uuid, text, text)
  FROM PUBLIC, anon, authenticated, service_role;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.grl019_confirmar(text, bigint, jsonb, uuid, text, text) TO authenticated;
--> statement-breakpoint
UPDATE public.grl019_auth_state SET data_revision = data_revision + 1 WHERE id = 1;
