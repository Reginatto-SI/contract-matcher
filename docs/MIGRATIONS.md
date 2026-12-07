# Controle de migrations — GRL019

Este arquivo é o checkpoint operacional único das migrations do projeto. O SQL, o schema, os snapshots e `drizzle/migrations/meta/_journal.json` continuam sendo as fontes da sequência versionada. O checkpoint registra evidências de aplicação por ambiente; não substitui o histórico nativo do banco e não autoriza gravações.

## Arquitetura atual

- Drizzle Kit e Drizzle ORM constam em `package.json`; `drizzle.config.ts` aponta para `drizzle/schema.ts` e `drizzle/migrations`.
- O frontend usa RPCs PostgreSQL e o cliente Supabase no Lovable Cloud. Drizzle controla schema e migrations; não é o mecanismo de acesso financeiro do frontend.
- O workflow GRL019 validation executa testes e a cadeia SQL em PostgreSQL descartável. Merge, journal, snapshot e CI não comprovam aplicação no Lovable.
- A entrega tem usado aplicação autorizada pelo responsável no Lovable e diagnósticos de leitura. Não foi localizado um script de aplicação no banco operacional no repositório, nem confirmado o conteúdo do histórico nativo desse banco. Não pressupor aplicação automática nem sua ausência apenas pelo GitHub.

## Checkpoint de 07/12/2026

A implementação anterior foi integrada pela PR #46 no commit `24f9711a8e6bf5471365acf93194bace8eb57eca`. O refinamento de segurança comercial estende a sequência versionada a 0013. O CI anterior aprovou 96 testes GRL019 e PostgreSQL descartável até 0012. [CI da PR #46](https://github.com/Reginatto-SI/contract-matcher/actions/runs/47913622456/job/146957425213)

Ambiente: Lovable utilizado pelo responsável nas homologações anteriores. ID técnico do projeto e distinção entre bancos Preview/operacional ainda não confirmados via MCP. Não transpor as evidências para outro banco.

| Migrations | PR de referência | Evidência disponível no ambiente informado | Estado |
| --- | --- | --- | --- |
| 0000–0002 | Base de persistência e hardening | Estruturas da base e sessão atestada utilizadas nas fases seguintes; responsável relatou aplicação da 0002 | Base operacional reportada; histórico individual não auditado |
| 0003–0004 | #37 | Diagnósticos positivos e homologação da Fase 06 reportados | Estruturas confirmadas pelo responsável |
| 0005–0006 | #38 | Diagnóstico positivo da confirmação/volume e homologação da Fase 07 reportados | Estruturas confirmadas pelo responsável |
| 0007–0008 | #39 | Seis indicadores de leitura positivos: contas, importações, lançamentos, importador, vínculos seguros e segurança concorrente. Importação real de OFX relatada | Estruturas confirmadas pelo responsável |
| 0009–0010 | #40 | Seis indicadores de leitura positivos: conciliação integrada, exportação, prevenção de dupla baixa, RLS, vínculo manual e tabela de vínculos | Estruturas confirmadas pelo responsável |
| 0011 | #45 | CI PostgreSQL aprovado; interface de identificação fiscal observada, sem retorno do diagnóstico específico do banco | Aplicação no ambiente não confirmada |
| 0012 | #45 | CI PostgreSQL aprovado, inclusive reconhecimento de TED com hífen e divergências comerciais. PR #46 não acrescentou SQL | Aplicação no ambiente não confirmada |
| 0013 | Refinamento de segurança comercial da 10.2 | Cadeia SQL verificada em PostgreSQL 17 descartável, incluindo RLS, associação por cooperativa, revisão e bloqueio nas duas operações bancárias | Preparada para revisão e homologação isolada. Aplicação no ambiente não confirmada |

A última base estrutural confirmada pelo responsável é **0010**. O histórico de execução individual e o estado de 0011–0013 precisam de verificação no ambiente antes de uma aplicação autorizada. A 0013 depende de 0011 e 0012, do cadastro consolidado, das RPCs bancárias e da função `team-login` com sessões atestadas. Se os vínculos comerciais ainda não tiverem sido gerados, a homologação requer uma extração GRL019 com recebimentos e expedições recíprocos.

## Diagnóstico único para fechar a Fase 10.2

Consulta somente leitura, a ser executada pelo responsável no editor SQL do ambiente correto, ou via Lovable MCP autorizado e identificado. Não contém dados operacionais, não chama RPC de escrita e não altera o banco. Identificar o ambiente junto ao retorno.

