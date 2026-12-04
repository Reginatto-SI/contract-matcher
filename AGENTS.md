
## GRL019 module
- GRL019 code lives in src/lib/grl019 and src/pages/Grl019.tsx, isolated from GRL053 state/rules; why: modules must stay independent (PRD-06).
- Money in the GRL019 engine is integer cents; USD comparable = AJ × user-entered PTAX only, never Maxicon's internal 4.00; why: precision and homologated rule.
- GRL019 access: one team password checked server-side in edge function team-login (secret TEAM_PASSWORD), which signs into a shared account equipe@jm-contratos.app; RLS allows only that email. why: user wants no per-user login, data has CPF/CNPJ.
- GRL019 confirmed reconciliations persist in public.grl019_conciliacoes (client UUID id = idempotency key); the report itself stays in memory. why: history must survive across days.
