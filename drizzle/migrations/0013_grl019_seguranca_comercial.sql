CREATE TABLE "grl019_ofx_validacoes_comerciais" (
	"entry_id" uuid NOT NULL,
	"company_scope" text NOT NULL,
	"payer_cnpj" text NOT NULL,
	"contractor_cnpj" text NOT NULL,
	"clifor" text NOT NULL,
	"trading_ref" text NOT NULL,
	"origin" text NOT NULL,
	"validated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"review" boolean DEFAULT false NOT NULL,
	CONSTRAINT "grl019_ofx_validacoes_comerciais_pk" PRIMARY KEY("entry_id","payer_cnpj","contractor_cnpj","clifor","trading_ref"),
	CONSTRAINT "grl019_ofx_validacoes_comerciais_origin" CHECK ("grl019_ofx_validacoes_comerciais"."origin" in ('memo', 'comprovante')),
	CONSTRAINT "grl019_ofx_validacoes_comerciais_root" CHECK ("grl019_ofx_validacoes_comerciais"."payer_cnpj" ~ '^[0-9]{14}$' and "grl019_ofx_validacoes_comerciais"."contractor_cnpj" ~ '^[0-9]{14}$' and left("grl019_ofx_validacoes_comerciais"."payer_cnpj", 8) = left("grl019_ofx_validacoes_comerciais"."contractor_cnpj", 8))
);
--> statement-breakpoint
ALTER TABLE "grl019_ofx_validacoes_comerciais" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "grl019_ofx_validacoes_comerciais" ADD CONSTRAINT "grl019_validacoes_lancamento_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."grl019_ofx_lancamentos"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "grl019_ofx_validacoes_comerciais_active_entry" ON "grl019_ofx_validacoes_comerciais" USING btree ("entry_id") WHERE not "grl019_ofx_validacoes_comerciais"."review";--> statement-breakpoint
CREATE INDEX "grl019_ofx_validacoes_comerciais_scope_payer" ON "grl019_ofx_validacoes_comerciais" USING btree ("company_scope","payer_cnpj");--> statement-breakpoint
REVOKE ALL ON public.grl019_ofx_validacoes_comerciais FROM PUBLIC, anon, authenticated, service_role;
--> statement-breakpoint
CREATE FUNCTION grl019_private.commercial_targets(p_scope text, p_document text)
RETURNS TABLE (cnpj text, clifor text, trading_ref text, name text, contract_keys jsonb, linkable_shipments jsonb, conflict boolean)
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  WITH evidence AS MATERIALIZED (
    SELECT l.*, c.source_current, (
      c.company_scope IS NOT DISTINCT FROM l.company_scope
      AND grl019_private.norm(c.trading) = l.trading_ref
      AND grl019_private.number(c.snapshot->>'linkedContract') = l.shipment
    ) AS anchored, EXISTS (
      SELECT 1 FROM public.grl019_pendencias p
      WHERE 'code:' || p.company_code = l.company_scope
        AND p.contract_number = grl019_private.number(c.contract) AND p.reason IN ('conflict', 'duplicate')
    ) AS catalog_conflict
    FROM public.grl019_vinculos_comerciais l JOIN public.grl019_contratos c ON c.key = l.contract_key
    WHERE l.company_scope = p_scope
  ), matched AS MATERIALIZED (
    SELECT * FROM evidence WHERE starts_with(cnpj, left(p_document, 8))
  ), identities AS (
    SELECT m.cnpj, m.clifor, m.trading_ref, min(m.legal_name) FILTER (WHERE m.anchored AND m.verified) AS name,
      coalesce(jsonb_agg(DISTINCT m.contract_key) FILTER (WHERE m.anchored AND m.verified AND m.source_current), '[]'::jsonb) AS contract_keys,
      coalesce(jsonb_object_agg(m.contract_key, m.shipment) FILTER (WHERE m.anchored AND m.verified), '{}'::jsonb) AS linkable_shipments,
      bool_or(m.catalog_conflict OR (m.verified AND NOT m.anchored AND NOT EXISTS (
        SELECT 1 FROM matched replacement WHERE replacement.anchored AND replacement.verified
          AND (replacement.contract_key, replacement.cnpj, replacement.clifor, replacement.trading_ref)
            = (m.contract_key, m.cnpj, m.clifor, m.trading_ref)
      ))) AS contradicted
    FROM matched m GROUP BY m.cnpj, m.clifor, m.trading_ref
  )
  SELECT i.cnpj, i.clifor, i.trading_ref, i.name, i.contract_keys, i.linkable_shipments,
    i.contradicted OR i.linkable_shipments = '{}'::jsonb OR EXISTS (
      SELECT 1 FROM matched m JOIN evidence other ON other.anchored AND (
        other.cnpj = m.cnpj OR (m.clifor <> '' AND other.clifor = m.clifor)
        OR other.shipment = m.shipment OR other.contract_key = m.contract_key
      )
      WHERE m.anchored AND (m.cnpj, m.clifor, m.trading_ref) = (i.cnpj, i.clifor, i.trading_ref)
        AND (NOT other.verified OR (other.cnpj, other.clifor, other.trading_ref) <> (i.cnpj, i.clifor, i.trading_ref))
    )
  FROM identities i
