CREATE OR REPLACE FUNCTION grl019_private.sicredi_payer(p_memo text)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog AS $$
DECLARE
  body text := grl019_private.norm(p_memo);
  ted_prefix constant text := '^TED[- ][0-9]{1,30} ([-–] )?';
  pix_prefix constant text := '^RECEBIMENTO PIX *- *PIX_CRED ';
  fiscal_token constant text := '([0-9]{14}|[0-9]{11}|[0-9]{2}\.[0-9]{3}\.[0-9]{3}/[0-9]{4}-[0-9]{2}|[0-9]{3}\.[0-9]{3}\.[0-9]{3}-[0-9]{2})';
  parts text[];
  doc text;
BEGIN
  IF body ~ ted_prefix THEN
    body := regexp_replace(body, ted_prefix, '');
  ELSIF body ~ pix_prefix THEN
    body := regexp_replace(body, pix_prefix, '');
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
ALTER FUNCTION grl019_private.collect_commercial_links(uuid, jsonb, jsonb)
  RENAME TO collect_commercial_receipt_links;
--> statement-breakpoint
CREATE FUNCTION grl019_private.collect_commercial_links(p_id uuid, p_report jsonb, p_keys jsonb)
RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  missing_value constant text := '^([-—–]+|0*)$';
  receipt_shipments jsonb;
BEGIN
  -- Uma linha avulsa incompleta não derruba uma prova existente. As duplicidades e
  -- os campos preenchidos continuam sujeitos à conferência abaixo.
  WITH shipments AS (
    SELECT exp, pos, grl019_private.number(exp->>'COD.EMPRESA') AS code,
      grl019_private.number(exp->>'CONTRATO') AS shipment
    FROM jsonb_array_elements(p_report->'commercialShipments') WITH ORDINALITY rows(exp, pos)
  ), counted AS (
    SELECT *, count(*) OVER (PARTITION BY code, shipment) AS copies FROM shipments
  )
  SELECT coalesce(jsonb_agg(exp ORDER BY pos), '[]'::jsonb) INTO receipt_shipments
  FROM counted e
  WHERE NOT (e.copies = 1 AND EXISTS (
    SELECT 1 FROM public.grl019_vinculos_comerciais l
    WHERE l.company_scope = 'code:' || e.code AND l.shipment = e.shipment AND l.verified
      AND p_keys ? l.contract_key
  ) AND EXISTS (
    SELECT 1 FROM unnest(ARRAY['COD.CLIFOR', 'NOME/RAZÃO SOCIAL', 'CPF/CNPJ',
      'CONTRATO VINCULADO', 'CLIFOR CONTR. VINCULADO']) AS fields(label)
    WHERE grl019_private.norm(exp->>label) ~ missing_value
  ));
  PERFORM grl019_private.collect_commercial_receipt_links(p_id,
    jsonb_set(p_report, '{commercialShipments}', receipt_shipments), p_keys);

  -- A expedição pode contradizer uma observação anterior mesmo sem o recebimento no lote.
  -- Somente COD.EMPRESA e MX da expedição delimitam quais observações podem entrar em revisão.
  WITH shipments AS MATERIALIZED (
    SELECT grl019_private.number(exp->>'CONTRATO') AS shipment,
      grl019_private.number(exp->>'COD.EMPRESA') AS code,
      grl019_private.norm(exp->>'COD.CLIFOR') AS clifor,
      grl019_private.norm(exp->>'NOME/RAZÃO SOCIAL') AS name,
      grl019_private.norm(exp->>'CPF/CNPJ') AS raw_document,
      coalesce(grl019_private.valid_fiscal_document(btrim(exp->>'CPF/CNPJ')), '') AS document,
      grl019_private.number(exp->>'CONTRATO VINCULADO') AS linked,
      grl019_private.norm(exp->>'CLIFOR CONTR. VINCULADO') AS linked_party
    FROM jsonb_array_elements(p_report->'commercialShipments') exp
    WHERE grl019_private.norm(exp->>'TP FATURAMENTO') ~ '^EXPEDI[CÇ]'
  ), candidates AS (
    SELECT l.*, e.clifor AS observed_clifor, e.name AS observed_name, e.raw_document,
      e.document, e.linked, e.linked_party, grl019_private.number(c.contract) AS receipt_number,
      coalesce((c.snapshot->>'identity')::jsonb->>0, '') AS farmer_code,
      coalesce(nullif(grl019_private.norm(farmer.name), ''), (c.snapshot->>'identity')::jsonb->>2, '') AS farmer_name
    FROM shipments e
    JOIN public.grl019_vinculos_comerciais l ON l.company_scope = 'code:' || e.code AND l.shipment = e.shipment
    JOIN public.grl019_contratos c ON c.key = l.contract_key
    LEFT JOIN public.grl019_imports origin ON origin.id = c.source_import_id
    CROSS JOIN LATERAL (
      SELECT coalesce(p_report->'contratos'->((p_keys->>c.key)::int), c.source_row)->'original' AS cells
    ) receipt
    LEFT JOIN LATERAL (
      SELECT CASE WHEN jsonb_typeof(receipt.cells) = 'array' THEN receipt.cells->>(ord::int - 1)
        ELSE receipt.cells->>(coalesce(col->>'key', col->>'label')) END AS name
      FROM jsonb_array_elements(origin.report_columns) WITH ORDINALITY cols(col, ord)
      WHERE grl019_private.norm(col->>'label') = 'NOME/RAZÃO SOCIAL'
      LIMIT 1
    ) farmer ON e.linked_party !~ missing_value
    WHERE e.code !~ missing_value AND l.verified AND l.source_import_id <> p_id
  )
  INSERT INTO public.grl019_vinculos_comerciais
    (contract_key, company_scope, shipment, trading_ref, clifor, cnpj, legal_name, source_import_id, verified)
  SELECT contract_key, company_scope, shipment, trading_ref,
    CASE WHEN observed_clifor !~ missing_value AND length(observed_clifor) <= 100 THEN observed_clifor ELSE clifor END,
    -- Um CNPJ alternativo fica registrado. Nas demais divergências, o CNPJ vazio
    -- guarda a pendência até os dois lados confirmarem integralmente o vínculo.
    CASE WHEN length(document) = 14 AND document <> cnpj THEN document ELSE '' END,
    left(observed_name, 300), p_id, false
  FROM candidates
  WHERE (raw_document !~ missing_value AND document <> cnpj)
    OR (observed_clifor !~ missing_value AND observed_clifor <> clifor)
    OR (observed_name !~ missing_value AND observed_name <> legal_name)
    OR (linked !~ missing_value AND linked <> receipt_number)
    OR (linked_party !~ missing_value
      AND linked_party NOT IN (farmer_code, farmer_name, farmer_code || ' - ' || farmer_name)
      AND (farmer_name <> '' OR (farmer_code <> '' AND linked_party ~ '^[0-9]+( - |$)'
        AND split_part(linked_party, ' - ', 1) <> farmer_code)))
  ON CONFLICT ON CONSTRAINT grl019_vinculos_comerciais_pk DO NOTHING;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION grl019_private.collect_commercial_links(uuid, jsonb, jsonb),
  grl019_private.collect_commercial_receipt_links(uuid, jsonb, jsonb) FROM PUBLIC, anon, authenticated, service_role;
--> statement-breakpoint
-- As consultas em andamento devem conferir novamente a revisão após a alteração do reconhecedor.
UPDATE public.grl019_auth_state SET data_revision = data_revision + 1 WHERE id = 1;
