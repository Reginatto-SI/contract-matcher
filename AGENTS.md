
## GRL019 module
- GRL019 code lives in src/lib/grl019 and src/pages/Grl019.tsx, isolated from GRL053 state/rules; why: modules must stay independent (PRD-06).
- Money in the GRL019 engine is integer cents; USD comparable = AJ × user-entered PTAX only, never Maxicon's internal 4.00; why: precision and homologated rule.
- GRL019 access: one team password checked server-side in edge function team-login (secret TEAM_PASSWORD, rate-limited), signing into shared account equipe@jm-contratos.app with random TEAM_ACCOUNT_SECRET; RLS uses grl019_is_team() (email + app_metadata.pwv = grl019_auth_state.version) so a password change revokes old sessions. why: no per-user login, data has CPF/CNPJ.
- GRL019 writes go only through SECURITY DEFINER RPCs (grl019_confirmar / grl019_estornar / grl019_registrar_importacao) that re-validate totals, balance, PTAX and trading with row locks; tables grant SELECT only (prefs also INSERT/UPDATE). why: direct API calls must not bypass financial rules.
- GRL019 latest report is stored as text in grl019_imports.report with NUL escaped (Postgres rejects \u0000); reversals set reversed_at, never delete. why: auto-restore and audit trail.