$$;
--> statement-breakpoint
-- O documento do comprovante só supre uma descrição sem documento fiscal reconhecível.
CREATE FUNCTION grl019_private.ofx_commercial_document(p_memo text, p_document text)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog AS $$
DECLARE
  payer jsonb := grl019_private.sicredi_payer(p_memo);
  document text;
  body text;
BEGIN
  IF payer->>'status' = 'ambiguous' THEN RETURN payer; END IF;
  IF p_document IS NOT NULL THEN
    document := grl019_private.valid_fiscal_document(btrim(p_document));
    IF length(document) IS DISTINCT FROM 14 THEN RAISE EXCEPTION 'grl019_ofx_document'; END IF;
  END IF;
  IF payer->>'status' = 'cnpj' THEN
    IF document IS NOT NULL AND document <> payer->>'cnpj' THEN
      RETURN jsonb_build_object('status', 'ambiguous');
    END IF;
    RETURN payer || jsonb_build_object('origin', 'memo');
  END IF;

  body := regexp_replace(grl019_private.norm(p_memo),
    '^(TED[- ][0-9]{1,30} |RECEBIMENTO PIX *- *PIX_CRED )([-–] )?', '');
  IF body ~ '(^|[^0-9])([0-9]{14}|[0-9]{11}|[0-9]{2}\.[0-9]{3}\.[0-9]{3}/[0-9]{4}-[0-9]{2}|[0-9]{3}\.[0-9]{3}\.[0-9]{3}-[0-9]{2})([^0-9]|$)' THEN
    RETURN jsonb_build_object('status', 'ambiguous');
  END IF;
  IF document IS NULL THEN RETURN payer; END IF;
  RETURN jsonb_build_object('status', 'cnpj', 'cnpj', document, 'origin', 'comprovante');
END
$$;
--> statement-breakpoint
-- Uma baixa antiga é comprovada com o snapshot gravado, inclusive quando o contrato já quitou.
CREATE FUNCTION grl019_private.commercial_snapshot_matches(p_item jsonb, p_scope text, p_document text,
  p_clifor text, p_trading text)
RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.grl019_vinculos_comerciais l
    JOIN public.grl019_contratos c ON c.key = l.contract_key AND c.company_scope = l.company_scope
    WHERE l.contract_key = p_item->'contract'->>'key' AND l.company_scope = p_scope
      AND l.cnpj = p_document AND l.clifor = p_clifor AND l.trading_ref = p_trading AND l.verified
      AND l.trading_ref = grl019_private.norm(c.trading)
      AND l.shipment = grl019_private.number(c.snapshot->>'linkedContract')
      AND l.trading_ref = grl019_private.norm(p_item->'contract'->>'trading')
      AND l.shipment = grl019_private.number(p_item->'contract'->>'linkedContract')
      AND l.company_scope = 'code:' || grl019_private.number(p_item->'contract'->>'companyCode')
  )
