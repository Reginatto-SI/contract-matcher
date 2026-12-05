
## GRL019 module
- GRL019 code lives in src/lib/grl019 and src/pages/Grl019.tsx, isolated from GRL053 state/rules; why: modules must stay independent (PRD-06).
- Money in the GRL019 engine is integer cents; USD comparable = AJ × user-entered PTAX only, never Maxicon's internal 4.00; why: precision and homologated rule.
- The `team-login` Edge Function validates the team password and reserves attempts in the database. `grl019_is_team()` requires an attested session ID in the active generation. Follow the PRD-06 rotation procedure to revoke sessions before changing the login secrets.
- Financial writes use `grl019_confirmar`, `grl019_estornar` and `grl019_registrar_importacao`. These RPCs serialize changes, check the ledger revision, and validate the active contract register, cooperative, trading, amounts and PTAX. The team can read the financial tables and write the shared preferences.
- GRL019 latest report is stored as text in grl019_imports.report with NUL escaped (Postgres rejects \u0000); reversals set reversed_at, never delete. why: auto-restore and audit trail.
- The current import's `contract_keys` maps approved keys to source positions. `grl019_contratos.import_id` identifies the last change to the contract record. Membership comes from the current import even when the record itself stayed unchanged.
