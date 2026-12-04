# PRD-06 — Conciliação Bancária GRL019 (V1)

**Situação:** especificação inicial em elaboração — 04/12/2026.
**Escopo:** documentação de requisitos, não autorização para implementação.
**Dependências:** módulo independente do GRL053. Preservar PRD-01 a PRD-05 e regras homologadas existentes.

## 1. Contexto e objetivo

A trading/armazém paga à cooperativa pela comercialização de grãos. A cooperativa identifica os agricultores e contratos correspondentes e encaminha a apuração ao financeiro para repasse. Hoje o responsável recebe uma foto do extrato pelo WhatsApp, extrai o GRL019 (relatório geral de contratos) do Maxicon, edita/resume o Excel, confere e envia o resultado junto com a mesma foto ao financeiro.

O novo módulo substituirá a edição manual da planilha por conferência assistida. Não será ERP financeiro nem executará pagamentos.

## 2. Decisões confirmadas

- Dois módulos independentes no aplicativo: Conferência de Contratos (GRL053) e Conciliação Bancária (GRL019). Compartilhar componentes e utilitários quando conveniente, sem acoplar estados, regras, importações ou exportações.
- Importar o GRL019 original sem edição prévia.
- A foto permanece no fluxo externo: WhatsApp e encaminhamento ao financeiro. Não importar, anexar, armazenar ou transcrever extratos.
- Informar somente o valor recebido de referência em BRL para a pesquisa. Não criar lançamento bancário nem exigir banco, conta, documento ou data bancária.
- Usar a trading/cliente comercial vinculada ao agricultor como filtro prioritário, em conjunto com contrato vinculado e valor. Oferecer seleção de empresa a partir do próprio GRL019, sem cadastro manual.
- Exibir candidatos, permitir pesquisa, seleção manual, conciliação parcial/integral e distribuição entre contratos; confirmação explícita pelo usuário.
- Permitir trabalhar sucessivos valores de referência (inclusive de diferentes tradings numa mesma foto), mantendo as seleções confirmadas na sessão.
- Exportar Excel consolidado, resumido, dos itens confirmados para o financeiro. A foto original é encaminhada separadamente pelo usuário.
- Fora da V1: cadastro de extratos/contas bancárias, OCR, IA, integração bancária/WhatsApp/Maxicon, execução de pagamentos e módulo completo de contas a pagar/receber.

## 3. Fluxo operacional

1. Acessar GRL019 e importar o relatório original.
2. Conferir cooperativa/contexto e selecionar, se conhecida, a trading/cliente pagadora.
3. Digitar o valor observado na foto (exemplo fictício: R$ 2.550,00).
4. Examinar candidatos da trading selecionada, ordenados por correspondência de valor; refinar por agricultor, contrato e demais filtros.
5. Selecionar um ou mais contratos, informar a parcela atribuída a cada um e revisar diferenças.
6. Confirmar a conciliação. Se houver outro pagamento, iniciar nova referência sem apagar itens anteriores confirmados.
7. Exportar a consolidação; encaminhar Excel e foto ao financeiro fora do aplicativo.

## 4. Importação e mapeamento preliminar

Amostra original: aba Plan1, cabeçalho na linha 7, 58 colunas. A planilha trabalhada tem 27 colunas e cabeçalho na linha 6. As extrações não são necessariamente do mesmo período; não presumir transformação integral linha a linha. Layout fixo, validação explícita de estrutura e mensagens claras. Obrigatoriedade das colunas e suporte a XLS além de XLSX serão homologados com novas amostras.

| Coluna | Cabeçalho exato | Finalidade proposta |
|---|---|---|
| A | CONTRATO | Contrato MX |
| B | STATUS CONTRATO | Situação operacional |
| C | COD.CLIFOR | Código da contraparte |
| D | NOME/RAZÃO SOCIAL | Identificação |
| E | CPF/CNPJ | Identificação fiscal |
| N | DESC.ITEM | Produto |
| O | COD.EMPRESA | Código da cooperativa |
| P | EMPRESA | Cooperativa |
| Q | ANO SAFRA | Safra |
| R | DATA EMISSÃO | Emissão |
| S | DATA VENCTO | Vencimento |
| U | DATA PAGAMENTO | Data informada pelo ERP, não comprovação bancária |
| V | MOEDA | Moeda contratual |
| W | TP FATURAMENTO | Recebimento/expedição |
| AA | PESO CONTRATADO | Quantidade contratada |
| AB | PESO ENTREGUE | Quantidade entregue |
| AD | SALDO À RECEBER | Não tratar como saldo monetário sem homologação |
| AE | SALDO À FIXAR FINANC | Semântica a validar |
| AI | PREÇO UNIT. S/ICMS | Preço |
| AJ | VALOR NEGOCIAÇÃO | Valor negociado, não necessariamente devido |
| AK | TP FRETE | Condição de frete |
| AM | OBSERVAÇÃO ADICIONAL | Informação complementar |
| AN | PESO PAGAMENTO | Peso de pagamento |
| AS | CONTRATO VINCULADO | Vínculo MX |
| AT | CLIFOR CONTR. VINCULADO | Trading/cliente vinculado |
| AU | VALOR CONTR. VINCULADO | Valor vinculado, não necessariamente devido |

