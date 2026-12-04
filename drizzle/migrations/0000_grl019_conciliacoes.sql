CREATE TABLE public.grl019_conciliacoes (
  id text PRIMARY KEY,
  confirmed_at timestamptz NOT NULL DEFAULT now(),
  received_cents bigint NOT NULL,
  allocations jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT ON public.grl019_conciliacoes TO authenticated;
GRANT ALL ON public.grl019_conciliacoes TO service_role;
ALTER TABLE public.grl019_conciliacoes ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Equipe le conciliacoes" ON public.grl019_conciliacoes FOR SELECT TO authenticated
  USING ((select auth.jwt() ->> 'email') = 'equipe@jm-contratos.app');
CREATE POLICY "Equipe registra conciliacoes" ON public.grl019_conciliacoes FOR INSERT TO authenticated
  WITH CHECK ((select auth.jwt() ->> 'email') = 'equipe@jm-contratos.app');
CREATE INDEX grl019_conciliacoes_confirmed_idx ON public.grl019_conciliacoes (confirmed_at);