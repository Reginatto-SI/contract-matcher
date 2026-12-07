# Roadmap — Conciliação GRL019

A referência funcional é o PRD-06 em `docs/PRD/`: seção 13 (base implementada) e seção 14 (evolução aprovada da central). Este arquivo é um resumo de estado, não autorização para publicação ou aplicação de migrations.

## Base integrada

- [x] Fase 1: importação GRL019 e pesquisa de candidatos.
- [x] Fase 1.1: Central de Módulos, rotas independentes e proteção de análises em andamento.
- [x] Fase 1.2: importação, filtros e personalização de colunas.
- [x] Fase 2: seleção, distribuição BRL/USD e histórico.
- [x] Fase 3: persistência, senha única e segurança por sessão atestada; estruturas da 0002 confirmadas pelo responsável.
- [x] Fase 4: exportação Excel individual e consolidada implementada; aceite do financeiro ainda pendente.
- [x] Fase 5: interface e pesquisa de contratos implementadas; validação operacional no contexto dos fluxos atuais.
- [x] Fase 06: layout 58/59, contrato cliente e cadastro acumulado. PR #37; homologação reportada.
- [x] Fase 07: volumes e datas. PR #38; homologação reportada.
- [x] Fase 08: OFX. PR #39; importação real de 12 lançamentos validada; FITID real sobreposto pendente.
- [x] Fase 09: integração financeira bancária. PR #40, commit `512f562`; estruturas de 0009 e 0010 confirmadas por diagnóstico do responsável; homologação funcional final pendente.
- [x] PR #41: consolidação documental das fases 06–09.

## Fase 10 — evolução aprovada em 07/12/2026

- [x] **10.1 — Implementação da Central integrada:** dois painéis, trading manual, contratos elegíveis, drawer, distribuição editável e PTAX por parcela sobre o backend existente.
- [x] **10.1 — Avaliação da Central:** o responsável avaliou positivamente o fluxo da PR #44 e autorizou a 10.2. As verificações de homologação operacional completa seguem abaixo.
- [x] **10.2 — Implementação:** identificação pelo CNPJ no MEMO Sicredi e pelo vínculo comercial recíproco do GRL019. Evidência persistida pela 0011, filtro automático com correspondência inequívoca e filtro manual nas exceções.
- [ ] **10.2 — Homologação:** verificar as migrations 0011 e 0012 e importar uma extração completa do GRL019 no ambiente isolado. Conferir TED com hífen, TED com espaço, PIX e vínculos em revisão após uma extração parcial.
- [ ] **10.3 — Conciliação assistida:** planejada, dependente da 10.2 homologada. Sugestões exatas, combinadas e parciais, revisão de alternativas e confirmação humana.
- [ ] Homologação operacional final: regressões financeiras, volumétricas, bancárias, dupla baixa, recarga, estorno e exportação; conferência do Excel pelo financeiro; verificar FITID em extratos reais sobrepostos. A pendência da 09 permanece explícita e suas regressões integram o aceite da 10.1.

A 10.2 acrescenta as migrations incrementais 0011 e 0012 à cadeia existente. A homologação da identificação fiscal precede o início da 10.3.
