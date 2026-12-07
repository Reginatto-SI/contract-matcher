CREATE TABLE "grl019_ofx_contas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"bank" text NOT NULL,
	"account" text NOT NULL,
	"company_scope" text NOT NULL,
	"company" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "grl019_ofx_conta_identity" UNIQUE("bank","account")
);
--> statement-breakpoint
ALTER TABLE "grl019_ofx_contas" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "grl019_ofx_lancamentos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"import_id" uuid NOT NULL,
	"fitid" text NOT NULL,
	"fingerprint" text NOT NULL,
	"posted_on" date NOT NULL,
	"type" text NOT NULL,
	"cents" bigint NOT NULL,
	"memo" text NOT NULL,
	"reference" text,
	"review" text,
	"non_grain" boolean DEFAULT false NOT NULL,
	"classified_at" timestamp with time zone,
	CONSTRAINT "grl019_ofx_lancamento_identity" UNIQUE("account_id","fitid","fingerprint"),
	CONSTRAINT "grl019_ofx_lancamento_valor" CHECK ("grl019_ofx_lancamentos"."cents" <> 0 and abs("grl019_ofx_lancamentos"."cents") <= 9007199254740991),
	CONSTRAINT "grl019_ofx_lancamento_revisao" CHECK ("grl019_ofx_lancamentos"."review" in ('conflict', 'unstable'))
);
--> statement-breakpoint
ALTER TABLE "grl019_ofx_lancamentos" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "grl019_ofx_importacoes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"start_on" date NOT NULL,
	"end_on" date NOT NULL,
	"fingerprint" text NOT NULL,
	"entry_count" integer NOT NULL,
	"imported_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "grl019_ofx_import_identity" UNIQUE("account_id","fingerprint")
);
--> statement-breakpoint
ALTER TABLE "grl019_ofx_importacoes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "grl019_ofx_lancamentos" ADD CONSTRAINT "grl019_ofx_lancamentos_account_id_grl019_ofx_contas_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."grl019_ofx_contas"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grl019_ofx_lancamentos" ADD CONSTRAINT "grl019_ofx_lancamentos_import_id_grl019_ofx_importacoes_id_fk" FOREIGN KEY ("import_id") REFERENCES "public"."grl019_ofx_importacoes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grl019_ofx_importacoes" ADD CONSTRAINT "grl019_ofx_importacoes_account_id_grl019_ofx_contas_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."grl019_ofx_contas"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "grl019_ofx_lancamento_importacao" ON "grl019_ofx_lancamentos" USING btree ("import_id");--> statement-breakpoint
CREATE INDEX "grl019_ofx_lancamento_data" ON "grl019_ofx_lancamentos" USING btree ("posted_on" DESC NULLS LAST,"id");--> statement-breakpoint
CREATE INDEX "grl019_ofx_lancamento_referencia" ON "grl019_ofx_lancamentos" USING btree ("account_id","reference","posted_on");
--> statement-breakpoint
REVOKE ALL ON public.grl019_ofx_contas, public.grl019_ofx_importacoes, public.grl019_ofx_lancamentos
  FROM PUBLIC, anon, authenticated, service_role;
--> statement-breakpoint
CREATE FUNCTION grl019_private.ofx_companies()
RETURNS TABLE (scope text, company text, code text)
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT DISTINCT ON (c.company_scope) c.company_scope,
    coalesce(nullif(c.company, ''), 'Cooperativa ' || (c.snapshot->>'companyCode')), c.snapshot->>'companyCode'
  FROM public.grl019_contratos c
  WHERE c.source_import_id IS NOT NULL AND c.snapshot IS NOT NULL AND c.company_scope IS NOT NULL
  ORDER BY c.company_scope, c.updated_at DESC, c.key