### 4.1. Vínculo comercial e filtro prioritário

Proposta a homologar: importar recebimentos e expedições; listar recebimentos dos agricultores como unidade de trabalho e enriquecer pelo contrato de expedição vinculado quando disponível. Não somar as duas pontas como operações financeiras independentes. Não aplicar MOD = EXP do GRL053 ao GRL019.

Para cada contrato de agricultor, preservar contrato MX (A), contraparte (D), contrato MX vinculado (AS), nome da trading vinculada (AT) e valor vinculado (AU). Se o vínculo puder ser resolvido na extração, conferir o registro de expedição correspondente e seus dados fiscais. Isolar por cooperativa; validar identidade e cardinalidade do vínculo, sem presumir unicidade global.

A seleção Trading / Cliente deve usar os nomes efetivamente importados (ex.: Cargill, Inpasa, FS e Bunge), com busca e opção Todas. Quando houver empresa selecionada, restringir candidatos a ela antes de ordenar por diferença de valor; não oferecer contratos de outra trading como correspondência válida. Vínculo ausente ou ambíguo deve gerar alerta, nunca inferência automática. Preservar nomes originais; normalização determinística de espaços/caixa é permitida, sem agrupar filiais ou nomes semelhantes sem regra homologada. Não confundir trading vinculada com agricultor, corretor ou vendedor/comprador do ERP.

### 4.2. Campos da planilha editada

CONTRATO CLIENTE, PTAX e REAIS não têm equivalência direta integral comprovada no original. REAIS mistura situações de frete/pagamento e valores; separar conceitos após homologação. Não presumir que NR. BOLETA/CONTRATO BMF seja o contrato comercial externo.

## 5. Pesquisa assistida e conciliação

- Comparação determinística: dentro dos filtros aplicados, destacar valores exatos e ordenar candidatos pela diferença absoluta em BRL. Mostrar valor de origem, moeda e diferença. Campo financeiro de referência e eventual tolerância ainda dependem de homologação. Nunca confirmar automaticamente.
- Exemplo fictício: Cargill selecionada, referência R$ 2.550,00. Um contrato Cargill de R$ 2.550,00 tem diferença zero; outro de R$ 2.548,75 tem diferença R$ 1,25. Um contrato FS de R$ 2.550,00 não é candidato quando Cargill está selecionada.
- Filtros e pesquisa manual disponíveis mesmo sem candidato exato. Não ocultar pagamentos parciais, contratos sem valor comparável ou vínculos incompletos; sinalizá-los para revisão.
- Contratos em moeda estrangeira: comparar em BRL somente com taxa válida e explicitamente informada/validada. Câmbio efetivo calculado do recebimento não equivale necessariamente à PTAX nem prova quitação.
- Uma referência pode ser distribuída entre vários contratos; um contrato pode receber diversas parcelas. Não confundir entrega física ou status Atendido com quitação.
- Separar valor negociado, valor vinculado, valor devido (quando conhecido), valor conciliado, saldo e valor líquido de repasse. Não presumir que todo recebimento seja repassado integralmente.
- Valores BRL em centavos ou decimal exato. Bloquear alocação negativa, duplicação da mesma alocação e distribuição acima da referência. Mostrar total selecionado, diferença e saldo não distribuído. A regra de confirmação de referência incompleta deve ser homologada; não exportar pendências como valores liberados.
- Permitir corrigir/desfazer antes da exportação. Estados propostos: não conciliado, parcial, integral (somente com base devida conhecida), divergência/pendência. A confirmação é da análise, não da liquidação bancária nem da execução de pagamento.
- Não prometer detecção de TED duplicada entre sessões: sem identificador do lançamento e histórico não é possível garantir essa proteção. Não introduzir cadastro de extrato para resolver esse limite na V1.

## 6. Tela operacional proposta

Uma tela desktop-first no padrão visual existente, com navegação independente de GRL053, importação, filtros compactos, KPIs, tabela paginada, seleção por checkbox, painel de detalhes e exportação. Não redesenhar o módulo existente.

