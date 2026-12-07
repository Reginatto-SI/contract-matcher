CREATE TABLE "grl019_vinculos_comerciais" (
	"contract_key" text NOT NULL,
	"company_scope" text NOT NULL,
	"shipment" text NOT NULL,
	"trading_ref" text NOT NULL,
	"clifor" text NOT NULL,
	"cnpj" text NOT NULL,
	"legal_name" text NOT NULL,
	"source_import_id" uuid NOT NULL,
	"verified" boolean NOT NULL,
	CONSTRAINT "grl019_vinculos_comerciais_pk" PRIMARY KEY("contract_key","company_scope","shipment","trading_ref","clifor","cnpj")
);
--> statement-breakpoint
ALTER TABLE "grl019_vinculos_comerciais" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "grl019_vinculos_comerciais" ADD CONSTRAINT "grl019_vinculos_comerciais_contract_key_grl019_contratos_key_fk" FOREIGN KEY ("contract_key") REFERENCES "public"."grl019_contratos"("key") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grl019_vinculos_comerciais" ADD CONSTRAINT "grl019_vinculos_comerciais_source_import_id_grl019_imports_id_fk" FOREIGN KEY ("source_import_id") REFERENCES "public"."grl019_imports"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "grl019_vinculos_comerciais_scope_document_idx" ON "grl019_vinculos_comerciais" USING btree ("company_scope","cnpj");--> statement-breakpoint
REVOKE ALL ON public.grl019_vinculos_comerciais FROM PUBLIC, anon, authenticated, service_role;
--> statement-breakpoint
CREATE FUNCTION grl019_private.valid_fiscal_document(raw text)
RETURNS text LANGUAGE plpgsql IMMUTABLE STRICT SET search_path = pg_catalog AS $$
DECLARE
  doc text;
  size int;
  digit int;
  position int;
  weight int;
  total int;
BEGIN
  IF raw !~ '^([0-9]{11}|[0-9]{14}|[0-9]{3}\.[0-9]{3}\.[0-9]{3}-[0-9]{2}|[0-9]{2}\.[0-9]{3}\.[0-9]{3}/[0-9]{4}-[0-9]{2})$'
    THEN RETURN NULL;
  END IF;
  doc := regexp_replace(raw, '[^0-9]', '', 'g');
  size := length(doc);
  IF doc = repeat(left(doc, 1), size) THEN RETURN NULL; END IF;
  FOR digit IN (size - 1)..size LOOP
    total := 0;
    FOR position IN 1..(digit - 1) LOOP
      weight := CASE WHEN size = 11 THEN digit + 1 - position ELSE 2 + ((digit - position - 1) % 8) END;
      total := total + substr(doc, position, 1)::int * weight;
    END LOOP;
    IF (CASE WHEN total % 11 < 2 THEN 0 ELSE 11 - total % 11 END) <> substr(doc, digit, 1)::int
      THEN RETURN NULL;
    END IF;
  END LOOP;
  RETURN doc;
END
$$;
--> statement-breakpoint
CREATE FUNCTION grl019_private.sicredi_payer(p_memo text)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog AS $$
DECLARE
  body text := grl019_private.norm(p_memo);
  fiscal_token constant text := '([0-9]{14}|[0-9]{11}|[0-9]{2}\.[0-9]{3}\.[0-9]{3}/[0-9]{4}-[0-9]{2}|[0-9]{3}\.[0-9]{3}\.[0-9]{3}-[0-9]{2})';
  parts text[];
  doc text;
BEGIN
  IF body ~ '^TED [0-9]{1,30} ([-–] )?' THEN
    body := regexp_replace(body, '^TED [0-9]{1,30} ([-–] )?', '');
  ELSIF body ~ '^RECEBIMENTO PIX *- *PIX_CRED ' THEN
    body := regexp_replace(body, '^RECEBIMENTO PIX *- *PIX_CRED ', '');
  ELSE
    RETURN jsonb_build_object('status', 'unidentified');
  END IF;
  parts := regexp_match(body, '^' || fiscal_token || ' ([-–] )?(.*[[:alpha:]].*)$');
  IF parts IS NULL THEN RETURN jsonb_build_object('status', 'unidentified'); END IF;
  IF parts[3] ~ ('(^|[^0-9])' || fiscal_token || '([^0-9]|$)') THEN
    RETURN jsonb_build_object('status', 'ambiguous');
  END IF;
  doc := grl019_private.valid_fiscal_document(parts[1]);
  IF length(doc) = 14 THEN RETURN jsonb_build_object('status', 'cnpj', 'cnpj', doc); END IF;
  RETURN jsonb_build_object('status', 'unidentified');
