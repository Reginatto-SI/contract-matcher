CREATE TABLE public.grl019_auth_state (
  id int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  version text,
  user_id uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON public.grl019_auth_state FROM anon, authenticated;
GRANT ALL ON public.grl019_auth_state TO service_role;
ALTER TABLE public.grl019_auth_state ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.grl019_login_attempts (
  id bigserial PRIMARY KEY,
  ip text NOT NULL,
  ok boolean NOT NULL,
  attempted_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX grl019_login_attempts_ip_idx ON public.grl019_login_attempts (ip, attempted_at DESC);
REVOKE ALL ON public.grl019_login_attempts FROM anon, authenticated;
GRANT ALL ON public.grl019_login_attempts TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.grl019_login_attempts_id_seq TO service_role;
ALTER TABLE public.grl019_login_attempts ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.grl019_is_team()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(
    (auth.jwt() ->> 'email') = 'equipe@jm-contratos.app'
    AND (auth.jwt() -> 'app_metadata' ->> 'pwv') IS NOT NULL
    AND (auth.jwt() -> 'app_metadata' ->> 'pwv') = (SELECT version FROM public.grl019_auth_state WHERE id = 1),
    false)
$$;
REVOKE EXECUTE ON FUNCTION public.grl019_is_team() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.grl019_is_team() TO authenticated, service_role;

CREATE TABLE public.grl019_imports (
  id uuid PRIMARY KEY,
  arquivo text NOT NULL,
  imported_at timestamptz NOT NULL DEFAULT now(),
  total_arquivo int NOT NULL DEFAULT 0,
  recebimentos int NOT NULL DEFAULT 0,
  expedicoes int NOT NULL DEFAULT 0,
  report text
);
CREATE INDEX grl019_imports_imported_idx ON public.grl019_imports (imported_at DESC);
REVOKE ALL ON public.grl019_imports FROM anon, authenticated;
GRANT SELECT ON public.grl019_imports TO authenticated;
GRANT ALL ON public.grl019_imports TO service_role;
ALTER TABLE public.grl019_imports ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Equipe le importacoes" ON public.grl019_imports FOR SELECT TO authenticated
  USING ((SELECT public.grl019_is_team()));

CREATE TABLE public.grl019_contratos (
  key text PRIMARY KEY,
  contract text NOT NULL,
  company text NOT NULL DEFAULT '',
  currency text NOT NULL CHECK (currency IN ('BRL', 'USD')),
  negotiated_units bigint NOT NULL CHECK (negotiated_units > 0),
  trading text,
  import_id uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX grl019_contratos_import_idx ON public.grl019_contratos (import_id);
REVOKE ALL ON public.grl019_contratos FROM anon, authenticated;
GRANT SELECT ON public.grl019_contratos TO authenticated;
GRANT ALL ON public.grl019_contratos TO service_role;
ALTER TABLE public.grl019_contratos ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Equipe le contratos" ON public.grl019_contratos FOR SELECT TO authenticated
  USING ((SELECT public.grl019_is_team()));

CREATE TABLE public.grl019_preferencias (
  id text PRIMARY KEY DEFAULT 'shared' CHECK (id = 'shared'),
  columns jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(columns) = 'array'),
  updated_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON public.grl019_preferencias FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.grl019_preferencias TO authenticated;
GRANT ALL ON public.grl019_preferencias TO service_role;
ALTER TABLE public.grl019_preferencias ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Equipe le preferencias" ON public.grl019_preferencias FOR SELECT TO authenticated
  USING ((SELECT public.grl019_is_team()));
CREATE POLICY "Equipe cria preferencias" ON public.grl019_preferencias FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.grl019_is_team()));
CREATE POLICY "Equipe altera preferencias" ON public.grl019_preferencias FOR UPDATE TO authenticated
  USING ((SELECT public.grl019_is_team())) WITH CHECK ((SELECT public.grl019_is_team()));

ALTER TABLE public.grl019_conciliacoes ADD COLUMN reversed_at timestamptz;
REVOKE ALL ON public.grl019_conciliacoes FROM anon, authenticated;
GRANT SELECT ON public.grl019_conciliacoes TO authenticated;
DROP POLICY IF EXISTS "Equipe le conciliacoes" ON public.grl019_conciliacoes;
DROP POLICY IF EXISTS "Equipe registra conciliacoes" ON public.grl019_conciliacoes;
CREATE POLICY "Equipe le conciliacoes" ON public.grl019_conciliacoes FOR SELECT TO authenticated
  USING ((SELECT public.grl019_is_team()));

CREATE OR REPLACE FUNCTION public.grl019_session_ok()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.grl019_is_team()
$$;

CREATE OR REPLACE FUNCTION public.grl019_registrar_importacao(
  p_id uuid, p_arquivo text, p_total int, p_recebimentos int, p_expedicoes int, p_report text, p_contratos jsonb)
RETURNS timestamptz LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_at timestamptz;
BEGIN
  IF NOT public.grl019_is_team() THEN RAISE EXCEPTION 'grl019_forbidden'; END IF;
  SELECT imported_at INTO v_at FROM grl019_imports WHERE id = p_id;
  IF FOUND THEN RETURN v_at; END IF;
  IF jsonb_typeof(p_contratos) <> 'array' OR length(coalesce(p_report, '')) = 0 THEN RAISE EXCEPTION 'grl019_invalid_import'; END IF;
  INSERT INTO grl019_imports (id, arquivo, total_arquivo, recebimentos, expedicoes, report)
    VALUES (p_id, left(p_arquivo, 300), p_total, p_recebimentos, p_expedicoes, p_report) RETURNING imported_at INTO v_at;
  UPDATE grl019_imports SET report = NULL WHERE id <> p_id AND report IS NOT NULL;
  INSERT INTO grl019_contratos (key, contract, company, currency, negotiated_units, trading, import_id, updated_at)
  SELECT c->>'key', c->>'contract', coalesce(c->>'company', ''), c->>'currency', (c->>'negotiatedUnits')::bigint,
         nullif(c->>'trading', ''), p_id, now()
    FROM jsonb_array_elements(p_contratos) c
  ON CONFLICT (key) DO UPDATE SET contract = excluded.contract, company = excluded.company, currency = excluded.currency,
    negotiated_units = excluded.negotiated_units, trading = excluded.trading, import_id = excluded.import_id, updated_at = now();
  RETURN v_at;
END $$;

CREATE OR REPLACE FUNCTION public.grl019_confirmar(p_id text, p_received_cents bigint, p_allocations jsonb)
RETURNS timestamptz LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_existing grl019_conciliacoes%ROWTYPE;
  r record;
  c grl019_contratos%ROWTYPE;
  v_trading text;
  v_sum bigint := 0;
  v_paid bigint;
  v_units bigint; v_brl bigint; v_ptax bigint;
  v_prev text := NULL;
  v_at timestamptz;
BEGIN
  IF NOT public.grl019_is_team() THEN RAISE EXCEPTION 'grl019_forbidden'; END IF;
  SELECT * INTO v_existing FROM grl019_conciliacoes WHERE id = p_id;
  IF FOUND THEN
    IF v_existing.received_cents = p_received_cents AND v_existing.allocations = p_allocations THEN RETURN v_existing.confirmed_at; END IF;
    RAISE EXCEPTION 'grl019_id_conflict';
  END IF;
  IF p_id IS NULL OR length(p_id) < 8 OR p_received_cents IS NULL OR p_received_cents <= 0
     OR jsonb_typeof(p_allocations) <> 'array' OR jsonb_array_length(p_allocations) = 0 OR jsonb_array_length(p_allocations) > 500 THEN
    RAISE EXCEPTION 'grl019_invalid_payload';
  END IF;
  -- Ordem fixa de bloqueio evita deadlock entre confirmações simultâneas.
  FOR r IN SELECT a->'contract'->>'key' AS k, a FROM jsonb_array_elements(p_allocations) a ORDER BY 1 LOOP
    IF r.k IS NULL OR r.k = v_prev THEN RAISE EXCEPTION 'grl019_invalid_payload'; END IF;
    v_prev := r.k;
    SELECT * INTO c FROM grl019_contratos WHERE key = r.k FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'grl019_contract_not_found'; END IF;
    IF (r.a->'contract'->>'currency') IS DISTINCT FROM c.currency THEN RAISE EXCEPTION 'grl019_currency_mismatch'; END IF;
    IF c.trading IS NULL OR (v_trading IS NOT NULL AND c.trading <> v_trading) THEN RAISE EXCEPTION 'grl019_trading_mismatch'; END IF;
    v_trading := c.trading;
    v_units := (r.a->>'units')::bigint;
    v_brl := (r.a->>'brlCents')::bigint;
    v_ptax := nullif(r.a->>'ptaxMicros', '')::bigint;
    IF v_units IS NULL OR v_units <= 0 OR v_brl IS NULL OR v_brl <= 0 THEN RAISE EXCEPTION 'grl019_invalid_amount'; END IF;
    IF c.currency = 'BRL' THEN
      IF v_ptax IS NOT NULL OR v_brl <> v_units THEN RAISE EXCEPTION 'grl019_invalid_amount'; END IF;
    ELSE
      IF v_ptax IS NULL OR v_ptax <= 0 THEN RAISE EXCEPTION 'grl019_invalid_ptax'; END IF;
      IF v_brl <> round(v_units::numeric * v_ptax / 10000000000)
         AND v_units <> round(v_brl::numeric * 10000000000 / v_ptax) THEN
        RAISE EXCEPTION 'grl019_conversion_mismatch';
      END IF;
    END IF;
    SELECT coalesce(sum((x->>'units')::bigint), 0) INTO v_paid
      FROM grl019_conciliacoes h, jsonb_array_elements(h.allocations) x
     WHERE h.reversed_at IS NULL AND x->'contract'->>'key' = r.k;
    IF v_paid + v_units > c.negotiated_units THEN RAISE EXCEPTION 'grl019_insufficient_balance'; END IF;
    v_sum := v_sum + v_brl;
  END LOOP;
  IF v_sum <> p_received_cents THEN RAISE EXCEPTION 'grl019_total_mismatch'; END IF;
  INSERT INTO grl019_conciliacoes (id, received_cents, allocations) VALUES (p_id, p_received_cents, p_allocations)
    RETURNING confirmed_at INTO v_at;
  RETURN v_at;
END $$;

CREATE OR REPLACE FUNCTION public.grl019_estornar(p_id text)
RETURNS timestamptz LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_at timestamptz;
BEGIN
  IF NOT public.grl019_is_team() THEN RAISE EXCEPTION 'grl019_forbidden'; END IF;
  UPDATE grl019_conciliacoes SET reversed_at = now() WHERE id = p_id AND reversed_at IS NULL RETURNING reversed_at INTO v_at;
  IF v_at IS NULL THEN
    IF EXISTS (SELECT 1 FROM grl019_conciliacoes WHERE id = p_id) THEN RAISE EXCEPTION 'grl019_already_reversed'; END IF;
    RAISE EXCEPTION 'grl019_not_found';
  END IF;
  RETURN v_at;
END $$;

REVOKE EXECUTE ON FUNCTION public.grl019_session_ok() FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.grl019_registrar_importacao(uuid, text, int, int, int, text, jsonb) FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.grl019_confirmar(text, bigint, jsonb) FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.grl019_estornar(text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.grl019_session_ok() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.grl019_registrar_importacao(uuid, text, int, int, int, text, jsonb) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.grl019_confirmar(text, bigint, jsonb) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.grl019_estornar(text) TO authenticated, service_role;