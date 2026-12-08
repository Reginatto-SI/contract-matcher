# Contract Matcher

## 1. Visão Geral

Contract Matcher é uma ferramenta interna para conferência operacional de contratos entre a cooperativa e seus clientes.

No GRL053, o objetivo é validar se aquilo que a cooperativa faturou no relatório base **GRL053** está refletido corretamente no relatório complementar do cliente, começando pela Inpasa na V1 e incluindo o layout complementar FS.

A pergunta que o sistema responde é:

```text
O cliente está embarcando a mercadoria no mesmo contrato cliente e na mesma nota fiscal que a cooperativa faturou?
```

O GRL053 funciona como uma “planilha avançada”, local e determinística. O GRL019 acrescenta conciliação assistida e persistência financeira e bancária, preservando simplicidade e rastreabilidade.

---

## Módulos

| Rota | Módulo | Fluxo disponível |
| --- | --- | --- |
| `/` | JM — Central de Conferência | Acesso aos dois módulos |
| `/grl053` | Conferência de Contratos | Importação, cruzamento, conferência e exportação |
| `/grl019` | Conciliação Bancária | Cadastro acumulado de contratos, extratos OFX Sicredi, conciliação humana financeira e volumétrica (manual ou OFX), datas, estornos e Excel |

As três rotas têm acesso direto. Em produção, configure o servidor para entregar `index.html` nas rotas da aplicação.

Ambos os módulos processam arquivos no navegador. Ao sair com uma análise em andamento, a interface pede confirmação. Cancelar mantém a análise; confirmar descarta o estado de trabalho não salvo. A recarga ou o fechamento da aba usa a confirmação nativa quando há análise em andamento. O GRL053 não tem persistência; no GRL019, o cadastro, os extratos e o histórico confirmados são recuperados do Lovable Cloud.

O GRL019 guarda no Lovable Cloud o cadastro consolidado de contratos por cooperativa, contas e lançamentos OFX normalizados, vínculos bancários, conciliações, estornos e preferências compartilhadas de colunas dos contratos (a visibilidade das colunas do extrato é local). A exportação Excel usa o histórico ativo confirmado e gera o arquivo no navegador, após validação de sessão e revisão. Use **Exportar Excel** após confirmar ou selecione as conciliações desejadas no **Histórico**. O arquivo contém resumo por agricultor, detalhamento por parcela com valores e volumes históricos e, quando a seleção inclui vínculos bancários, extrato conciliado. A conferência final do Excel pelo financeiro permanece pendente. [Excel demonstrativo histórico da Fase 4, com dados fictícios](docs/exemplos/GRL019-demonstrativo.xlsx) · [PRD-06](docs/PRD/PRD-06%20%E2%80%94%20Concilia%C3%A7%C3%A3o%20Banc%C3%A1ria%20GRL019%20%28V1%29.md)

No GRL019, **Histórico** e **Importar GRL019** ficam no cabeçalho. Combine **Trading / Armazém vinculado**, **Agricultor / Razão social** e pesquisa global com as abas **Contratos**, **Período** e **Financeiro** em **Mais filtros**. A ação **Limpar filtros** mantém a seleção de contratos, a distribuição, o valor recebido e a PTAX.

A Central e o GRL053 têm acesso direto. O GRL019 pede apenas a senha única da equipe, validada no servidor. O procedimento de rotação da Fase 3 revoga a geração anterior antes de um novo login. A Fase 06 depende da migration 0002, da versão de `team-login` compatível com sessões atestadas e das migrations incrementais 0003 e 0004. A aplicação de 0002 a 0004 e a homologação da Fase 06 no Lovable foram confirmadas pelo usuário.

### Evolução planejada do GRL019 (07/12/2026)