END
$$;
--> statement-breakpoint
CREATE FUNCTION grl019_private.collect_commercial_links(p_id uuid, p_report jsonb, p_keys jsonb)
RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  WITH shipments AS MATERIALIZED (
    SELECT grl019_private.number(exp->>'CONTRATO') AS shipment,
      grl019_private.number(exp->>'COD.EMPRESA') AS code,
      grl019_private.norm(exp->>'EMPRESA') AS company,
      grl019_private.norm(exp->>'COD.CLIFOR') AS clifor,
      grl019_private.norm(exp->>'NOME/RAZÃO SOCIAL') AS name,
      coalesce(grl019_private.valid_fiscal_document(btrim(exp->>'CPF/CNPJ')), '') AS document,
      grl019_private.number(exp->>'CONTRATO VINCULADO') AS linked,
      grl019_private.norm(exp->>'CLIFOR CONTR. VINCULADO') AS linked_party
    FROM jsonb_array_elements(p_report->'commercialShipments') exp
    WHERE grl019_private.norm(exp->>'TP FATURAMENTO') ~ '^EXPEDI[CÇ]'
  ), farmer_header AS (
    SELECT coalesce(col->>'key', col->>'label') AS key, ord::int - 1 AS pos
    FROM jsonb_array_elements(p_report->'columns') WITH ORDINALITY cols(col, ord)
    WHERE grl019_private.norm(col->>'label') = 'NOME/RAZÃO SOCIAL'
  ), receipts AS (
    SELECT c.key AS contract_key, c.company_scope, r.number, r.code, r.name,
      grl019_private.number(r.linked) AS shipment, grl019_private.norm(c.trading) AS trading_ref,
      r.owner::jsonb->>0 AS farmer_code, r.owner::jsonb->>1 AS farmer_doc,
      grl019_private.norm(CASE WHEN p_report->>'originalEncoding' = 'columns'
        THEN p_report->'contratos'->(r.pos::int - 1)->'original'->>header.pos
        ELSE p_report->'contratos'->(r.pos::int - 1)->'original'->>header.key END) AS farmer_name
    FROM grl019_private.source_contracts_v6(p_report) r
    JOIN LATERAL jsonb_each_text(p_keys) member ON member.value::int + 1 = r.pos
    JOIN public.grl019_contratos c ON c.key = member.key AND c.source_import_id = p_id
    LEFT JOIN farmer_header header ON true
    WHERE r.code <> '' AND c.company_scope = 'code:' || r.code
      AND char_length(r.linked) BETWEEN 1 AND 120 AND char_length(c.trading) BETWEEN 1 AND 300
  ), pairs AS (
    SELECT r.contract_key, r.company_scope, r.shipment, r.trading_ref,
      CASE WHEN char_length(e.clifor) <= 100 THEN e.clifor ELSE '' END AS clifor,
      CASE WHEN char_length(e.name) <= 300 THEN e.name ELSE '' END AS name,
      CASE WHEN length(e.document) = 14 AND e.document <> r.farmer_doc THEN e.document ELSE '' END AS cnpj,
      count(*) OVER (PARTITION BY r.contract_key) = 1
        AND e.code = r.code AND char_length(e.clifor) <= 100 AND char_length(e.name) <= 300
        AND e.clifor !~ '^([-—–]+|0*)$' AND e.name <> ''
        AND r.trading_ref IN (e.name, e.clifor, e.clifor || ' - ' || e.name)
        AND e.linked = r.number AND e.linked_party <> ''
        AND e.linked_party IN (r.farmer_code, r.farmer_name, r.farmer_code || ' - ' || r.farmer_name)
        AS matches
    FROM receipts r JOIN shipments e ON e.shipment = r.shipment
      AND CASE WHEN e.code <> '' AND r.code <> '' THEN e.code = r.code ELSE r.name <> '' AND r.name = e.company END
    -- Linhas de código ausente no mesmo nome contam na cardinalidade, sem provar escopo.
    WHERE r.shipment !~ '^([-—–]+|0*)$'
  ), observations AS (
    SELECT DISTINCT ON (p.contract_key, p.clifor, p.cnpj)
      p.contract_key, p.company_scope, p.shipment, p.trading_ref, p.clifor, p.cnpj, p.name,
      p.matches AND p.cnpj <> '' AS verified
    FROM pairs p
    ORDER BY p.contract_key, p.clifor, p.cnpj, p.name
  ), removed_placeholders AS (
    DELETE FROM public.grl019_vinculos_comerciais old USING observations new
    WHERE new.verified AND old.contract_key = new.contract_key AND old.company_scope = new.company_scope
      AND old.shipment = new.shipment AND old.trading_ref = new.trading_ref AND (old.clifor = '' OR old.cnpj = '')
  )
  INSERT INTO public.grl019_vinculos_comerciais AS stored
    (contract_key, company_scope, shipment, trading_ref, clifor, cnpj, legal_name, source_import_id, verified)
  SELECT contract_key, company_scope, shipment, trading_ref, clifor, cnpj, name, p_id, verified FROM observations
  ON CONFLICT ON CONSTRAINT grl019_vinculos_comerciais_pk
    DO UPDATE SET verified = excluded.verified, source_import_id = excluded.source_import_id
    WHERE stored.verified IS DISTINCT FROM excluded.verified;