```sql
SELECT
    to_regclass('public.grl019_vinculos_comerciais') IS NOT NULL
        AS vinculos_comerciais_ok,
    COALESCE(to_regprocedure('public.grl019_ofx_payer(uuid,text,text)'),
             to_regprocedure('public.grl019_ofx_payer(uuid,text)')) IS NOT NULL
        AS identificacao_pagador_ok,
    to_regprocedure('grl019_private.valid_fiscal_document(text)') IS NOT NULL
        AS validacao_cnpj_ok,
    to_regprocedure('grl019_private.collect_commercial_receipt_links(uuid,jsonb,jsonb)') IS NOT NULL
        AS migration_0012_ok,
    COALESCE(position('^TED[- ]' IN pg_get_functiondef(
        to_regprocedure('grl019_private.sicredi_payer(text)')
    )) > 0, false) AS reconhecimento_ted_ok,
    COALESCE((SELECT relrowsecurity FROM pg_class
        WHERE oid = to_regclass('public.grl019_vinculos_comerciais')), false)
        AS seguranca_rls_ok,
    COALESCE((SELECT relrowsecurity FROM pg_class
        WHERE oid = to_regclass('public.grl019_ofx_validacoes_comerciais')), false)
        AS associacoes_rls_0013_ok,
    to_regprocedure('public.grl019_ofx_validate_payer(uuid,text,text,text,text,text,boolean)') IS NOT NULL
        AS validacao_comercial_0013_ok,
    COALESCE(position('grl019_private.require_ofx_commercial' IN pg_get_functiondef(
        to_regprocedure('public.grl019_confirmar(text,bigint,jsonb,uuid,text,text,uuid,boolean)')
    )) > 0, false) AS confirmacao_comercial_0013_ok,
    COALESCE(position('grl019_private.require_ofx_commercial' IN pg_get_functiondef(
        to_regprocedure('public.grl019_ofx_link_manual(uuid,text,text)')
    )) > 0, false) AS vinculo_comercial_0013_ok,
    ARRAY(
        SELECT format('%I.%I', n.nspname, c.relname)
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE c.relkind IN ('r', 'p')
          AND (c.relname = '__drizzle_migrations'
               OR (n.nspname = 'supabase_migrations'
                   AND c.relname = 'schema_migrations'))
        ORDER BY n.nspname, c.relname
    ) AS tabelas_historico_migrations;
```

Os seis primeiros indicadores verificam estruturas até 0012. Os quatro indicadores com sufixo `0013_ok` verificam a tabela com RLS e as três RPCs envolvidas na proteção comercial. Registrar a evidência com data e identificação do ambiente.

Se houver uma tabela de histórico, reconciliar seus identificadores, hashes e sequência com os arquivos versionados em leitura autorizada. Se estiver ausente, vazia ou divergente, registrar o estado e preparar uma reconciliação inicial controlada, preservando o histórico disponível.

## Procedimento permanente

1. **Preparar:** verificar main, PRs/Drafts, SQL, journal e snapshots. Preservar arquivos aplicados; quando a aplicação for incerta, não reescrever. Criar somente a migration incremental necessária.
2. **Validar e integrar:** testar em banco descartável, conferir RLS/permissões e checks; registrar a PR e a última migration versionada. Integração não é aplicação.
3. **Aplicar:** consultar este checkpoint e o histórico efetivo do ambiente. Aplicar somente migrations comprovadamente pendentes, na ordem correta, pelo processo Lovable autorizado. Codex não aplica ao banco real. Não habilitar um migrator automático em banco existente sem reconciliação de baseline e autorização específica.
4. **Confirmar e registrar:** após a aplicação autorizada, coletar diagnóstico estrutural específico e, quando disponível, evidência do histórico nativo. Atualizar este arquivo no GitHub com ambiente (identificador não secreto), data, migration, PR/commit, tipo de evidência, resultado e pendências. Não gravar credenciais, dados pessoais ou bancários, nem respostas brutas desnecessárias.
5. **Retomar:** usar o checkpoint da última confirmação no mesmo ambiente. Não repetir consultas já respondidas apenas porque mudou o chat ou a PR; revalidar somente novas migrations, divergências, mudança de ambiente ou evidência que perdeu validade. Em refinamentos sem SQL, registrar que a cadeia não mudou e não orientar reaplicação.

Estados de evidência: versionada; validada em CI isolado; aplicação reportada; estruturas confirmadas; histórico nativo reconciliado; pendente de verificação. Não confundir estes estados com homologação funcional.

A meta é utilizar o controle nativo do executor de migrations escolhido, quando suportado no Lovable e devidamente reconciliado. Enquanto isso, o checkpoint evita perda de contexto. Não é necessário criar outra tabela de controle no banco apenas para documentar este estado.