$$;
--> statement-breakpoint
CREATE FUNCTION grl019_private.commercial_bank_history_matches(p_entry uuid, p_scope text, p_document text,
  p_clifor text, p_trading text)
RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT NOT EXISTS (
    SELECT 1 FROM public.grl019_ofx_vinculos v
    JOIN public.grl019_conciliacoes r ON r.id = v.reconciliation_id AND r.reversed_at IS NULL
    CROSS JOIN LATERAL jsonb_array_elements(r.allocations) item
    WHERE v.entry_id = p_entry
      AND NOT grl019_private.commercial_snapshot_matches(item, p_scope, p_document, p_clifor, p_trading)
  )
$$;
--> statement-breakpoint
CREATE FUNCTION grl019_private.ofx_commercial_resolution(p_entry uuid, p_scope text, p_memo text, p_document text)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $$
DECLARE
  previous public.grl019_ofx_validacoes_comerciais%ROWTYPE;
  payer jsonb;
  document text;
  choices jsonb;
  matched jsonb;
  reusable jsonb;
  has_exact boolean;
  has_evidence boolean;
  has_prior_review boolean;
BEGIN
  SELECT * INTO previous FROM public.grl019_ofx_validacoes_comerciais
  WHERE entry_id = p_entry ORDER BY review, validated_at DESC, contractor_cnpj, clifor, trading_ref LIMIT 1;
  IF previous.entry_id IS NOT NULL AND previous.company_scope IS DISTINCT FROM p_scope THEN
    RETURN jsonb_build_object('status', 'ambiguous');
  END IF;
  payer := grl019_private.ofx_commercial_document(p_memo, coalesce(p_document, previous.payer_cnpj));
  IF payer->>'status' <> 'cnpj' THEN RETURN payer; END IF;
  document := payer->>'cnpj';
  IF previous.entry_id IS NOT NULL AND document <> previous.payer_cnpj THEN
    RETURN jsonb_build_object('status', 'ambiguous');
  END IF;
  has_prior_review := previous.entry_id IS NOT NULL;

  WITH targets AS MATERIALIZED (
    SELECT * FROM grl019_private.commercial_targets(p_scope, document)
  ), allowed AS (
    SELECT t.*, jsonb_build_object('cnpj', t.cnpj, 'clifor', t.clifor, 'tradingRef', t.trading_ref,
      'name', t.name, 'contractKeys', t.contract_keys, 'linkableShipments', t.linkable_shipments) AS choice
    FROM targets t
    WHERE NOT t.conflict AND (t.cnpj = document OR NOT EXISTS (SELECT 1 FROM targets WHERE cnpj = document))
      AND grl019_private.commercial_bank_history_matches(p_entry, p_scope, t.cnpj, t.clifor, t.trading_ref)
  )
  SELECT coalesce(jsonb_agg(choice ORDER BY a.cnpj, a.clifor, a.trading_ref), '[]'::jsonb),
    jsonb_agg(choice) FILTER (WHERE NOT previous.review AND
      (a.cnpj, a.clifor, a.trading_ref) = (previous.contractor_cnpj, previous.clifor, previous.trading_ref)),
    jsonb_agg(choice) FILTER (WHERE EXISTS (
      SELECT 1 FROM public.grl019_ofx_validacoes_comerciais v
      JOIN public.grl019_ofx_lancamentos source ON source.id = v.entry_id
      WHERE v.company_scope = p_scope AND v.payer_cnpj = document AND NOT v.review
        AND source.review IS NULL AND NOT source.non_grain
        AND (v.contractor_cnpj, v.clifor, v.trading_ref) = (a.cnpj, a.clifor, a.trading_ref)
    )), EXISTS (SELECT 1 FROM targets WHERE cnpj = document), EXISTS (SELECT 1 FROM targets)
  INTO choices, matched, reusable, has_exact, has_evidence FROM allowed a;

  IF matched IS NOT NULL THEN
    RETURN matched->0 || jsonb_build_object('status', 'identified', 'basis', 'association', 'payerCnpj', document);
  END IF;
  IF choices = '[]'::jsonb THEN
    RETURN jsonb_build_object('status', CASE WHEN has_evidence OR has_prior_review THEN 'ambiguous' ELSE 'unidentified' END,
      'payerCnpj', document);
  END IF;
  IF NOT has_prior_review AND payer->>'origin' = 'memo' THEN
    IF has_exact THEN
      RETURN choices->0 || jsonb_build_object('status', 'identified', 'basis', 'exact', 'payerCnpj', document);
    END IF;
    IF jsonb_array_length(choices) = 1 AND jsonb_array_length(reusable) = 1 THEN
      RETURN reusable->0 || jsonb_build_object('status', 'identified', 'basis', 'association', 'payerCnpj', document);
    END IF;
  END IF;
  RETURN jsonb_build_object('status', 'review', 'payerCnpj', document, 'options', choices);
