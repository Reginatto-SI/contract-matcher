CREATE TABLE "grl019_ofx_vinculos" (
	"reconciliation_id" text PRIMARY KEY NOT NULL,
	"entry_id" uuid NOT NULL,
	"origin" text NOT NULL,
	"bank_snapshot" jsonb NOT NULL,
	"linked_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "grl019_ofx_vinculos_origem" CHECK ("grl019_ofx_vinculos"."origin" in ('ofx', 'manual'))
);
--> statement-breakpoint
ALTER TABLE "grl019_ofx_vinculos" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "grl019_ofx_vinculos" ADD CONSTRAINT "grl019_ofx_vinculos_reconciliation_id_grl019_conciliacoes_id_fk" FOREIGN KEY ("reconciliation_id") REFERENCES "public"."grl019_conciliacoes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grl019_ofx_vinculos" ADD CONSTRAINT "grl019_ofx_vinculos_entry_id_grl019_ofx_lancamentos_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."grl019_ofx_lancamentos"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "grl019_ofx_vinculos_entry_idx" ON "grl019_ofx_vinculos" USING btree ("entry_id");--> statement-breakpoint
CREATE POLICY "Equipe le vinculos bancarios" ON "grl019_ofx_vinculos" AS PERMISSIVE FOR SELECT TO "authenticated" USING ((select public.grl019_is_team()));
--> statement-breakpoint
REVOKE ALL ON public.grl019_ofx_vinculos FROM PUBLIC, anon, authenticated, service_role;
--> statement-breakpoint
GRANT SELECT ON public.grl019_ofx_vinculos TO authenticated;
--> statement-breakpoint
CREATE FUNCTION grl019_private.ofx_used(p_entry uuid)
RETURNS bigint LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT coalesce(sum(r.received_cents), 0)::bigint
  FROM public.grl019_ofx_vinculos v
  JOIN public.grl019_conciliacoes r ON r.id = v.reconciliation_id
  WHERE v.entry_id = p_entry AND r.reversed_at IS NULL
$$;
--> statement-breakpoint
CREATE FUNCTION grl019_private.ofx_credit(p_entry uuid, p_cents bigint)
RETURNS jsonb LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  credit record;
BEGIN
  SELECT e.*, a.company_scope, a.company,
    '•••• ' || right(a.account, least(4, greatest(length(a.account) - 2, 0))) AS masked
    INTO credit
  FROM public.grl019_ofx_lancamentos e JOIN public.grl019_ofx_contas a ON a.id = e.account_id
  -- A leitura com lock também recusa uma versão anterior do lançamento em REPEATABLE READ.
  WHERE e.id = p_entry FOR SHARE OF e, a;
  IF NOT FOUND OR credit.cents <= 0 OR credit.non_grain OR credit.review IS NOT NULL
    OR grl019_private.ofx_association_review(credit.company_scope) IS NOT NULL THEN
    RAISE EXCEPTION 'grl019_ofx_unavailable';
  END IF;
  IF p_cents IS NULL OR p_cents <= 0 OR p_cents > credit.cents - grl019_private.ofx_used(p_entry) THEN
    RAISE EXCEPTION 'grl019_ofx_balance';
  END IF;
  RETURN jsonb_build_object('company', credit.company, 'scope', credit.company_scope,
    'account', credit.masked, 'postedOn', credit.posted_on, 'memo', credit.memo,
    'reference', credit.reference, 'fitid', credit.fitid, 'cents', credit.cents);
END
$$;
--> statement-breakpoint
ALTER FUNCTION public.grl019_confirmar(text, bigint, jsonb, uuid, text, text) SET SCHEMA grl019_private;
--> statement-breakpoint
REVOKE ALL ON FUNCTION grl019_private.grl019_confirmar(text, bigint, jsonb, uuid, text, text),
  grl019_private.ofx_used(uuid), grl019_private.ofx_credit(uuid, bigint)
  FROM PUBLIC, anon, authenticated, service_role;
