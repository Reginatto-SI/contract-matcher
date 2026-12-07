CREATE TABLE "grl019_pendencias" (
	"key" text PRIMARY KEY NOT NULL,
	"contract_number" text NOT NULL,
	"company_code" text NOT NULL,
	"company_name" text NOT NULL,
	"source_import_id" uuid NOT NULL,
	"source_position" integer NOT NULL,
	"source_row" jsonb,
	"reason" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "grl019_pendencias" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE INDEX "grl019_pendencias_source_idx" ON "grl019_pendencias" USING btree ("source_import_id");--> statement-breakpoint
CREATE INDEX "grl019_pendencias_number_idx" ON "grl019_pendencias" USING btree ("contract_number");--> statement-breakpoint
CREATE POLICY "Equipe le pendencias" ON "grl019_pendencias" AS PERMISSIVE FOR SELECT TO "authenticated" USING ((select public.grl019_is_team()));
--> statement-breakpoint
REVOKE ALL ON public.grl019_pendencias FROM PUBLIC, anon, authenticated, service_role;
--> statement-breakpoint
GRANT SELECT ON public.grl019_pendencias TO authenticated;
--> statement-breakpoint
CREATE FUNCTION grl019_private.collect_pending(p_id uuid, p_report jsonb, p_keys jsonb)
RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  -- Uma linha aprovada regulariza apenas pendências com identidade compatível.
  DELETE FROM public.grl019_pendencias pending
  USING public.grl019_contratos approved
  WHERE approved.source_import_id = p_id AND p_keys ? approved.key
    AND pending.contract_number = grl019_private.number(approved.contract)
    AND grl019_private.same_company(pending.company_code, pending.company_name,
      approved.snapshot->>'companyCode', grl019_private.norm(approved.company))
    AND (
      (pending.company_code <> '' AND pending.company_code = approved.snapshot->>'companyCode')
      OR NOT EXISTS (
        SELECT 1 FROM public.grl019_contratos peer
        WHERE peer.key <> approved.key AND grl019_private.norm(peer.company) = pending.company_name
          AND grl019_private.number(peer.contract) = pending.contract_number
      ) AND (
        SELECT count(DISTINCT scopes.code) <= 1
        FROM (
          SELECT peer.company_code AS code FROM public.grl019_pendencias peer
          WHERE peer.company_name = pending.company_name AND peer.contract_number = pending.contract_number
          UNION ALL SELECT approved.snapshot->>'companyCode'
        ) scopes WHERE scopes.code <> ''
      )
    );

  -- Cada identidade pendente conserva uma linha representativa da extração mais recente.
  -- Enquanto o arquivo está vigente, a posição aponta diretamente para o relatório.
  WITH input AS MATERIALIZED (
    SELECT s.*,
      count(*) OVER (PARTITION BY s.number, s.code) AS same_code,
      count(*) OVER (PARTITION BY s.number, s.name) AS same_name,
      count(*) FILTER (WHERE s.code = '') OVER (PARTITION BY s.number, s.name) AS missing_code,
      CASE WHEN s.number = '' OR (s.code = '' AND s.name = '') THEN
        jsonb_build_array('unknown', s.number,
          encode(sha256(convert_to((p_report->'contratos'->(s.pos::int - 1))::text, 'UTF8')), 'hex'))::text
      WHEN s.code <> '' THEN jsonb_build_array('code', s.code, s.number)::text
      ELSE jsonb_build_array('name', s.name, s.number)::text END AS identity
    FROM grl019_private.source_contracts_v6(p_report) s
  ), approved_positions AS (
    SELECT value::int + 1 AS pos FROM jsonb_each_text(p_keys)
  ), rejected AS (
    SELECT DISTINCT ON (i.identity) i.*,
      CASE
        WHEN i.number = '' OR (i.code = '' AND i.name = '') THEN 'identity'
        WHEN (i.code <> '' AND (i.same_code > 1 OR (i.name <> '' AND i.missing_code > 0)))
          OR (i.code = '' AND i.name <> '' AND i.same_name > 1) THEN 'duplicate'
        WHEN grl019_private.norm(i.trading) ~ '^([-—–]+|0*)$' THEN 'trading'
        WHEN i.currency IS NULL THEN 'currency'
        WHEN i.cents IS NULL OR i.cents <= 0
          OR i.cents > CASE WHEN i.currency = 'USD' THEN 900719925474 ELSE 9007199254740991 END THEN 'amount'
        ELSE 'conflict'
      END AS reason
    FROM input i WHERE NOT EXISTS (SELECT 1 FROM approved_positions approved WHERE approved.pos = i.pos)
    ORDER BY i.identity, i.pos
  )
  INSERT INTO public.grl019_pendencias (key, contract_number, company_code, company_name, source_import_id, source_position, reason)
  SELECT 'pending:' || identity, number, code, name, p_id, pos - 1, reason FROM rejected
  ON CONFLICT (key) DO UPDATE SET company_name = excluded.company_name, source_import_id = excluded.source_import_id,
    source_position = excluded.source_position, source_row = NULL, reason = excluded.reason;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION grl019_private.collect_pending(uuid, jsonb, jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
--> statement-breakpoint
ALTER FUNCTION public.grl019_registrar_importacao(uuid, text, int, int, int, text, uuid, text)
  SET SCHEMA grl019_private;
--> statement-breakpoint
REVOKE ALL ON FUNCTION grl019_private.grl019_registrar_importacao(uuid, text, int, int, int, text, uuid, text)
  FROM PUBLIC, anon, authenticated, service_role;
--> statement-breakpoint
CREATE FUNCTION public.grl019_registrar_importacao(
  p_id uuid, p_arquivo text, p_total int, p_recebimentos int, p_expedicoes int, p_report text, p_previous_import_id uuid, p_revision text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_latest_id uuid;
  v_latest_report text;
  v_report jsonb;
  v_saved jsonb;
  v_references jsonb;
BEGIN
  PERFORM pg_advisory_xact_lock(19019, 1);
  IF NOT public.grl019_is_team() THEN RAISE EXCEPTION 'grl019_forbidden'; END IF;
  SELECT id, report INTO v_latest_id, v_latest_report FROM public.grl019_imports
    WHERE report IS NOT NULL ORDER BY imported_at DESC, id DESC LIMIT 1;
  IF v_latest_id = p_id THEN
    RETURN grl019_private.grl019_registrar_importacao(
      p_id, p_arquivo, p_total, p_recebimentos, p_expedicoes, p_report, p_previous_import_id, p_revision);
  END IF;

  v_report := p_report::jsonb;
  IF jsonb_typeof(v_report->'columns') = 'array' AND NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(v_report->'columns') col
    WHERE grl019_private.norm(col->>'label') = 'CONTRATO CLIENTE'
  ) THEN
    -- Captura exclusivamente referências do cadastro oficial. O mapa aprovado decide
    -- quais chaves podem recebê-las de volta após as validações da 0003.
    SELECT jsonb_object_agg(key, snapshot->>'clientContract') INTO v_references
    FROM public.grl019_contratos WHERE coalesce(snapshot->>'clientContract', '') <> '';
  END IF;
  v_saved := grl019_private.grl019_registrar_importacao(
    p_id, p_arquivo, p_total, p_recebimentos, p_expedicoes, p_report, p_previous_import_id, p_revision);
  IF v_references IS NOT NULL THEN
    UPDATE public.grl019_contratos c SET snapshot =
      c.snapshot || jsonb_build_object('clientContract', v_references->>c.key, 'clientContractCarried', true)
    WHERE c.source_import_id = p_id AND (v_saved->'keys') ? c.key AND v_references ? c.key;
  END IF;

  PERFORM grl019_private.collect_pending(p_id, v_report, v_saved->'keys');
  IF EXISTS (SELECT 1 FROM public.grl019_pendencias WHERE source_import_id = v_latest_id AND source_row IS NULL) THEN
    v_report := v_latest_report::jsonb;
    UPDATE public.grl019_pendencias SET source_row = v_report->'contratos'->source_position
    WHERE source_import_id = v_latest_id AND source_row IS NULL;
  END IF;
  RETURN v_saved;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.grl019_registrar_importacao(uuid, text, int, int, int, text, uuid, text)
  FROM PUBLIC, anon, authenticated, service_role;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.grl019_registrar_importacao(uuid, text, int, int, int, text, uuid, text) TO authenticated;
--> statement-breakpoint
-- Completa snapshots legados apenas onde a referência existe na própria linha aprovada.
WITH latest AS MATERIALIZED (
  SELECT id, report::jsonb AS report, contract_keys FROM public.grl019_imports
  WHERE report IS NOT NULL AND contract_keys IS NOT NULL
), verified AS (
  SELECT latest.id, member.key, source.client_contract FROM latest
  CROSS JOIN LATERAL grl019_private.source_contracts_v6(latest.report) source
  JOIN LATERAL jsonb_each_text(latest.contract_keys) member ON member.value::int + 1 = source.pos
  WHERE source.client_contract <> ''
)
UPDATE public.grl019_contratos c SET snapshot = c.snapshot || jsonb_build_object('clientContract', verified.client_contract)
FROM verified WHERE c.key = verified.key AND c.source_import_id = verified.id AND NOT (c.snapshot ? 'clientContract');
--> statement-breakpoint
-- Preserva as pendências que ainda têm evidência no relatório vigente da 0003.
SELECT grl019_private.collect_pending(id, report::jsonb, contract_keys)
FROM public.grl019_imports WHERE report IS NOT NULL AND contract_keys IS NOT NULL;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.grl019_catalog_page(p_after text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog AS $$
BEGIN
  IF NOT public.grl019_is_team() THEN RAISE EXCEPTION 'grl019_forbidden'; END IF;
  RETURN (
    WITH page AS MATERIALIZED (
      SELECT * FROM (
        (SELECT c.key, c.source_import_id, c.source_row, c.source_current, c.updated_at,
          c.snapshot->>'companyCode' AS company_code, c.snapshot->>'clientContract' AS client_contract,
          c.snapshot->'clientContractCarried' AS client_contract_carried, NULL::int AS source_position, NULL::text AS reason
        FROM public.grl019_contratos c
        WHERE c.source_import_id IS NOT NULL AND c.key > p_after ORDER BY c.key LIMIT 200)
        UNION ALL
        (SELECT p.key, p.source_import_id, p.source_row, false, NULL, p.company_code,
          NULL, NULL, p.source_position, p.reason
        FROM public.grl019_pendencias p WHERE p.key > p_after ORDER BY p.key LIMIT 200)
      ) entries ORDER BY key LIMIT 200
    ), sources AS (
      SELECT i.id, i.arquivo, i.imported_at, i.report_columns
      FROM public.grl019_imports i JOIN (SELECT DISTINCT source_import_id FROM page) ids ON i.id = ids.source_import_id
    )
    SELECT jsonb_build_object('rows', coalesce((SELECT jsonb_agg(to_jsonb(page) ORDER BY key) FROM page), '[]'::jsonb),
      'sources', coalesce((SELECT jsonb_object_agg(id, to_jsonb(sources)) FROM sources), '{}'::jsonb))
  );
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.grl019_data_revision()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF NOT public.grl019_is_team() THEN RAISE EXCEPTION 'grl019_forbidden'; END IF;
  RETURN jsonb_build_object(
    'catalogVersion', 7,
    'revision', (SELECT data_revision::text FROM public.grl019_auth_state WHERE id = 1),
    'importId', (SELECT id FROM public.grl019_imports WHERE report IS NOT NULL ORDER BY imported_at DESC, id DESC LIMIT 1),
    'sessionId', auth.jwt()->>'session_id',
    'preferences', (SELECT columns FROM public.grl019_preferencias WHERE id = 'shared')
  );
END
$$;
--> statement-breakpoint
UPDATE public.grl019_auth_state SET data_revision = data_revision + 1 WHERE id = 1;
