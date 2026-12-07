CREATE OR REPLACE FUNCTION grl019_private.allocation_volume(terms jsonb, currency text, cap bigint, units bigint,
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
  paid numeric;
  unit_volume constant numeric := 60 * scale * scale;
  nominal numeric;
  candidate numeric;
  residual numeric;
  min_adjustment numeric;
  max_adjustment numeric;
  adjustment numeric;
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
    nominal := units * unit_volume;
    part := nominal;
    SELECT CASE WHEN bool_or(item->'terms' IS NOT NULL AND
        (item->'terms'->>'weightKg', item->'terms'->>'sackPrice') IS DISTINCT FROM (terms->>'weightKg', terms->>'sackPrice'))
        THEN 'changed'
      WHEN bool_or((item->'volume'->'kg'->>'denominator') IS DISTINCT FROM denominator::text) THEN 'history' END,
      coalesce(sum((item->'volume'->'kg'->>'numerator')::numeric), 0),
      coalesce(sum((item->>'units')::numeric), 0)
    INTO issue, settled, paid FROM jsonb_array_elements(coalesce(previous, '[]'::jsonb)) AS history(item);
    IF issue IS NULL THEN
      -- O único limite de ajuste é a diferença exata entre o AJ arredondado e o peso.
      residual := full_weight - cap * unit_volume;
      min_adjustment := least(0, residual);
      max_adjustment := greatest(0, residual);
      adjustment := settled - paid * unit_volume;
      IF settled > full_weight OR adjustment NOT BETWEEN min_adjustment AND max_adjustment
        OR paid <> cap - financial_balance OR paid + units > cap THEN
        issue := 'residual';
      ELSE
        candidate := CASE WHEN units = financial_balance THEN full_weight - settled
          ELSE least(nominal, full_weight - settled) END;
        adjustment := settled + candidate - (paid + units) * unit_volume;
        IF candidate < 0 OR adjustment NOT BETWEEN min_adjustment AND max_adjustment THEN
          issue := 'residual';
        ELSE
          part := candidate;
          remaining := full_weight - settled - part;
        END IF;
      END IF;
    END IF;
  END IF;
  RETURN jsonb_build_object('version', 2, 'issue', issue,
    'kg', CASE WHEN part IS NOT NULL THEN jsonb_build_object('numerator', trunc(part)::text, 'denominator', denominator::text) END,
    'balanceKg', CASE WHEN remaining IS NOT NULL THEN jsonb_build_object('numerator', trunc(remaining)::text, 'denominator', denominator::text) END)
    || CASE WHEN part <> nominal THEN jsonb_build_object('nominalKg',
      jsonb_build_object('numerator', trunc(nominal)::text, 'denominator', denominator::text)) ELSE '{}'::jsonb END;
END
$$;
--> statement-breakpoint
UPDATE public.grl019_auth_state SET data_revision = data_revision + 1 WHERE id = 1;