$$;
--> statement-breakpoint
CREATE FUNCTION public.grl019_ofx_context(p_accounts jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF NOT public.grl019_is_team() THEN RAISE EXCEPTION 'grl019_forbidden'; END IF;
  IF jsonb_typeof(p_accounts) IS DISTINCT FROM 'array' OR jsonb_array_length(p_accounts) > 24 THEN
    RAISE EXCEPTION 'grl019_ofx_invalid';
  END IF;
  RETURN jsonb_build_object(
    'accounts', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', id, 'scope', company_scope, 'company', company, 'masked', '•••• ' || right(account, least(4, greatest(length(account) - 2, 0)))) ORDER BY company, id)
      FROM public.grl019_ofx_contas), '[]'::jsonb),
    'companies', CASE WHEN jsonb_array_length(p_accounts) = 0 THEN '[]'::jsonb ELSE
      coalesce((SELECT jsonb_agg(to_jsonb(options) ORDER BY company, scope) FROM grl019_private.ofx_companies() options), '[]'::jsonb) END,
    'matches', coalesce((SELECT jsonb_agg(a.id ORDER BY input.pos)
      FROM jsonb_array_elements_text(p_accounts) WITH ORDINALITY AS input(account, pos)
      LEFT JOIN public.grl019_ofx_contas a ON a.bank = '748' AND a.account = input.account), '[]'::jsonb)
  );
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.grl019_ofx_import(p_statements jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  statement jsonb;
  account_row public.grl019_ofx_contas%ROWTYPE;
  account_number text;
  requested_scope text;
  company_name text;
  start_on date;
  end_on date;
  entries jsonb;
  new_import_id uuid;
  inserted int;
  total_new int := 0;
  total_entries int := 0;
  total_review int := 0;
BEGIN
  IF NOT public.grl019_is_team() THEN RAISE EXCEPTION 'grl019_forbidden'; END IF;
  IF jsonb_typeof(p_statements) IS DISTINCT FROM 'array' OR jsonb_array_length(p_statements) NOT BETWEEN 1 AND 24
    OR pg_column_size(p_statements) > 10000000 THEN RAISE EXCEPTION 'grl019_ofx_invalid'; END IF;

  -- Um lote por vez neste módulo. A trava e as chaves únicas preservam a origem
  -- inclusive quando sessões distintas enviam extratos sobrepostos.
  PERFORM pg_advisory_xact_lock(19019, 8);
  FOR statement IN SELECT value FROM jsonb_array_elements(p_statements) LOOP
    account_number := statement->>'account';
    requested_scope := statement->>'scope';
    entries := statement->'entries';
    start_on := grl019_private.civil_date(statement->'startOn', false)::date;
    end_on := grl019_private.civil_date(statement->'endOn', false)::date;
    IF statement->'bank' IS DISTINCT FROM '"748"'::jsonb OR statement->'currency' IS DISTINCT FROM '"BRL"'::jsonb
      OR statement->'accountType' IS DISTINCT FROM '"CHECKING"'::jsonb
      OR jsonb_typeof(statement->'account') IS DISTINCT FROM 'string' OR account_number !~ '^[0-9A-Za-z./-]{1,80}$'
      OR start_on IS NULL OR end_on IS NULL OR start_on > end_on
      OR statement->>'startOn' IS DISTINCT FROM to_char(start_on, 'YYYY-MM-DD')
      OR statement->>'endOn' IS DISTINCT FROM to_char(end_on, 'YYYY-MM-DD')
      OR jsonb_typeof(entries) IS DISTINCT FROM 'array'
      OR jsonb_array_length(entries) NOT BETWEEN 1 AND 12000 THEN RAISE EXCEPTION 'grl019_ofx_invalid'; END IF;
    total_entries := total_entries + jsonb_array_length(entries);
    IF total_entries > 12000 THEN RAISE EXCEPTION 'grl019_ofx_invalid'; END IF;
    IF EXISTS (
      SELECT 1 FROM jsonb_array_elements(entries) AS input(entry)
      CROSS JOIN LATERAL (SELECT grl019_private.civil_date(entry->'postedOn', false) AS value) dated
      WHERE jsonb_typeof(entry->'fitid') IS DISTINCT FROM 'string' OR entry->>'fitid' !~ '^[^[:space:][:cntrl:]]{1,120}$'
        OR jsonb_typeof(entry->'memo') IS DISTINCT FROM 'string' OR length(btrim(entry->>'memo')) NOT BETWEEN 1 AND 500
        OR entry->>'memo' ~ '[[:cntrl:]]' OR entry->>'reference' ~ '[[:cntrl:]]'
        OR coalesce(jsonb_typeof(entry->'reference'), 'null') NOT IN ('null', 'string') OR length(entry->>'reference') > 120
        OR dated.value IS NULL OR entry->>'postedOn' IS DISTINCT FROM dated.value
        OR dated.value::date NOT BETWEEN start_on AND end_on
        OR coalesce(entry->>'type', '') NOT IN ('CREDIT','DEBIT','INT','DIV','FEE','SRVCHG','DEP','ATM','POS','XFER',
          'CHECK','PAYMENT','CASH','DIRECTDEP','DIRECTDEBIT','REPEATPMT','OTHER')
        OR CASE WHEN jsonb_typeof(entry->'cents') = 'number' AND entry->>'cents' ~ '^-?[0-9]{1,16}$'
          THEN (entry->>'cents')::bigint = 0 OR abs((entry->>'cents')::bigint) > 9007199254740991
            OR ((entry->>'cents')::bigint < 0 AND entry->>'type' IN ('CREDIT','DIV','DEP','DIRECTDEP'))
            OR ((entry->>'cents')::bigint > 0 AND entry->>'type' IN ('DEBIT','FEE','SRVCHG','CHECK','PAYMENT','CASH','DIRECTDEBIT','REPEATPMT'))
          ELSE true END
    ) THEN RAISE EXCEPTION 'grl019_ofx_invalid'; END IF;

    SELECT * INTO account_row FROM public.grl019_ofx_contas WHERE bank = '748' AND account = account_number;
    IF NOT FOUND THEN
      SELECT choices.company INTO company_name FROM grl019_private.ofx_companies() choices WHERE choices.scope = requested_scope;
      IF NOT FOUND THEN RAISE EXCEPTION 'grl019_ofx_company'; END IF;
      INSERT INTO public.grl019_ofx_contas(bank, account, company_scope, company)
        VALUES ('748', account_number, requested_scope, company_name) RETURNING * INTO account_row;
    ELSIF requested_scope IS NOT NULL AND requested_scope <> account_row.company_scope THEN
      RAISE EXCEPTION 'grl019_ofx_association';
    END IF;

    -- Hash somente dos campos normalizados. A mesma extração em outra codificação
    -- produz a mesma origem, independentemente da ordem das linhas.
    SELECT jsonb_agg(to_jsonb(normalized) ORDER BY to_jsonb(normalized)::text COLLATE "C") INTO entries
    FROM (
      SELECT entry->>'fitid' AS fitid, grl019_private.civil_date(entry->'postedOn', false) AS "postedOn",
        entry->>'type' AS type, (entry->>'cents')::bigint AS cents,
        normalize(btrim(regexp_replace(entry->>'memo', '[[:space:]]+', ' ', 'g')), NFC) AS memo,
        nullif(btrim(entry->>'reference'), '') AS reference
      FROM jsonb_array_elements(entries) AS input(entry)
    ) normalized;

    INSERT INTO public.grl019_ofx_importacoes(account_id, start_on, end_on, fingerprint, entry_count)
    VALUES (account_row.id, start_on, end_on,
      encode(sha256(convert_to(jsonb_build_array(start_on, end_on, entries)::text, 'UTF8')), 'hex'), jsonb_array_length(entries))
    ON CONFLICT (account_id, fingerprint) DO NOTHING RETURNING id INTO new_import_id;
    IF new_import_id IS NULL THEN CONTINUE; END IF;

    INSERT INTO public.grl019_ofx_lancamentos(account_id, import_id, fitid, fingerprint, posted_on, type, cents, memo, reference)
    SELECT account_row.id, new_import_id, entry->>'fitid', encode(sha256(convert_to(entry::text, 'UTF8')), 'hex'),
      (entry->>'postedOn')::date, entry->>'type', (entry->>'cents')::bigint, entry->>'memo', entry->>'reference'
    FROM jsonb_array_elements(entries) AS input(entry)
    ON CONFLICT (account_id, fitid, fingerprint) DO NOTHING;
    GET DIAGNOSTICS inserted = ROW_COUNT;
    total_new := total_new + inserted;

    WITH conflicts AS (
      SELECT DISTINCT a.fitid FROM public.grl019_ofx_lancamentos a
      JOIN public.grl019_ofx_lancamentos b ON a.account_id = b.account_id AND a.fitid = b.fitid AND a.id <> b.id
      WHERE a.import_id = new_import_id
    )
    UPDATE public.grl019_ofx_lancamentos e SET review = 'conflict'
    FROM conflicts WHERE e.account_id = account_row.id AND e.fitid = conflicts.fitid AND e.review IS DISTINCT FROM 'conflict';

    WITH unstable AS (
      SELECT a.id AS first_id, b.id AS other_id FROM public.grl019_ofx_lancamentos a
      JOIN public.grl019_ofx_lancamentos b ON a.account_id = b.account_id AND a.reference = b.reference
        AND a.posted_on = b.posted_on AND a.cents = b.cents AND a.memo = b.memo AND a.fitid <> b.fitid
      WHERE a.import_id = new_import_id
    ), affected AS (SELECT first_id AS id FROM unstable UNION SELECT other_id FROM unstable)
    UPDATE public.grl019_ofx_lancamentos e SET review = 'unstable'
    FROM affected WHERE e.id = affected.id AND e.review IS NULL;

    SELECT total_review + count(*) INTO total_review FROM public.grl019_ofx_lancamentos e
    WHERE e.import_id = new_import_id AND e.review IS NOT NULL;
  END LOOP;
  RETURN jsonb_build_object('new', total_new, 'duplicates', total_entries - total_new, 'review', total_review);
END
$$;
--> statement-breakpoint
CREATE FUNCTION grl019_private.ofx_search(input text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT regexp_replace(normalize(grl019_private.norm(input), NFD), '[' || chr(768) || '-' || chr(879) || ']', '', 'g')
$$;
--> statement-breakpoint
CREATE FUNCTION public.grl019_ofx_list(p_filter jsonb)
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
    WITH filtered AS MATERIALIZED (
      SELECT e.id, a.company, '•••• ' || right(a.account, least(4, greatest(length(a.account) - 2, 0))) AS account, e.posted_on AS "postedOn",
        e.memo, e.reference, e.fitid, e.cents, e.review, e.non_grain AS "nonGrain",
        i.start_on AS "startOn", i.end_on AS "endOn", i.imported_at AS "importedAt"
      FROM public.grl019_ofx_lancamentos e
      JOIN public.grl019_ofx_contas a ON a.id = e.account_id
      JOIN public.grl019_ofx_importacoes i ON i.id = e.import_id
      WHERE (scope_filter IS NULL OR a.company_scope = scope_filter) AND (account_filter IS NULL OR a.id = account_filter)
        AND (older IS NULL OR e.posted_on >= older) AND (newer IS NULL OR e.posted_on <= newer)
        AND (nature IS NULL OR (nature = 'credit' AND e.cents > 0) OR (nature = 'debit' AND e.cents < 0))
        AND (situation IS NULL OR (situation = 'review' AND e.review IS NOT NULL)
          OR (situation = 'nonGrain' AND e.non_grain) OR (situation = 'candidate' AND e.cents > 0 AND NOT e.non_grain AND e.review IS NULL))
        AND (query = '' OR strpos(grl019_private.ofx_search(concat_ws(' ', a.company, right(a.account, least(4, greatest(length(a.account) - 2, 0))), e.memo, e.reference, e.fitid)), query) > 0)
    ), visible AS (
      SELECT *, row_number() OVER (ORDER BY
        CASE WHEN order_by = 'amount' AND ascending THEN cents END ASC,
        CASE WHEN order_by = 'amount' AND NOT ascending THEN cents END DESC,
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
CREATE FUNCTION public.grl019_ofx_classify(p_id uuid, p_non_grain boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF NOT public.grl019_is_team() THEN RAISE EXCEPTION 'grl019_forbidden'; END IF;
  IF p_non_grain IS NULL THEN RAISE EXCEPTION 'grl019_ofx_invalid'; END IF;
  UPDATE public.grl019_ofx_lancamentos SET non_grain = p_non_grain, classified_at = clock_timestamp()
  WHERE id = p_id AND non_grain IS DISTINCT FROM p_non_grain;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION grl019_private.ofx_companies(), grl019_private.ofx_search(text) FROM PUBLIC, anon, authenticated, service_role;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.grl019_ofx_context(jsonb), public.grl019_ofx_import(jsonb), public.grl019_ofx_list(jsonb),
  public.grl019_ofx_classify(uuid, boolean) FROM PUBLIC, anon, authenticated, service_role;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.grl019_ofx_context(jsonb), public.grl019_ofx_import(jsonb), public.grl019_ofx_list(jsonb),
  public.grl019_ofx_classify(uuid, boolean) TO authenticated;
