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
- [x] **10.2 — Implementação:** identificação pelo CNPJ no MEMO Sicredi e pelo vínculo comercial recíproco do GRL019. A 0013 acrescenta conferência de estabelecimentos da mesma raiz, revisão de associações e proteção das duas gravações bancárias no servidor.
- [ ] **10.2 — Homologação:** verificar o checkpoint de 0011–0013 e importar uma extração completa do GRL019 no ambiente isolado. Conferir TED com hífen, TED com espaço, PIX, reutilização de vínculos válidos e bloqueio de conflitos após uma extração parcial contraditória.
- [ ] **Acompanhamento:** após homologar a proteção comercial, evoluir Extrato completo para incorporar Histórico, exportações consolidadas e posições bancárias e contratuais. Distinguir conciliados, parciais, pendentes e bloqueados. Preservar a consulta integral do extrato e os estornos.
- [ ] **10.3 — Conciliação assistida:** após Acompanhamento, oferecer sugestões exatas, combinadas e parciais, revisão de alternativas e confirmação humana.
- [ ] Homologação operacional final: regressões financeiras, volumétricas, bancárias, dupla baixa, recarga, estorno e exportação; conferência do Excel pelo financeiro; verificar FITID em extratos reais sobrepostos. A pendência da 09 permanece explícita e suas regressões integram o aceite da 10.1.

A preparação da base para a operação definitiva exige identificar registros comprovadamente usados em testes. Qualquer tratamento desses registros depende de autorização específica, backup e procedimento controlado, com preservação dos contratos e extratos reais.
