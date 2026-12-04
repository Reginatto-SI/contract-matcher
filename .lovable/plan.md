# Conciliação Bancária — GRL019 (V1): análise e plano

## 1. Diagnóstico da arquitetura atual
- App Vite + React, rota única `/` (Index alterna Upload → Results), tudo em memória, sem backend.
- Domínio em `src/lib`: `parseXlsx` (layout fixo, cabeçalho por linha, validação de colunas), `layouts`, `normalize`, `match`, `exporters` (xlsx + jsPDF). Testes Vitest em `src/test`.
- Componentes reutilizáveis: shadcn/ui, padrão de KPIs, grid paginada e drawer do `ResultsScreen`.
- Conclusão: o leitor de layout fixo e o visual podem ser reaproveitados; regras, estado e exportação do GRL053 ficam intocados.

## 2. Viabilidade (confirmada com as amostras)
- `GRL019_original.xlsx`: aba Plan1, cabeçalho na linha 7, 58 colunas, 56 linhas (33 EXPEDIÇÃO / 23 RECEBIMENTO), moedas R$ (53) e US$ (3), 1 cooperativa, CONTRATO sem duplicidade.
- AS/AT preenchem o vínculo nas duas pontas (agricultor ↔ trading); 10 linhas sem AT → alerta "vínculo ausente".
- Na ponta EXPEDIÇÃO, AT aponta para o agricultor; na ponta RECEBIMENTO, aponta para a trading. Isso confirma a proposta do PRD: unidade de trabalho = RECEBIMENTO; a expedição vinculada só enriquece.
- `OURO_VERDE03-12.xlsx` é a planilha editada (27 colunas, cabeçalho linha 6): serve só como referência, não como layout importável.
- Viável sem bibliotecas novas.

## 3. Estratégia recomendada
Entrega funcional integrada em fatias finas, não "UI primeiro" nem "banco primeiro":
começar com importação + pesquisa por valor em memória (valida as regras com dados reais e custa pouco), e só então ativar o Lovable Cloud para login e gravação.

## 4. Banco de dados simplificado (Lovable Cloud, só GRL019)
```text
grl019_contratos        (cooperativa_cod, contrato_mx) único
  dados do contrato + snapshot AJ/AU/moeda, importado_em, importado_por
grl019_referencias      id, valor_brl numeric(14,2), trading, observacao,
                        chave_idempotencia único, criado_por, criado_em,
                        status (confirmada | estornada)
grl019_alocacoes        id, referencia_id, contrato_id, valor_brl numeric(14,2),
                        moeda, ptax numeric(12,6) null, valor_moeda numeric(14,4),
                        snapshot_aj, criado_por, criado_em
user_roles              (padrão de papéis: admin / operador)
```
- Reimportação = upsert por (cooperativa, contrato_mx); alocações nunca são reprecificadas.
- Saldo = AJ − soma das alocações na moeda do contrato (USD: BRL ÷ PTAX daquela alocação), com aviso "considera apenas conciliações registradas no módulo".
- Confirmação gravada por função no banco (transação única: referência + alocações), com chave de idempotência gerada no rascunho → impede gravação dupla por clique repetido.
- RLS: somente usuários autenticados com papel; estorno em vez de exclusão.

## 5. Fases
**Fase 1 — Módulo em memória (sem Cloud)**
- Navegação entre módulos (rotas `/` GRL053 e `/grl019`), sem alterar telas do GRL053.
- Layout fixo GRL019 (linha 7, colunas obrigatórias do PRD §4), normalização e parser com testes.
- Tela: seletor Trading pesquisável (de AT), valor de referência BRL, PTAX negociada, grid de candidatos só de RECEBIMENTO ordenada por diferença absoluta, destaque de valor exato, alertas (sem vínculo, USD sem PTAX), drawer, KPIs.
- Aceite: critérios §10 do PRD sobre candidatos (outra trading nunca aparece, 4,00 nunca aplicado, nada automático); GRL053 com testes verdes.

**Fase 2 — Distribuição e rascunho**
- Seleção múltipla, valor atribuído por contrato, total/diferença/saldo não distribuído em tempo real, bloqueios (negativo, acima da referência, duplicado), várias referências na sessão.
- Aceite: testes do motor de alocação em centavos e USD.

**Fase 3 — Lovable Cloud: login, papéis, persistência**
- Ativar Cloud, login por e-mail, papéis, tabelas acima, confirmação idempotente, histórico, estorno, reimportação com upsert.
- Aceite: recarregar a página e recuperar conciliações; clique duplo não duplica; usuário sem papel não lê dados.

**Fase 4 — Exportação Excel consolidada**
- Aba resumo por agricultor + aba detalhe por alocação (valor bruto, PTAX aplicada, situação).

Dependências: 2 depende de 1; 3 depende de 2; 4 depende de 3 (exporta dados confirmados).

## 6. Riscos e pontos a esclarecer
1. Tolerância e arredondamento (diferença residual; USD com várias PTAX).
2. Quando um contrato vira "integral": AJ quitado dentro de qual tolerância?
3. Confirmar referência incompleta (distribuído < valor) é permitido?
4. Quem acessa: só usuários convidados? Mais de uma cooperativa no futuro?
5. Reimportação com AJ alterado após alocações: manter snapshot e alertar (proposta).
6. Sem identificador bancário não há como detectar o mesmo depósito lançado duas vezes em dias diferentes (limite aceito pelo PRD).
7. Regra para RECEBIMENTO sem AT: listar com alerta, fora do filtro de trading (proposta).

## 7. Recomendação
Iniciar pela Fase 1: baixo custo, sem banco, valida com o arquivo real a identificação da trading e a pesquisa por valor antes de modelar a persistência.

## Detalhes técnicos
- Novos arquivos isolados: `src/lib/grl019/{layout,parse,reconcile,export}.ts`, `src/pages/Grl019.tsx`, `src/components/grl019/*`; reaproveitar `readXlsx`/`getCol` e shadcn.
- Valores em centavos inteiros no motor; PTAX como string decimal validada (> 0, até 6 casas).
- Testes novos em `src/test/grl019-*.test.ts`; suíte do GRL053 roda em toda fase.
