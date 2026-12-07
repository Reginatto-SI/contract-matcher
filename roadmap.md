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

- [ ] **10.1 — Central integrada:** liberada para implementação em uma Draft PR. Tela piloto dedicada com dois painéis, trading manual, contratos elegíveis, drawer, distribuição editável, PTAX e cálculos existentes. Aprovação visual e funcional no Lovable Preview antes da 10.2.
- [ ] **10.2 — Identificação do pagador:** planejada, dependente da 10.1 homologada. Associações determinísticas e persistentes com amostras autorizadas e tratamento de ambiguidades.
- [ ] **10.3 — Conciliação assistida:** planejada, dependente da 10.2 homologada. Sugestões exatas, combinadas e parciais, revisão de alternativas e confirmação humana.
- [ ] Homologação operacional final: regressões financeiras, volumétricas, bancárias, dupla baixa, recarga, estorno e exportação; conferência do Excel pelo financeiro; verificar FITID em extratos reais sobrepostos. A pendência da 09 permanece explícita e suas regressões integram o aceite da 10.1.

Preservar migrations 0000–0010, GRL053, histórico e segurança. Não repetir migrations confirmadas ou iniciar as próximas etapas sem aceite. A 10.1 deve reutilizar o backend existente, sem migration por padrão.