--> statement-breakpoint
CREATE FUNCTION public.grl019_confirmar(p_id text, p_received_cents bigint, p_allocations jsonb,
  p_import_id uuid, p_revision text, p_received_on text, p_bank_entry uuid DEFAULT NULL)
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
CREATE FUNCTION public.grl019_ofx_link_manual(p_entry_id uuid, p_payment_id text, p_revision text)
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
    INSERT INTO public.grl019_ofx_vinculos (reconciliation_id, entry_id, origin, bank_snapshot)
      VALUES (p_payment_id, p_entry_id, 'manual', bank) RETURNING * INTO existing;
    UPDATE public.grl019_auth_state SET data_revision = data_revision + 1 WHERE id = 1
      RETURNING data_revision::text INTO revision;
  END IF;
  RETURN jsonb_build_object('revision', revision);
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.grl019_ofx_classify(p_id uuid, p_non_grain boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  PERFORM grl019_private.ofx_require_write_access();
  IF p_non_grain IS NULL THEN RAISE EXCEPTION 'grl019_ofx_invalid'; END IF;
  IF p_non_grain AND grl019_private.ofx_used(p_id) > 0 THEN RAISE EXCEPTION 'grl019_ofx_unavailable'; END IF;
  UPDATE public.grl019_ofx_lancamentos SET non_grain = p_non_grain, classified_at = clock_timestamp()
  WHERE id = p_id AND non_grain IS DISTINCT FROM p_non_grain;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.grl019_confirmar(text, bigint, jsonb, uuid, text, text, uuid),
  public.grl019_ofx_link_manual(uuid, text, text) FROM PUBLIC, anon, authenticated, service_role;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.grl019_confirmar(text, bigint, jsonb, uuid, text, text, uuid),
  public.grl019_ofx_link_manual(uuid, text, text) TO authenticated;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.grl019_ofx_list(p_filter jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  page int;
  query text;
  scope_filter text := nullif(p_filter->>'scope', '');
  account_filter uuid;
  filter_account_text text := nullif(p_filter->>'accountId', '');
  older date := grl019_private.civil_date(p_filter->'from', false)::date;
  newer date := grl019_private.civil_date(p_filter->'to', false)::date;
  nature text := nullif(p_filter->>'nature', '');
  situation text := nullif(p_filter->>'situation', '');
  order_by text := coalesce(p_filter->>'sort', 'date');
  ascending boolean := p_filter->>'direction' = 'asc';
BEGIN
  IF NOT public.grl019_is_team() THEN RAISE EXCEPTION 'grl019_forbidden'; END IF;
  query := grl019_private.ofx_search(left(p_filter->>'query', 120));
  account_filter := filter_account_text::uuid;
  page := least(1000000, greatest(0, coalesce((p_filter->>'page')::int, 0)));
  RETURN (
    WITH scopes AS MATERIALIZED (
      SELECT scope, grl019_private.ofx_association_review(scope) AS review
      FROM (SELECT DISTINCT company_scope AS scope FROM public.grl019_ofx_contas WHERE scope_filter IS NULL OR company_scope = scope_filter) associations
    ), matched AS MATERIALIZED (
      SELECT e.id, a.company, a.company_scope AS scope, scopes.review AS "associationReview", '•••• ' || right(a.account, least(4, greatest(length(a.account) - 2, 0))) AS account, e.posted_on AS "postedOn",
        e.memo, e.reference, e.fitid, e.cents, e.review, e.non_grain AS "nonGrain",
        i.start_on AS "startOn", i.end_on AS "endOn", i.imported_at AS "importedAt"
      FROM public.grl019_ofx_lancamentos e
      JOIN public.grl019_ofx_contas a ON a.id = e.account_id
      JOIN scopes ON scopes.scope = a.company_scope
      JOIN public.grl019_ofx_importacoes i ON i.id = e.import_id
      WHERE (scope_filter IS NULL OR a.company_scope = scope_filter) AND (account_filter IS NULL OR a.id = account_filter)
        AND (older IS NULL OR e.posted_on >= older) AND (newer IS NULL OR e.posted_on <= newer)
        AND (nature IS NULL OR (nature = 'credit' AND e.cents > 0) OR (nature = 'debit' AND e.cents < 0))
        AND (query = '' OR strpos(grl019_private.ofx_search(concat_ws(' ', a.company, right(a.account, least(4, greatest(length(a.account) - 2, 0))), e.memo, e.reference, e.fitid)), query) > 0)
    ), usage AS (
      SELECT v.entry_id, sum(r.received_cents)::bigint AS "usedCents"
      FROM public.grl019_ofx_vinculos v
      JOIN matched m ON m.id = v.entry_id
      JOIN public.grl019_conciliacoes r ON r.id = v.reconciliation_id AND r.reversed_at IS NULL
      GROUP BY v.entry_id
    ), measured AS (
      SELECT m.*, coalesce(u."usedCents", 0) AS "usedCents"
      FROM matched m LEFT JOIN usage u ON u.entry_id = m.id
    ), balanced AS (
      SELECT *, greatest(cents - "usedCents", 0) AS "availableCents", CASE
        WHEN review IS NOT NULL OR "associationReview" IS NOT NULL THEN 'review'
        WHEN "nonGrain" THEN 'nonGrain'
        WHEN cents < 0 THEN 'debit'
        WHEN "usedCents" = 0 THEN 'pending'
        WHEN "usedCents" < cents THEN 'partial'
        ELSE 'reconciled'
      END AS status FROM measured
    ), filtered AS MATERIALIZED (
      SELECT * FROM balanced WHERE situation IS NULL OR situation = status
        OR (situation = 'candidate' AND status IN ('pending', 'partial'))
        OR (situation = 'nonGrain' AND "nonGrain")
    ), visible AS (
      SELECT *, row_number() OVER (ORDER BY
        CASE WHEN order_by = 'amount' AND ascending THEN cents END ASC,
        CASE WHEN order_by = 'amount' AND NOT ascending THEN cents END DESC,
        CASE WHEN order_by = 'used' AND ascending THEN "usedCents" END ASC,
        CASE WHEN order_by = 'used' AND NOT ascending THEN "usedCents" END DESC,
        CASE WHEN order_by = 'available' AND ascending THEN "availableCents" END ASC,
        CASE WHEN order_by = 'available' AND NOT ascending THEN "availableCents" END DESC,
        CASE WHEN order_by = 'description' AND ascending THEN memo END ASC,
        CASE WHEN order_by = 'description' AND NOT ascending THEN memo END DESC,
        CASE WHEN order_by = 'date' AND ascending THEN "postedOn" END ASC,
        CASE WHEN order_by = 'date' AND NOT ascending THEN "postedOn" END DESC,
        CASE WHEN ascending THEN CASE order_by
          WHEN 'company' THEN company WHEN 'account' THEN account WHEN 'reference' THEN reference
          WHEN 'fitid' THEN fitid WHEN 'nature' THEN sign(cents)::text END END ASC,
        CASE WHEN NOT ascending THEN CASE order_by
          WHEN 'company' THEN company WHEN 'account' THEN account WHEN 'reference' THEN reference
          WHEN 'fitid' THEN fitid WHEN 'nature' THEN sign(cents)::text END END DESC,
        "postedOn" DESC, id) AS position
      FROM filtered ORDER BY position
      LIMIT 30 OFFSET page * 30
    )
    SELECT jsonb_build_object('rows', coalesce((SELECT jsonb_agg(to_jsonb(visible) - 'position' ORDER BY position) FROM visible), '[]'::jsonb),
      'total', (SELECT count(*) FROM filtered))
  );
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN RAISE EXCEPTION 'grl019_ofx_invalid';
END
$$;
--> statement-breakpoint
