
## GRL019 module
- GRL019 code lives in src/lib/grl019 and src/pages/Grl019.tsx, isolated from GRL053 state/rules; why: modules must stay independent (PRD-06).
- Money in the GRL019 engine is integer cents; USD comparable = AJ × user-entered PTAX only, never Maxicon's internal 4.00; why: precision and homologated rule.
