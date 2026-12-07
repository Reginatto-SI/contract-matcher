-- Contas antigas por nome preservam o vínculo gravado. Um código que passa
-- a aparecer no cadastro é evidência de revisão, não autorização para migrar a conta.
CREATE FUNCTION grl019_private.ofx_association_review(p_scope text)
RETURNS text LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT CASE
    WHEN count(DISTINCT c.company_scope) FILTER (WHERE starts_with(c.company_scope, 'code:')) > 1
      OR (bool_or(c.company_scope = p_scope) AND bool_or(starts_with(c.company_scope, 'code:'))) THEN 'ambiguous'
    WHEN bool_or(starts_with(c.company_scope, 'code:')) THEN 'changed'
    WHEN NOT coalesce(bool_or(c.company_scope = p_scope), false) THEN 'unverified'
  END
  FROM public.grl019_contratos c
  WHERE c.source_import_id IS NOT NULL AND c.snapshot IS NOT NULL AND starts_with(p_scope, 'name:')
    AND (c.company_scope = p_scope OR (starts_with(c.company_scope, 'code:') AND (
      grl019_private.norm(c.company) = substr(p_scope, 6)
      OR starts_with(c.key, format('[%s,%s,', to_json('name'::text), to_json(substr(p_scope, 6))))
    )))
  HAVING starts_with(p_scope, 'name:')
$$;
--> statement-breakpoint
CREATE FUNCTION grl019_private.ofx_require_write_access()
RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NOT public.grl019_is_team() THEN RAISE EXCEPTION 'grl019_forbidden'; END IF;
  -- Compartilha a fronteira transacional da rotação e das gravações do cadastro.
  -- O acesso à linha também rejeita snapshots obsoletos sob REPEATABLE READ.
  PERFORM pg_advisory_xact_lock(19019, 1);
  PERFORM 1 FROM public.grl019_auth_state WHERE id = 1 FOR SHARE;
  IF NOT public.grl019_is_team() THEN RAISE EXCEPTION 'grl019_forbidden'; END IF;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION grl019_private.ofx_association_review(text), grl019_private.ofx_require_write_access()
  FROM PUBLIC, anon, authenticated, service_role;
--> statement-breakpoint
ALTER FUNCTION public.grl019_ofx_import(jsonb) SET SCHEMA grl019_private;
--> statement-breakpoint
REVOKE ALL ON FUNCTION grl019_private.grl019_ofx_import(jsonb) FROM PUBLIC, anon, authenticated, service_role;
--> statement-breakpoint
CREATE FUNCTION public.grl019_ofx_import(p_statements jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  PERFORM grl019_private.ofx_require_write_access();
  IF jsonb_typeof(p_statements) IS DISTINCT FROM 'array' OR jsonb_array_length(p_statements) NOT BETWEEN 1 AND 24
    OR pg_column_size(p_statements) > 10000000 THEN RAISE EXCEPTION 'grl019_ofx_invalid'; END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_statements) AS input(statement)
    JOIN public.grl019_ofx_contas a ON a.bank = '748' AND a.account = statement->>'account'
    WHERE grl019_private.ofx_association_review(a.company_scope) IS NOT NULL
  ) THEN RAISE EXCEPTION 'grl019_ofx_association_review'; END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_statements) AS input(statement)
    LEFT JOIN public.grl019_ofx_contas a ON a.bank = '748' AND a.account = statement->>'account'
    WHERE a.id IS NULL AND NOT coalesce(starts_with(statement->>'scope', 'code:'), false)
  ) THEN RAISE EXCEPTION 'grl019_ofx_company_code'; END IF;

  -- O importador anterior usa a trava OFX (19019,8) após (19019,1).
  RETURN grl019_private.grl019_ofx_import(p_statements);
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.grl019_ofx_import(jsonb) FROM PUBLIC, anon, authenticated, service_role;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.grl019_ofx_import(jsonb) TO authenticated;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.grl019_ofx_context(p_accounts jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF NOT public.grl019_is_team() THEN RAISE EXCEPTION 'grl019_forbidden'; END IF;
  IF jsonb_typeof(p_accounts) IS DISTINCT FROM 'array' OR jsonb_array_length(p_accounts) > 24 THEN
    RAISE EXCEPTION 'grl019_ofx_invalid';
  END IF;
  RETURN (
    WITH scopes AS MATERIALIZED (
      SELECT scope, grl019_private.ofx_association_review(scope) AS review
      FROM (SELECT DISTINCT company_scope AS scope FROM public.grl019_ofx_contas) associations
    )
    SELECT jsonb_build_object(
      'accounts', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'id', a.id, 'scope', a.company_scope, 'company', a.company, 'associationReview', scopes.review,
        'masked', '•••• ' || right(a.account, least(4, greatest(length(a.account) - 2, 0)))) ORDER BY a.company, a.id)
        FROM public.grl019_ofx_contas a JOIN scopes ON scopes.scope = a.company_scope), '[]'::jsonb),
      'companies', CASE WHEN jsonb_array_length(p_accounts) = 0 THEN '[]'::jsonb ELSE
        coalesce((SELECT jsonb_agg(to_jsonb(options) ORDER BY company, scope)
          FROM grl019_private.ofx_companies() options WHERE starts_with(options.scope, 'code:')), '[]'::jsonb) END,
      'matches', coalesce((SELECT jsonb_agg(a.id ORDER BY input.pos)
        FROM jsonb_array_elements_text(p_accounts) WITH ORDINALITY AS input(account, pos)
        LEFT JOIN public.grl019_ofx_contas a ON a.bank = '748' AND a.account = input.account), '[]'::jsonb)
    )
  );
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.grl019_ofx_classify(p_id uuid, p_non_grain boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  PERFORM grl019_private.ofx_require_write_access();
  IF p_non_grain IS NULL THEN RAISE EXCEPTION 'grl019_ofx_invalid'; END IF;
  UPDATE public.grl019_ofx_lancamentos SET non_grain = p_non_grain, classified_at = clock_timestamp()
  WHERE id = p_id AND non_grain IS DISTINCT FROM p_non_grain;
END
$$;