- Entrada de valor de referência em BRL e seletor pesquisável Trading / Cliente, ambos de acesso rápido.
- Busca por agricultor, código/CPF/CNPJ, contrato MX, contrato vinculado, trading; demais filtros por safra, produto, moeda, datas do ERP, status e faixa de valor.
- Grid: seleção, situação, agricultor, contrato MX, trading vinculada, contrato vinculado, moeda, valor negociado/vinculado, valor comparável quando conhecido, diferença e valor atribuído. Dados auxiliares no drawer.
- KPIs: referência ativa, valor distribuído, diferença restante, número de contratos selecionados/confirmados e pendências. Distinguir totais da referência e totais da sessão; KPIs de resultados refletem os filtros sem alterar a referência ativa.
- Permitir ordenar/paginar o conjunto filtrado completo, manter seleções entre páginas e mostrar resumo de valores selecionados mesmo fora do filtro atual.
- Estados vazio, carregando, erro de layout, sem candidatos e vínculo ausente. Ações de confirmar, desfazer, nova referência, limpar sessão com confirmação e exportar Excel. Nova referência não limpa conciliações anteriores.

## 7. Exportação

Proposta: Excel com resumo por agricultor e detalhamento por contrato/conciliação. Colunas candidatas: cooperativa, agricultor, contrato MX, trading, contrato vinculado, produto, safra, moeda, valores originais, taxa aplicada quando pertinente, parcela conciliada BRL, situação e observações. Agrupamento final e valor líquido de repasse dependem de validação operacional. Não incluir data/documento bancário fictícios nem anexar a foto. Não apresentar valores a pagar como definitivos se regras de repasse não estiverem homologadas. Exportar somente itens explicitamente confirmados; pendências, se exportadas para análise, devem ficar separadas e identificadas. Usar dados fictícios em exemplos públicos.

## 8. Persistência e limites

A arquitetura atual do GRL053 é em memória; preservá-la. O novo módulo deve funcionar em sessão independente. Persistência entre dias ainda é decisão em aberto: avaliar arquivo de sessão exportável/restaurável ou armazenamento com autenticação e controle de acesso se necessário. Não criar banco, login ou migrations sem decisão específica. Sem histórico, não é possível garantir saldo acumulado de parcelas anteriores ou evitar repetição entre sessões. Não inferir saldo financeiro do GRL019. Reimportação não deve apagar silenciosamente conciliações; regra de atualização e identidade precisa ser definida antes de implementar.

## 9. Questões pendentes de homologação

1. Qual campo/cálculo é a referência financeira correta: VALOR NEGOCIAÇÃO, VALOR CONTR. VINCULADO, valor por peso entregue ou outro?
2. Existem descontos de frete, tributos, taxa administrativa ou outras retenções para repasse?
3. Como são tratadas moedas, câmbio informado e PTAX? Qual taxa permite comparar valores e definir integralidade?
4. Qual origem do contrato comercial externo e quais filtros do Maxicon geram o GRL019 adequado?
5. Confirmar cardinalidade dos vínculos, modalidades, códigos e comportamento com registros de várias cooperativas/filiais.
6. Como recuperar parcelas anteriores, saldos iniciais, conciliações entre dias e atualizações do GRL019? Decidir persistência.
7. Confirmar tratamento de diferença residual, tolerância e pagamentos parciais.
8. Validar layout final do Excel com o financeiro e distinguir valor recebido de valor efetivamente autorizado para repasse.
9. Confirmar se existe demonstrativo comercial adicional além da foto e se será utilizado sem cadastro de extrato.

## 10. Critérios de aceite preliminares

- Importar layout original validado sem edição manual; não alterar comportamento do GRL053.
- Selecionar trading importada e digitar apenas valor de referência; mostrar candidatos daquela trading, incluindo valor exato e diferença.
- Contrato de outra trading com valor idêntico não aparece como candidato no filtro ativo.
- Permitir seleção e distribuição integral/parcial, inclusive várias referências e vários contratos na mesma sessão.
- Não somar moedas sem conversão válida, não extrapolar referência, não confirmar automaticamente, não perder confirmações silenciosamente.
- Exportar itens confirmados com identificação de agricultor/trading/contrato, valores e totais coerentes, sem extrato ou anexo obrigatório.
- Testes proporcionais com fixtures sintéticas: mesmo valor em tradings distintas, vínculo ausente/ambíguo, moedas distintas, parcial, múltiplos contratos, múltiplas referências, limites de centavos, exportação e regressão GRL053.

## 11. Evolução da documentação

PRD-06 concentra a especificação inicial. Após homologar as pendências, detalhar PRD-07 (importação), PRD-08 (motor), PRD-09 (tela) e PRD-10 (exportação), sem duplicar regras. Atualizar README distinguindo funcionalidades implementadas e planejadas. Nenhum dado pessoal, extrato ou planilha real deve ser incluído no repositório público nesta etapa.