END
$$;
--> statement-breakpoint
ALTER FUNCTION public.grl019_registrar_importacao(uuid, text, int, int, int, text, uuid, text)
  RENAME TO register_catalog_v7;
--> statement-breakpoint
ALTER FUNCTION public.register_catalog_v7(uuid, text, int, int, int, text, uuid, text)
  SET SCHEMA grl019_private;
--> statement-breakpoint
REVOKE ALL ON FUNCTION grl019_private.register_catalog_v7(uuid, text, int, int, int, text, uuid, text)
  FROM PUBLIC, anon, authenticated, service_role;
--> statement-breakpoint
CREATE FUNCTION public.grl019_registrar_importacao(
  p_id uuid, p_arquivo text, p_total int, p_recebimentos int, p_expedicoes int, p_report text, p_previous_import_id uuid, p_revision text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  report jsonb;
  commercial jsonb;
  saved jsonb;
  catalog_report text := p_report;
  already_saved boolean;
BEGIN
  PERFORM grl019_private.ofx_require_write_access();
  report := p_report::jsonb;
  commercial := report->'commercialShipments';
  IF commercial IS NOT NULL THEN
    IF jsonb_typeof(commercial) <> 'array' OR jsonb_array_length(commercial) > p_expedicoes THEN
      RAISE EXCEPTION 'grl019_invalid_import';
    END IF;
    IF EXISTS (
      SELECT 1 FROM jsonb_array_elements(commercial) exp
      WHERE jsonb_typeof(exp) <> 'object' OR grl019_private.norm(exp->>'TP FATURAMENTO') !~ '^EXPEDI[CÇ]'
    ) THEN RAISE EXCEPTION 'grl019_invalid_import'; END IF;
    -- O recibo da importação inclui a projeção no hash. A planilha persistida continua contendo só recebimentos.
    catalog_report := ((report - 'commercialShipments') || jsonb_build_object('commercialSourceHash',
      encode(sha256(convert_to(commercial::text, 'UTF8')), 'hex')))::text;
  END IF;
  SELECT EXISTS (SELECT 1 FROM public.grl019_imports WHERE id = p_id) INTO already_saved;
  saved := grl019_private.register_catalog_v7(
    p_id, p_arquivo, p_total, p_recebimentos, p_expedicoes, catalog_report, p_previous_import_id, p_revision);
  IF NOT already_saved AND commercial IS NOT NULL AND commercial <> '[]'::jsonb THEN
    PERFORM grl019_private.collect_commercial_links(p_id, report, saved->'keys');
  END IF;
  RETURN saved;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.grl019_ofx_payer(p_entry_id uuid, p_revision text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  bank_memo text;
  bank_scope text;
  payer jsonb;
BEGIN
  IF NOT public.grl019_is_team() THEN RAISE EXCEPTION 'grl019_forbidden'; END IF;
  IF p_revision IS DISTINCT FROM (SELECT data_revision::text FROM public.grl019_auth_state WHERE id = 1) THEN
    RAISE EXCEPTION 'grl019_history_changed';
  END IF;
  SELECT e.memo, a.company_scope INTO bank_memo, bank_scope
  FROM public.grl019_ofx_lancamentos e JOIN public.grl019_ofx_contas a ON a.id = e.account_id
  WHERE e.id = p_entry_id AND e.cents > 0 AND NOT e.non_grain AND e.review IS NULL
    AND grl019_private.ofx_association_review(a.company_scope) IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'grl019_ofx_unavailable'; END IF;
  payer := grl019_private.sicredi_payer(bank_memo);
  IF payer->>'status' <> 'cnpj' THEN RETURN payer; END IF;

  RETURN (
    WITH evidence AS MATERIALIZED (
      SELECT l.*, c.source_current
      FROM public.grl019_vinculos_comerciais l JOIN public.grl019_contratos c ON c.key = l.contract_key
      WHERE l.company_scope = bank_scope AND c.company_scope = l.company_scope
        AND l.trading_ref = grl019_private.norm(c.trading)
        AND l.shipment = grl019_private.number(c.snapshot->>'linkedContract')
    ), matched AS MATERIALIZED (
      SELECT * FROM evidence WHERE cnpj = payer->>'cnpj'
    )
    SELECT CASE
      WHEN NOT EXISTS (SELECT 1 FROM matched) THEN jsonb_build_object('status', 'unidentified')
      WHEN (SELECT count(DISTINCT clifor) FROM matched) <> 1 OR EXISTS (
        SELECT 1 FROM evidence other WHERE EXISTS (
          SELECT 1 FROM matched m WHERE (m.clifor <> '' AND m.clifor = other.clifor)
            OR m.shipment = other.shipment OR m.contract_key = other.contract_key
        ) AND (NOT other.verified OR other.cnpj <> payer->>'cnpj')
      ) THEN jsonb_build_object('status', 'ambiguous')
      ELSE (SELECT jsonb_build_object('status', 'identified', 'clifor', min(clifor), 'name', min(legal_name),
        'contractKeys', coalesce(jsonb_agg(DISTINCT contract_key) FILTER (WHERE source_current), '[]'::jsonb)) FROM matched)
    END
  );
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION grl019_private.valid_fiscal_document(text), grl019_private.sicredi_payer(text),
  grl019_private.collect_commercial_links(uuid, jsonb, jsonb),
  public.grl019_registrar_importacao(uuid, text, int, int, int, text, uuid, text),
  public.grl019_ofx_payer(uuid, text) FROM PUBLIC, anon, authenticated, service_role;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.grl019_registrar_importacao(uuid, text, int, int, int, text, uuid, text),
  public.grl019_ofx_payer(uuid, text) TO authenticated;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.grl019_data_revision()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF NOT public.grl019_is_team() THEN RAISE EXCEPTION 'grl019_forbidden'; END IF;
  RETURN jsonb_build_object(
    'catalogVersion', 8,
    'revision', (SELECT data_revision::text FROM public.grl019_auth_state WHERE id = 1),
    'importId', (SELECT id FROM public.grl019_imports WHERE report IS NOT NULL ORDER BY imported_at DESC, id DESC LIMIT 1),
    'sessionId', auth.jwt()->>'session_id',
    'preferences', (SELECT columns FROM public.grl019_preferencias WHERE id = 'shared')
  );
END
$$;
--> statement-breakpoint
UPDATE public.grl019_auth_state SET data_revision = data_revision + 1 WHERE id = 1;