END
$$;
--> statement-breakpoint
DROP FUNCTION public.grl019_ofx_payer(uuid, text);
--> statement-breakpoint
CREATE FUNCTION public.grl019_ofx_payer(p_entry_id uuid, p_revision text, p_document text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  bank_memo text;
  bank_scope text;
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
  RETURN grl019_private.ofx_commercial_resolution(p_entry_id, bank_scope, bank_memo, p_document);
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.grl019_ofx_validate_payer(p_entry_id uuid, p_revision text, p_document text,
  p_contractor text, p_clifor text, p_trading text, p_reviewed boolean)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  bank jsonb;
  payer jsonb;
  document text;
  revision text;
BEGIN
  PERFORM grl019_private.ofx_require_write_access();
  SELECT data_revision::text INTO revision FROM public.grl019_auth_state WHERE id = 1;
  IF p_revision IS DISTINCT FROM revision THEN RAISE EXCEPTION 'grl019_history_changed'; END IF;
  IF p_reviewed IS NOT TRUE THEN RAISE EXCEPTION 'grl019_ofx_commercial'; END IF;
  bank := grl019_private.ofx_credit(p_entry_id, 1);
  payer := grl019_private.ofx_commercial_document(bank->>'memo', coalesce(p_document, (
    SELECT v.payer_cnpj FROM public.grl019_ofx_validacoes_comerciais v WHERE v.entry_id = p_entry_id
    ORDER BY v.review, v.validated_at DESC, v.contractor_cnpj, v.clifor, v.trading_ref LIMIT 1
  )));
  document := payer->>'cnpj';
  IF payer->>'status' <> 'cnpj' OR EXISTS (
    SELECT 1 FROM public.grl019_ofx_validacoes_comerciais v WHERE v.entry_id = p_entry_id
      AND (v.company_scope, v.payer_cnpj) IS DISTINCT FROM (bank->>'scope', document)
  ) OR NOT EXISTS (
    WITH targets AS MATERIALIZED (SELECT * FROM grl019_private.commercial_targets(bank->>'scope', document))
    SELECT 1 FROM targets t
    WHERE (t.cnpj, t.clifor, t.trading_ref) = (p_contractor, p_clifor, p_trading) AND NOT t.conflict
      AND (t.cnpj = document OR NOT EXISTS (SELECT 1 FROM targets exact WHERE exact.cnpj = document))
  ) OR NOT grl019_private.commercial_bank_history_matches(p_entry_id, bank->>'scope', p_contractor, p_clifor, p_trading) THEN
    RAISE EXCEPTION 'grl019_ofx_commercial';
  END IF;

  IF EXISTS (SELECT 1 FROM public.grl019_ofx_validacoes_comerciais WHERE entry_id = p_entry_id AND NOT review
    AND (company_scope, payer_cnpj, contractor_cnpj, clifor, trading_ref)
      = (bank->>'scope', document, p_contractor, p_clifor, p_trading)) THEN
    RETURN revision;
  END IF;
  -- Uma conferência explícita pode substituir uma prova, sem apagar a decisão anterior.
  UPDATE public.grl019_ofx_validacoes_comerciais SET review = true WHERE entry_id = p_entry_id AND NOT review;
  INSERT INTO public.grl019_ofx_validacoes_comerciais (entry_id, company_scope, payer_cnpj, contractor_cnpj, clifor, trading_ref, origin)
  VALUES (p_entry_id, bank->>'scope', document, p_contractor, p_clifor, p_trading, payer->>'origin')
  ON CONFLICT ON CONSTRAINT grl019_ofx_validacoes_comerciais_pk
    DO UPDATE SET review = false, validated_at = now(), origin = excluded.origin;
  UPDATE public.grl019_auth_state SET data_revision = data_revision + 1 WHERE id = 1 RETURNING data_revision::text INTO revision;
  RETURN revision;
END
$$;
--> statement-breakpoint
ALTER FUNCTION public.grl019_registrar_importacao(uuid, text, int, int, int, text, uuid, text)
  RENAME TO register_catalog_v8;
--> statement-breakpoint
ALTER FUNCTION public.register_catalog_v8(uuid, text, int, int, int, text, uuid, text) SET SCHEMA grl019_private;
--> statement-breakpoint
CREATE FUNCTION public.grl019_registrar_importacao(
  p_id uuid, p_arquivo text, p_total int, p_recebimentos int, p_expedicoes int, p_report text, p_previous_import_id uuid, p_revision text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  already_saved boolean;
  saved jsonb;
BEGIN
  PERFORM grl019_private.ofx_require_write_access();
  SELECT EXISTS (SELECT 1 FROM public.grl019_imports WHERE id = p_id) INTO already_saved;
  saved := grl019_private.register_catalog_v8(
    p_id, p_arquivo, p_total, p_recebimentos, p_expedicoes, p_report, p_previous_import_id, p_revision);
  IF NOT already_saved THEN
    WITH affected AS (
      SELECT company_scope FROM public.grl019_contratos WHERE source_import_id = p_id
      UNION SELECT company_scope FROM public.grl019_vinculos_comerciais WHERE source_import_id = p_id
      UNION SELECT 'code:' || company_code FROM public.grl019_pendencias
        WHERE source_import_id = p_id AND company_code <> '' AND reason IN ('conflict', 'duplicate')
    ), identities AS MATERIALIZED (
      SELECT DISTINCT v.company_scope, v.payer_cnpj
      FROM public.grl019_ofx_validacoes_comerciais v JOIN affected a ON a.company_scope = v.company_scope
      WHERE NOT v.review
    ), targets AS MATERIALIZED (
      SELECT i.*, t.*
      FROM identities i CROSS JOIN LATERAL grl019_private.commercial_targets(i.company_scope, i.payer_cnpj) t
    )
    UPDATE public.grl019_ofx_validacoes_comerciais v SET review = true
    FROM identities i
    WHERE NOT v.review AND (v.company_scope, v.payer_cnpj) = (i.company_scope, i.payer_cnpj)
      AND (NOT EXISTS (
        SELECT 1 FROM targets t WHERE NOT t.conflict
          AND (t.company_scope, t.payer_cnpj, t.cnpj, t.clifor, t.trading_ref)
            = (v.company_scope, v.payer_cnpj, v.contractor_cnpj, v.clifor, v.trading_ref)
      ) OR (v.contractor_cnpj <> v.payer_cnpj AND EXISTS (
        SELECT 1 FROM targets t WHERE (t.company_scope, t.payer_cnpj, t.cnpj) = (v.company_scope, v.payer_cnpj, v.payer_cnpj)
      )));
  END IF;
  RETURN saved;
END
$$;
--> statement-breakpoint
CREATE FUNCTION grl019_private.require_ofx_commercial(p_entry uuid, p_bank jsonb, p_allocations jsonb, p_historical boolean)
RETURNS void LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $$
DECLARE
  payer jsonb := grl019_private.ofx_commercial_resolution(p_entry, p_bank->>'scope', p_bank->>'memo', NULL);
BEGIN
  IF payer->>'status' <> 'identified' OR EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_allocations) item
    WHERE CASE WHEN p_historical THEN NOT grl019_private.commercial_snapshot_matches(
      item, p_bank->>'scope', payer->>'cnpj', payer->>'clifor', payer->>'tradingRef'
    ) ELSE NOT coalesce(payer->'contractKeys' ? (item->>'key'), false) END
  ) THEN
    RAISE EXCEPTION 'grl019_ofx_commercial';
  END IF;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.grl019_confirmar(p_id text, p_received_cents bigint, p_allocations jsonb,
  p_import_id uuid, p_revision text, p_received_on text, p_bank_entry uuid DEFAULT NULL,
  p_distinct_receipt boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  prior public.grl019_ofx_vinculos%ROWTYPE;
  bank jsonb;
  saved jsonb;
BEGIN
  PERFORM grl019_private.ofx_require_write_access();
  IF EXISTS (SELECT 1 FROM public.grl019_conciliacoes WHERE id = p_id) THEN
    SELECT * INTO prior FROM public.grl019_ofx_vinculos WHERE reconciliation_id = p_id;
    IF p_bank_entry IS DISTINCT FROM (CASE WHEN prior.origin = 'ofx' THEN prior.entry_id END) THEN
      RAISE EXCEPTION 'grl019_id_conflict';
    END IF;
  ELSIF p_bank_entry IS NOT NULL THEN
    IF p_revision IS DISTINCT FROM (SELECT data_revision::text FROM public.grl019_auth_state WHERE id = 1) THEN
      RAISE EXCEPTION 'grl019_history_changed';
    END IF;
    bank := grl019_private.ofx_credit(p_bank_entry, p_received_cents);
    IF p_received_on IS DISTINCT FROM bank->>'postedOn' THEN RAISE EXCEPTION 'grl019_ofx_date'; END IF;
    IF jsonb_typeof(p_allocations) IS DISTINCT FROM 'array' OR jsonb_array_length(p_allocations) NOT BETWEEN 1 AND 500 THEN
      RAISE EXCEPTION 'grl019_invalid_payload';
    END IF;
    IF EXISTS (
      SELECT 1 FROM jsonb_array_elements(p_allocations) allocation
      LEFT JOIN public.grl019_contratos c ON c.key = allocation->>'key'
      WHERE c.company_scope IS DISTINCT FROM bank->>'scope'
    ) THEN RAISE EXCEPTION 'grl019_ofx_scope'; END IF;
    PERFORM grl019_private.require_ofx_commercial(p_bank_entry, bank, p_allocations, false);
    IF p_distinct_receipt IS NOT TRUE AND grl019_private.ofx_has_manual_candidate(
      bank->>'scope', bank->>'postedOn', (bank->>'cents')::bigint - grl019_private.ofx_used(p_bank_entry)
    ) THEN RAISE EXCEPTION 'grl019_ofx_manual_review'; END IF;
  END IF;

  saved := grl019_private.grl019_confirmar(p_id, p_received_cents, p_allocations, p_import_id, p_revision, p_received_on);
  IF bank IS NOT NULL THEN
    INSERT INTO public.grl019_ofx_vinculos (reconciliation_id, entry_id, origin, bank_snapshot)
    VALUES (p_id, p_bank_entry, 'ofx', bank) RETURNING * INTO prior;
  END IF;
  RETURN saved || CASE WHEN prior.entry_id IS NULL THEN '{}'::jsonb ELSE
    jsonb_build_object('bankLink', jsonb_build_object('entryId', prior.entry_id, 'origin', prior.origin,
      'bank', prior.bank_snapshot, 'linkedAt', prior.linked_at)) END;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.grl019_ofx_link_manual(p_entry_id uuid, p_payment_id text, p_revision text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  payment public.grl019_conciliacoes%ROWTYPE;
  existing public.grl019_ofx_vinculos%ROWTYPE;
  bank jsonb;
  revision text;
BEGIN
  PERFORM grl019_private.ofx_require_write_access();
  SELECT * INTO payment FROM public.grl019_conciliacoes WHERE id = p_payment_id;
  IF NOT FOUND OR payment.reversed_at IS NOT NULL THEN RAISE EXCEPTION 'grl019_ofx_manual'; END IF;
  SELECT data_revision::text INTO revision FROM public.grl019_auth_state WHERE id = 1;
  SELECT * INTO existing FROM public.grl019_ofx_vinculos WHERE reconciliation_id = p_payment_id;
  IF FOUND THEN
    IF existing.origin IS DISTINCT FROM 'manual' OR existing.entry_id IS DISTINCT FROM p_entry_id THEN
      RAISE EXCEPTION 'grl019_ofx_manual';
    END IF;
  ELSE
    IF p_revision IS DISTINCT FROM revision THEN RAISE EXCEPTION 'grl019_history_changed'; END IF;
    bank := grl019_private.ofx_credit(p_entry_id, payment.received_cents);
    IF jsonb_array_length(payment.allocations) = 0 OR EXISTS (
      SELECT 1 FROM jsonb_array_elements(payment.allocations) item
      WHERE CASE WHEN grl019_private.number(item->'contract'->>'companyCode') <> '' THEN
        'code:' || grl019_private.number(item->'contract'->>'companyCode')
        WHEN grl019_private.norm(item->'contract'->>'company') <> '' THEN
        'name:' || grl019_private.norm(item->'contract'->>'company')
      END IS DISTINCT FROM bank->>'scope'
    ) THEN RAISE EXCEPTION 'grl019_ofx_scope'; END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(payment.allocations) item
      WHERE item->>'receivedOn' IS NOT NULL AND item->>'receivedOn' <> bank->>'postedOn') THEN
      RAISE EXCEPTION 'grl019_ofx_date';
    END IF;
    PERFORM grl019_private.require_ofx_commercial(p_entry_id, bank, payment.allocations, true);
    INSERT INTO public.grl019_ofx_vinculos (reconciliation_id, entry_id, origin, bank_snapshot)
      VALUES (p_payment_id, p_entry_id, 'manual', bank) RETURNING * INTO existing;
    UPDATE public.grl019_auth_state SET data_revision = data_revision + 1 WHERE id = 1
      RETURNING data_revision::text INTO revision;
  END IF;
  RETURN jsonb_build_object('revision', revision);
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.grl019_data_revision()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF NOT public.grl019_is_team() THEN RAISE EXCEPTION 'grl019_forbidden'; END IF;
  RETURN jsonb_build_object(
    'catalogVersion', 8,
    'ofxCommercialGuard', true,
    'revision', (SELECT data_revision::text FROM public.grl019_auth_state WHERE id = 1),
    'importId', (SELECT id FROM public.grl019_imports WHERE report IS NOT NULL ORDER BY imported_at DESC, id DESC LIMIT 1),
    'sessionId', auth.jwt()->>'session_id',
    'preferences', (SELECT columns FROM public.grl019_preferencias WHERE id = 'shared')
  );
END
$$;
--> statement-breakpoint
UPDATE public.grl019_auth_state SET data_revision = data_revision + 1 WHERE id = 1;
--> statement-breakpoint
REVOKE ALL ON FUNCTION grl019_private.commercial_targets(text, text),
  grl019_private.ofx_commercial_document(text, text),
  grl019_private.commercial_snapshot_matches(jsonb, text, text, text, text),
  grl019_private.commercial_bank_history_matches(uuid, text, text, text, text),
  grl019_private.ofx_commercial_resolution(uuid, text, text, text),
  grl019_private.require_ofx_commercial(uuid, jsonb, jsonb, boolean),
  grl019_private.register_catalog_v8(uuid, text, int, int, int, text, uuid, text),
  public.grl019_registrar_importacao(uuid, text, int, int, int, text, uuid, text),
  public.grl019_ofx_payer(uuid, text, text),
  public.grl019_ofx_validate_payer(uuid, text, text, text, text, text, boolean)
  FROM PUBLIC, anon, authenticated, service_role;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.grl019_registrar_importacao(uuid, text, int, int, int, text, uuid, text),
  public.grl019_ofx_payer(uuid, text, text),
  public.grl019_ofx_validate_payer(uuid, text, text, text, text, text, boolean) TO authenticated;