O [PRD-06, seção 13](docs/PRD/PRD-06%20%E2%80%94%20Concilia%C3%A7%C3%A3o%20Banc%C3%A1ria%20GRL019%20%28V1%29.md#13-evolução-homologada-em-requisitos--07122026-fases-0609) registra a evolução incremental do módulo:

| Fase | Escopo |
| --- | --- |
| 06 | Homologação no Lovable reportada pelo usuário. Importação de 58 ou 59 colunas, contrato cliente textual, filtro por cooperativa e cadastro acumulado |
| 07 | Homologada funcionalmente no Lovable Preview, conforme confirmação do responsável pelo projeto. Migrations 0005 e 0006 aplicadas segundo o responsável. Conciliação financeira/volumétrica (sacas de 60 kg, preço unitário na moeda do contrato), datas de recebimento e confirmação, histórico e Excel |
| 08 | Integrada pela PR #39 (commit `82d7a12`). O responsável confirmou as migrations 0007 e 0008 e a importação real de 12 lançamentos Sicredi sem conflitos. A estabilidade do FITID em extrações reais sobrepostas segue pendente |
| 09 | Integrada pela PR #40 (commit `512f562`). Conciliação humana a partir de crédito OFX, uso parcial ou integral, vínculo a pagamentos manuais, estorno, prevenção de dupla baixa e Excel integrado. O responsável informou diagnóstico positivo das estruturas de 0009 e 0010. Homologação funcional final no Preview ainda pendente |

No GRL019, a coluna **Cooperativa** vem de EMPRESA. O filtro pesquisável fica em **Mais filtros → Contratos** e aceita nome ou código. **Contrato cliente** aparece por padrão, pode ficar vazio e preserva zeros à esquerda. Clique no número do contrato MX para consultar o contrato cliente e a origem. Uma extração de 58 colunas mantém o último contrato cliente conhecido e o detalhe indica que a extração veio sem essa coluna. Se o cabeçalho existir, uma célula vazia limpa o campo do cadastro. O histórico e o Excel usam o identificador registrado em cada confirmação.

Uma importação atualiza os contratos válidos da extração e mantém os das demais cooperativas. Na cooperativa presente no arquivo, contratos ausentes ou conflitantes continuam consultáveis com o saldo registrado e ficam bloqueados para novas confirmações até uma reimportação válida. Pendências como duplicidade e trading ausente permanecem consultáveis com origem e motivo até uma reimportação válida da mesma identidade. A conciliação continua limitada a uma cooperativa e uma trading por recebimento.

---

Na Fase 07, informe a **data do recebimento bancário** antes de confirmar. A data inicial é a data civil em Cuiabá. A confirmação e o estorno usam o relógio do servidor. As datas do ERP aparecem separadamente no detalhe e no Excel.

O GRL019 calcula o volume financeiro equivalente com o peso contratado, o preço por saca de 60 kg e o valor conciliado na moeda do contrato. O detalhe e a distribuição mostram o volume e sinalizam bases inválidas ou divergentes. O histórico e o Excel conservam o volume e o saldo registrados na confirmação. Se uma parcela ativa estiver sem volume conhecido ou tiver sido calculada com peso ou preço diferente do cadastro atual, o saldo volumétrico consolidado fica indisponível para revisão. O saldo financeiro continua seguindo as regras existentes.

Na aba **Extrato bancário** do GRL019, importe extratos OFX 1.02 SGML de conta corrente Sicredi em BRL. No primeiro envio, use os nomes dos arquivos para identificar visualmente cada conta mascarada e escolha uma cooperativa aprovada com COD.EMPRESA no GRL019. Os envios seguintes recuperam o vínculo. Contas históricas vinculadas por nome mantêm o extrato original. Se o cadastro passar a apresentar código ou ambiguidade para essa identidade, novos envios ficam bloqueados para revisão do vínculo. O extrato mostra as contas mascaradas e permite filtrar e classificar lançamentos fora da comercialização de grãos.

A importação preserva lançamentos anteriores, registra conflitos para revisão e mantém créditos disponíveis para análise. As baixas contratuais exigem confirmação humana. O banco recebe os lançamentos normalizados e os metadados de origem.

Na Fase 09, use **Conciliar** em um crédito pendente ou parcial para abrir Contratos com a cooperativa, a data e o saldo bancário preenchidos. Confira a descrição e o FITID, localize os contratos e distribua todo o valor escolhido, até o limite do crédito. Se houver baixas manuais compatíveis, o diálogo do lançamento pede para vincular uma baixa existente após conferir o comprovante ou confirmar que se trata de outro recebimento. O vínculo manual movimenta apenas o saldo bancário. Um estorno preserva o histórico e devolve os saldos contratuais e bancário. Créditos em revisão conservam vínculos anteriores e ficam bloqueados para novos usos.

O Excel mantém resumo por agricultor e parcelas por contrato. Quando a seleção inclui pagamentos vinculados, o arquivo também inclui a aba **Extrato bancário conciliado**, com uma linha por pagamento e o mesmo identificador usado no detalhamento. A conta é exibida mascarada. O Excel consulta a situação bancária vigente e mostra separadamente saldos disponíveis e bloqueados. Quando a situação bancária estiver indisponível, o arquivo mantém os valores confirmados e sinaliza a pendência. O [roteiro de homologação da Fase 09 no PRD-06](docs/PRD/PRD-06%20%E2%80%94%20Concilia%C3%A7%C3%A3o%20Banc%C3%A1ria%20GRL019%20%28V1%29.md#135-fase-09--conciliação-bancária-integrada-e-exportação) cobre o uso com dados sintéticos.

### Retomada do projeto — estado em 07/12/2026

As fases 06–09, a Central da Fase 10.1 e a identificação fiscal da Fase 10.2 foram integradas à `main`. Para retomar o GRL019, consulte os requisitos e o estado de cada etapa. [AGENTS.md](AGENTS.md) · [Roadmap](roadmap.md) · [PRD-06, seção 14](docs/PRD/PRD-06%20%E2%80%94%20Concilia%C3%A7%C3%A3o%20Banc%C3%A1ria%20GRL019%20%28V1%29.md#14-fase-10--central-de-conciliação-assistida)

O responsável confirmou as estruturas do banco até 0010 por diagnósticos de leitura e relatou a homologação das fases 06 e 07 e uma importação real na fase 08. Após avaliar positivamente o fluxo da Central da PR #44, autorizou o início da Fase 10.2. Permanecem pendentes a homologação operacional completa da conciliação integrada no Preview, a conferência do Excel pelo financeiro e a estabilidade do FITID em extratos reais sobrepostos da mesma conta.

### Fase 10 — Central de conciliação assistida

O objetivo aprovado é reunir a conciliação em dois painéis, com recebimentos à esquerda, contratos elegíveis à direita, edição de parcelas na tabela e detalhes completos em drawer. As abas Contratos e Extrato completo mantêm a operação manual e a consulta bancária. O operador confere o comprovante, escolhe os contratos e confirma a distribuição. A implementação usa os motores financeiro e volumétrico existentes.

| Etapa | Escopo aprovado para desenvolvimento | Situação |
| --- | --- | --- |
| 10.1 | Central integrada, filtro de trading, distribuição e conferência de baixas anteriores | PR #44 integrada. Avaliação operacional positiva do responsável e avanço autorizado |
| 10.2 | Identificação da trading pelo CNPJ no Sicredi e pelos vínculos comerciais no GRL019 | Base integrada nas PRs #45 e #46. Proteção comercial preparada na 0013, com homologação pendente |
| Acompanhamento | Consulta integrada ao histórico, exportações, posições bancárias e contratuais e estornos | Planejado após a homologação da proteção comercial |
| 10.3 | Sugestões de correspondência exata e combinada, parciais e alternativas ambíguas | Planejada após Acompanhamento |

Na Central, o CNPJ completo com prova inequívoca filtra os contratos automaticamente. Pagamentos de outro estabelecimento da mesma raiz exigem conferência do comprovante e seleção explícita se houver mais de um estabelecimento compatível. A validação pode ser reutilizada na mesma cooperativa quando houver um único vínculo vigente. Divergências bloqueiam a operação bancária até revisão. O servidor aplica essa proteção na confirmação OFX e no vínculo posterior de baixas manuais.

Em `/grl019`, selecione um crédito pendente ou parcial na aba **Conciliação**. Se o CNPJ numérico do TED/PIX corresponder a uma única identidade comercial importada na cooperativa da conta, a Central preenche o filtro da trading e mostra os contratos elegíveis com vínculo comprovado. Nos demais casos, o operador confere o comprovante e usa o filtro pesquisável de trading. O aviso de baixa manual compatível continua disponível antes da confirmação financeira. A tabela prioriza contrato cliente, com edição das parcelas, PTAX e saldos projetados.

O Maxicon é a fonte do cadastro comercial. A importação lê um par de contratos MX recíprocos com o mesmo código de cooperativa, confere as duas contrapartes e valida o CNPJ da expedição. Somente recebimentos compõem o cadastro financeiro. A identificação consulta o MEMO dos OFX já salvos e aceita `TED-REFERÊNCIA`, `TED REFERÊNCIA` e `RECEBIMENTO PIX-PIX_CRED` com documento e razão social. Uma expedição divergente coloca o vínculo em revisão mesmo se o recebimento estiver ausente na extração. Para preencher a base comercial após a atualização, importe um GRL019 completo com recebimentos e expedições. O filtro manual permanece disponível quando a identificação é inconclusiva.

Quando o CNPJ do MEMO pertence a um estabelecimento ausente no GRL019, a Central pede a conferência manual. A associação exige o CNPJ completo da expedição vinculada na cooperativa da conta, mesmo quando o relatório contém outros estabelecimentos da mesma raiz.

A tabela exibe **Data do contrato** junto ao identificador e oferece **Vencimento**, **Data de pagamento no ERP** e **Último recebimento conciliado** no gerenciador. A ordenação por data considera todos os candidatos antes da paginação. Uma emissão posterior ao recebimento requer conferência explícita no rascunho. Datas ausentes ou inválidas ficam sinalizadas. O drawer dedica cerca de 40% da largura no desktop ao resumo comercial e à posição financeira e volumétrica, com parcelas, estornos, datas e origem em seções recolhíveis. [1366×768](docs/evidencias/grl019-fase10-2/drawer-1366x768.png) · [1920×1080](docs/evidencias/grl019-fase10-2/drawer-1920x1080.png)

Evidências sintéticas da Central com filtro fiscal e com consulta manual. [Trading identificada](docs/evidencias/grl019-fase10-2/trading-identificada.png) · [Pagador ambíguo](docs/evidencias/grl019-fase10-2/pagador-ambiguo.png)

Ver [PRD-06, seção 14](docs/PRD/PRD-06%20%E2%80%94%20Concilia%C3%A7%C3%A3o%20Banc%C3%A1ria%20GRL019%20%28V1%29.md#14-fase-10--central-de-conciliação-assistida) e [roadmap.md](roadmap.md). Nenhuma nova regra de PTAX automática está homologada: usar taxa negociada informada por parcela e manter o cálculo existente. Uma taxa implícita só poderá ser avaliada quando houver evidência independente do montante USD liquidado.

## 2. Fluxo da Aplicação — GRL053

```text
Importar Base
→ Importar Complementar
→ Processar Matching
→ Exibir Conferência
→ Exportar
```

1. O usuário importa o relatório base GRL053; a empresa/cooperativa pode ser identificada automaticamente pela coluna informativa `EMPRESA` e continua editável.
2. O importador do GRL053 considera somente linhas com `MOD = EXP`; demais modalidades são ignoradas antes do matching.
3. O usuário importa o relatório complementar e seleciona o cliente em uma lista fixa de layouts suportados; a lista fixa suporta `Inpasa` e `FS`, com `Inpasa` pré-selecionado.
4. O sistema normaliza os campos necessários e cruza os registros analisados em memória.
5. A tela de conferência exibe status, detalhe, filtros, KPIs e dados informativos.
6. O usuário exporta o resultado para Excel/PDF.

---

## 3. Relatórios suportados na V1

A V1 suporta apenas os layouts fixos documentados nos PRDs:

- Relatório Base — GRL053, em `.xlsx` ou `.xls`, com coluna obrigatória `MOD` para filtrar apenas expedições (`EXP`).
- Relatório Complementar — Inpasa ou FS, em `.xlsx` ou `.xls`, selecionado por lista fixa de clientes/layouts suportados.

A importação é determinística: não existe DE/PARA, configuração de colunas, cadastro de clientes, fuzzy match ou tentativa inteligente de localizar layouts alternativos. Se a estrutura não bater com o layout esperado, o sistema deve bloquear a importação e informar quais colunas não foram encontradas, incluindo a aba e a linha de cabeçalho validadas quando possível.

Arquivos reais de teste ficam em `docs/XLS de Teste Import/`. A fonte de verdade funcional fica em `docs/PRD/`.

## 4. Regras Críticas

A chave única de vínculo da V1 é:

```text
Base GRL053:
CONTR. CLIENTE + NOTA

Complementar Inpasa:
Nr Contr Original + Número NF

Complementar FS:
Pedido + Nº Nota Fiscal
```

Regras obrigatórias:

- **Somente `MOD = EXP` no GRL053 entra na análise.** Outras modalidades são ignoradas antes do matching e não geram “Base inválida”.
- **Placa não faz parte do vínculo.** Ela pode gerar alerta visual, mas nunca define match.
- **Peso não gera erro.** Peso fiscal e peso físico são apenas informativos e não devem ser comparados como divergência operacional.
- **O sistema é determinístico.** O mesmo arquivo de entrada deve produzir o mesmo resultado sempre.
- **Não há heurísticas.** O sistema não tenta “achar parecido”.
- **Não há fuzzy match.** Contrato e nota precisam bater após a normalização definida nos PRDs.
- **Não há IA.** Nenhuma decisão de matching depende de modelo, probabilidade ou inferência.
- **Não há correção automática.** Se o arquivo estiver errado, o usuário deve corrigir na origem.

Status esperados na conferência:

- Vínculo OK
- Contrato não encontrado
- Nota não encontrada
- Nota vinculada a outro contrato
- Contrato vinculado a outra nota
- Duplicidade

---

## 5. Arquitetura da V1

A V1 prioriza simplicidade operacional. O GRL053 permanece local e sem persistência. O GRL019 usa React no navegador e Lovable Cloud (PostgreSQL, RPCs e Edge Function `team-login`) para persistência e autorização. A Fase 3 introduziu a persistência; as fases 06–09 evoluíram o cadastro de contratos, o controle de volume e datas e a integração bancária. O relatório completo fica somente na importação vigente; linhas e metadados necessários ao cadastro acumulado e pendências são retidos. Extratos OFX são normalizados antes de gravar; não guardar arquivo bruto. A confirmação e o estorno são transacionais, com validação de revisão, saldo e idempotência. A senha única e a sessão atestada protegem o módulo; a segregação por cooperativa é operacional, não autorização individual.

A implementação atual usa React + Vite + TypeScript, com componentes de UI no padrão shadcn/Radix e Tailwind CSS.

---

## 6. Estrutura de Pastas

A estrutura oficial de documentação usa sempre `docs` em minúsculo.

```text
/docs
  /PRD
  /Analises
/src
  /components
  /lib
  /pages
  /test
/public
```

Pastas principais:

- `docs/PRD`: PRDs da V1, fonte de verdade do produto.
- `docs/Analises`: análises críticas e questionários de decisão.
- `src/components`: telas e componentes da aplicação.
- `src/lib`: funções de parsing, normalização, matching e exportação.
- `src/pages`: páginas roteadas pelo React Router.
- `src/test`: configuração e testes automatizados.

---

## 7. Estrutura Técnica Simplificada

Responsabilidades esperadas para futuras evoluções:

```text
/src/lib/importadores
→ parsing e validação dos arquivos

/src/lib/normalizacao
→ normalização de contrato e nota

/src/lib/matching
→ motor determinístico de conferência

/src/lib/exportadores
→ Excel/PDF

/src/components
→ UI reutilizável

/src/pages
→ telas principais
```

Essa divisão é uma referência de responsabilidade, não uma autorização para criar abstrações desnecessárias. A implementação deve continuar simples, direta e alinhada ao padrão existente do projeto.

---

## 8. Decisões Consolidadas da V1

Estas decisões do GRL053 devem ser preservadas para evitar regressões futuras. As regras específicas do GRL019, inclusive a persistência implementada, estão no PRD-06:

- Matching usa **somente** contrato cliente + nota fiscal.
- Placa nunca altera o status principal.
- Peso nunca gera erro.
- Sem fuzzy match.
- Sem IA.
- Sem heurística.
- Sem DE/PARA.
- Sem cadastro dinâmico ou DE/PARA de layouts; apenas layouts fixos homologados.
- Sem persistência.
- Sem backend.
- Sem banco de dados.
- Sem histórico.
- Sem auto correção de dados.
- Layout fixo e determinístico.
- GRL053 filtrado por `MOD = EXP` antes do matching.
- Cliente complementar escolhido por lista fixa de layouts: Inpasa e FS.
- `EMPRESA` do GRL053 é usada apenas para contexto visual da análise, não para matching.

---

## 9. Limitações Conhecidas da V1

As limitações abaixo são comportamento esperado do GRL053 e, quanto aos dados operacionais e financeiros, também do GRL019 até a Fase 2, não bug. As preferências de colunas do GRL019 já são salvas localmente:

- Atualizar a página perde toda a análise.
- Fechar a aba perde toda a análise.
- Não existe recuperação automática.
- Não existe salvamento local.
- Não existe sincronização.

---

## 10. Filosofia de Implementação

O projeto prioriza:

- previsibilidade
- explicabilidade
- simplicidade
- rastreabilidade
- confiança operacional

A V1 **não tenta ser inteligente**. Ela tenta ser confiável.

Toda alteração deve favorecer comportamento fixo, determinístico e explicável. Se uma regra permitir múltiplas interpretações, a decisão deve ser documentada antes da implementação.

A V1 deve permanecer:

```text
Simples
Determinística
Explicável
Confiável
```

---

## Como rodar localmente

Pré-requisito: Node.js compatível com o projeto.

```bash
npm install
npm run dev
```

Comandos úteis:

```bash
npm run build
npm run lint
npm run test
```

### Controle de migrations

Consultar [docs/MIGRATIONS.md](docs/MIGRATIONS.md) para o checkpoint por ambiente, evidências de aplicação, diagnóstico e procedimento permanente. Não confundir a última migration versionada com a última verificada no banco real.

### Validação local da persistência GRL019

Execute `node scripts/test-grl019-db.mjs` com Docker disponível. O script cria um PostgreSQL 17 descartável, sem rede, aplica a cadeia até 0013 e valida as permissões e as regras financeiras com dados sintéticos. As tabelas ficam em `drizzle/schema.ts` e as funções, privilégios e transições de dados ficam no SQL incremental. Os snapshots vazios de 0000 e 0001 fazem parte do histórico.

A 0003 promove somente os contratos aprovados no relatório vigente na 0002. Registros legados sem chaves aprovadas precisam de reimportação. A 0005 acrescenta datas e frações volumétricas às alocações. A 0009 integra o extrato ao histórico sobre a cadeia até 0008 e a função `team-login` compatível com sessões atestadas. A 0010 exige revisão para possíveis baixas manuais duplicadas e verifica a situação bancária na exportação. As migrations 0011 e 0012 registram vínculos comerciais e divergências no GRL019. A 0013 depende dessas estruturas e da sessão atestada para validar as novas operações OFX. Verifique o histórico do ambiente antes de aplicar migrations. [Checkpoint de migrations](docs/MIGRATIONS.md)
