CREATE FUNCTION grl019_private.ofx_has_manual_candidate(p_scope text, p_day text, p_available bigint)
RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.grl019_conciliacoes r
    WHERE r.reversed_at IS NULL AND r.received_cents BETWEEN 1 AND p_available
      AND NOT EXISTS (SELECT 1 FROM public.grl019_ofx_vinculos l WHERE l.reconciliation_id = r.id)
      AND jsonb_array_length(r.allocations) > 0
      AND NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements(r.allocations) item
        WHERE CASE WHEN grl019_private.number(item->'contract'->>'companyCode') <> '' THEN
          'code:' || grl019_private.number(item->'contract'->>'companyCode')
          WHEN grl019_private.norm(item->'contract'->>'company') <> '' THEN
          'name:' || grl019_private.norm(item->'contract'->>'company')
        END IS DISTINCT FROM p_scope
        OR (item->>'receivedOn' IS NOT NULL AND item->>'receivedOn' <> p_day)
      )
  )
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION grl019_private.ofx_has_manual_candidate(text, text, bigint)
  FROM PUBLIC, anon, authenticated, service_role;
--> statement-breakpoint
DROP FUNCTION public.grl019_confirmar(text, bigint, jsonb, uuid, text, text, uuid);
--> statement-breakpoint
CREATE FUNCTION public.grl019_confirmar(p_id text, p_received_cents bigint, p_allocations jsonb,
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
CREATE FUNCTION public.grl019_ofx_export_state(p_revision text, p_entry_ids uuid[])
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  revision text;
BEGIN
  IF NOT public.grl019_is_team() THEN RAISE EXCEPTION 'grl019_forbidden'; END IF;
  SELECT data_revision::text INTO revision FROM public.grl019_auth_state WHERE id = 1;
  IF p_revision IS DISTINCT FROM revision THEN RAISE EXCEPTION 'grl019_history_changed'; END IF;

  -- Sessão, revisão, classificação e saldos são lidos no snapshot desta RPC.
  RETURN (
    WITH measured AS MATERIALIZED (
      SELECT e.id, e.cents, e.non_grain, e.review, grl019_private.ofx_used(e.id) AS used,
        grl019_private.ofx_association_review(a.company_scope) AS association_review
      FROM public.grl019_ofx_lancamentos e JOIN public.grl019_ofx_contas a ON a.id = e.account_id
      WHERE e.id = ANY(p_entry_ids)
        AND EXISTS (SELECT 1 FROM public.grl019_ofx_vinculos l WHERE l.entry_id = e.id)
    ), states AS (
      SELECT id, greatest(cents - used, 0) AS remaining, nullif(concat_ws(' · ',
        CASE review WHEN 'conflict' THEN 'FITID em conflito' WHEN 'unstable' THEN 'FITID instável' END,
        CASE WHEN association_review IS NOT NULL THEN 'Vínculo da conta em revisão' END), '') AS reason,
        CASE
          WHEN review IS NOT NULL OR association_review IS NOT NULL THEN 'review'
          WHEN non_grain THEN 'nonGrain'
          WHEN cents < 0 THEN 'debit'
          WHEN used = 0 THEN 'pending'
          WHEN used < cents THEN 'partial'
          ELSE 'reconciled'
        END AS status
      FROM measured
    )
    SELECT jsonb_build_object('revision', revision, 'sessionId', auth.jwt()->>'session_id',
      'entries', coalesce(jsonb_object_agg(id, jsonb_build_object('status', status, 'reason', reason,
        'availableCents', CASE WHEN status IN ('pending', 'partial', 'reconciled') THEN remaining END,
        'blockedCents', CASE WHEN status IN ('review', 'nonGrain') THEN remaining END
      )), '{}'::jsonb))
    FROM states
  );
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.grl019_confirmar(text, bigint, jsonb, uuid, text, text, uuid, boolean),
  public.grl019_ofx_export_state(text, uuid[]) FROM PUBLIC, anon, authenticated, service_role;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.grl019_confirmar(text, bigint, jsonb, uuid, text, text, uuid, boolean),
  public.grl019_ofx_export_state(text, uuid[]) TO authenticated;
