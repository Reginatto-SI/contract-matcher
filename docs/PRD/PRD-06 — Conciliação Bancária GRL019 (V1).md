# PRD-06 — Conciliação Bancária GRL019 (V1)

**Situação atual — 07/12/2026:** fases 06–09 implementadas e integradas à `main` (PRs #37–#40); homologação funcional final da Fase 09 pendente. Fase 10 aprovada em escopo pelo responsável, com início da 10.1 autorizado; ainda não implementada.
**Escopo:** regras de negócio, implementação e histórico de decisões; não autoriza publicação ou aplicação de migrations.
**Dependências:** módulo independente do GRL053. Preservar PRD-01 a PRD-05 e regras homologadas existentes.

**Como ler este PRD:** a seção 13 consolida a base implementada do GRL019 e o estado das fases 06–09, incluindo o roteiro de homologação. A seção 14 registra os requisitos aprovados para a evolução da experiência operacional (Fase 10), não funcionalidade já entregue. Em caso de divergência, prevalecem suas decisões sobre cadastro acumulado, volume, datas, OFX e integração bancária. As seções 1–12 registram a especificação inicial e a evolução das fases anteriores; referências a relatório único, ausência de extrato ou data bancária, exportação de duas abas e migrations ainda pendentes naquele momento são históricas. Regras financeiras e de segurança não alteradas continuam válidas. Consultar também README, AGENTS.md e código da `main`.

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
- Permitir trabalhar sucessivos valores de referência (inclusive de diferentes tradings numa mesma foto), mantendo as seleções confirmadas na sessão e recuperando as conciliações confirmadas de dias anteriores.
- Valor financeiro de referência homologado: coluna AJ (VALOR NEGOCIAÇÃO), na moeda da coluna V. AU permanece informativa. Não calcular fretes, descontos, tributos, taxas administrativas ou outras deduções na V1.
- Contratos em USD: PTAX negociada no fechamento/data do pagamento, informada livremente pelo usuário. A PTAX de R$ 4,00 usada internamente no Maxicon não é a taxa de liquidação e não deve ser aplicada na conciliação.
- Persistência homologada no Lovable Cloud exclusivamente para o módulo GRL019, com histórico de conciliações e parcelas. GRL053 permanece em memória.
- Decisão revisada em 04/12/2026: o GRL019 é protegido por uma **senha única da equipe**, validada no servidor, sem e-mail, cadastro, perfis ou autenticação individual. GRL053 e Central continuam com acesso direto. Decisão anterior (sem nenhuma senha) substituída porque deixaria CPF/CNPJ e valores públicos.
- Registro histórico da decisão anterior: a V1 não terá login, cadastro de usuários, senhas, perfis nem autenticação individual no aplicativo. A Fase 3 contempla somente a persistência e as proteções técnicas necessárias, sem alterar o fluxo operacional. Autenticação individual poderá ser avaliada em versão futura.
- Implantação simples: iniciar o histórico a partir do uso do módulo, sem exigir saldo inicial, recebimentos retroativos, baixa simulada ou saneamento prévio dos contratos. Ajustes pontuais/encerramento de contratos legados poderão ser especificados posteriormente, se houver necessidade operacional.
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
| AJ | VALOR NEGOCIAÇÃO | Referência financeira homologada, na moeda de V |
| AK | TP FRETE | Condição de frete |
| AM | OBSERVAÇÃO ADICIONAL | Informação complementar |
| AN | PESO PAGAMENTO | Peso de pagamento |
| AS | CONTRATO VINCULADO | Vínculo MX |
| AT | CLIFOR CONTR. VINCULADO | Trading/cliente vinculado |
| AU | VALOR CONTR. VINCULADO | Valor vinculado informativo; não substitui AJ |

### 4.1. Vínculo comercial e filtro prioritário

A identificação comercial usa as duas pontas do GRL019 na mesma cooperativa. A unidade financeira continua sendo o recebimento do agricultor. A expedição fornece somente a evidência da trading: número MX vinculado, CLIFOR, razão social e CNPJ.

O relatório bruto disponível confirmou vínculos recíprocos pelos contratos MX e a apresentação das duas contrapartes como `código - razão social` em `CLIFOR CONTR. VINCULADO`. A Fase 10.2 confere as duas pontas e a unicidade na extração, aceitando também o código ou o nome exato quando a contraparte está em campo simples. `CONTRATO CLIENTE` continua sendo a referência comercial visível ao operador. A identificação fiscal da trading vem de `CPF/CNPJ` na expedição vinculada. Ver seção 14.3.

A seleção Trading / Cliente deve usar os cadastros efetivamente importados (ex.: Cargill, Inpasa, FS e Bunge), com busca, seleção múltipla e opção Todas (filtro vazio). Permitir marcar ou desmarcar todos os resultados da busca sem alterar as escolhas fora dela, limpar o filtro e preservar os códigos distintos. Com um ou mais cadastros selecionados, restringir a pesquisa à união desses cadastros e atualizar os KPIs e a paginação. O filtro não altera a seleção de contratos nem a regra financeira: cada conciliação continua restrita a uma única cooperativa e trading pagadora. Não agrupar automaticamente filiais. Vínculo ausente ou ambíguo deve gerar alerta, nunca inferência automática. Preservar nomes originais; normalização determinística de espaços/caixa é permitida, sem agrupar filiais ou nomes semelhantes sem regra homologada. Não confundir trading vinculada com agricultor, corretor ou vendedor/comprador do ERP.

### 4.2. Campos da planilha editada

CONTRATO CLIENTE, PTAX e REAIS não têm equivalência direta integral comprovada no original. REAIS mistura situações de frete/pagamento e valores; separar conceitos após homologação. Não presumir que NR. BOLETA/CONTRATO BMF seja o contrato comercial externo.

## 5. Pesquisa assistida e conciliação

- Comparação determinística: dentro dos filtros aplicados, destacar os saldos exatos e ordenar candidatos pela diferença absoluta em BRL. O saldo parte de AJ (VALOR NEGOCIAÇÃO) e deduz as parcelas confirmadas no módulo. A confirmação exige igualdade em centavos e ação explícita do usuário.
- Exemplo fictício: Cargill selecionada, referência R$ 2.550,00. Um contrato Cargill de R$ 2.550,00 tem diferença zero; outro de R$ 2.548,75 tem diferença R$ 1,25. Um contrato FS de R$ 2.550,00 não é candidato quando Cargill está selecionada.
- Filtros e pesquisa manual disponíveis mesmo sem candidato exato. Não ocultar pagamentos parciais, contratos sem valor comparável ou vínculos incompletos; sinalizá-los para revisão.
- Contratos em BRL: valor esperado = AJ. Contratos em USD: valor esperado em BRL = AJ em USD × PTAX negociada informada pelo usuário. Na amostra original, AJ já contém o valor na moeda V; não dividir AJ por 4,00 nem converter duas vezes. Não assumir a taxa interna do Maxicon como taxa válida; exigir taxa positiva, com precisão suficiente para preservar o fechamento, editável antes de confirmar. Sem taxa, manter contrato pesquisável, mas não classificá-lo por diferença monetária em BRL. Câmbio efetivo calculado do recebimento não equivale necessariamente à PTAX nem prova quitação.
- Proposta técnica para parcelas em USD: armazenar por alocação o valor recebido em BRL, PTAX aplicada e equivalente em USD (BRL ÷ PTAX); acumular parcelas na moeda contratual e comparar com AJ. Calcular saldo em USD sem reprecificar parcelas históricas; converter saldo pela taxa atual somente para nova conferência. A regra aplicada na Fase 2 está registrada na seção da conciliação em sessão.
- Uma referência pode ser distribuída entre vários contratos; um contrato pode receber diversas parcelas. Não confundir entrega física ou status Atendido com quitação.
- Separar valor negociado (AJ), valor vinculado (AU, informativo), valor conciliado e saldo na moeda contratual. Fretes, descontos, tributos e taxas administrativas ficam fora do cálculo desta versão; exportar o valor bruto conciliado, sem qualificá-lo como líquido a pagar ou pagamento executado.
- Valores BRL em centavos ou decimal exato. Bloquear alocação negativa, duplicação da mesma alocação e distribuição acima da referência. Mostrar total selecionado, diferença e saldo não distribuído. Na Fase 2, somente uma referência integralmente distribuída pode ser confirmada.
- Permitir corrigir/desfazer antes da exportação. Estados propostos: não conciliado, parcial, integral (somente com base devida conhecida), divergência/pendência. A confirmação é da análise, não da liquidação bancária nem da execução de pagamento.
- Persistir referências internas e alocações confirmadas, com identificadores próprios e proteção contra gravação repetida da mesma operação. Não prometer detecção de TED duplicada entre sessões: sem identificador bancário não é possível garantir que dois valores iguais correspondam ao mesmo depósito. Não introduzir cadastro de extrato para resolver esse limite na V1.

## 6. Tela operacional proposta

Uma tela desktop-first no padrão visual existente, com navegação independente de GRL053, importação, filtros compactos, KPIs, tabela paginada, seleção por checkbox, painel de detalhes e exportação. Não redesenhar o módulo existente.

- Entrada de valor de referência em BRL e seletor pesquisável Trading / Cliente, ambos de acesso rápido. O valor recebido aplica os separadores de milhar durante a digitação, usa vírgula para os centavos e completa duas casas decimais ao sair do campo. Digitar 1000000 significa R$ 1.000.000,00, sem deslocar os dígitos para centavos. Campo PTAX negociada livre para a conferência de USD; permitir taxa específica por alocação quando necessário, sem alterar taxas já confirmadas.
- Busca por agricultor, código/CPF/CNPJ, contrato MX, contrato vinculado, trading; demais filtros por safra, produto, moeda, datas do ERP, status e faixa de valor.
- Grid: seleção, situação, agricultor, contrato MX, trading vinculada, contrato vinculado, moeda, valor negociado/vinculado, valor comparável quando conhecido, diferença e valor atribuído. Dados auxiliares no drawer.
- KPIs: referência ativa, valor distribuído, diferença restante, número de contratos selecionados/confirmados e pendências. Distinguir totais da referência e totais da sessão; KPIs de resultados refletem os filtros sem alterar a referência ativa.
- Permitir ordenar/paginar o conjunto filtrado completo, manter seleções entre páginas e mostrar resumo de valores selecionados mesmo fora do filtro atual.
- Estados vazio, carregando, erro de layout, sem candidatos e vínculo ausente. Ações de confirmar, consultar histórico, nova referência, limpar rascunho com confirmação e exportar Excel. Nova referência ou limpeza de rascunho não apaga conciliações persistidas. Correções de registros confirmados exigem rastreabilidade e regra de estorno/retificação a detalhar.

### Fase 1.2 — personalização homologada da tabela

- A importação usa a primeira aba, com cabeçalhos na linha 7. O modal mantém a análise anterior até concluir uma nova importação válida. Os quatro KPIs refletem os filtros sobre os candidatos de recebimento e exibem um traço antes da importação.
- Cada candidato mantém em memória os valores e os cabeçalhos originais do Maxicon, incluindo colunas adicionais à amostra de 58 campos. A pesquisa global e o painel de detalhes incluem campos ocultos. As colunas calculadas são identificadas como dados do sistema.
- A visão padrão exibe SITUAÇÃO DA ANÁLISE (sistema), CONTRATO, NOME/RAZÃO SOCIAL, CLIFOR CONTR. VINCULADO, CONTRATO VINCULADO, MOEDA, VALOR NEGOCIAÇÃO, VALOR CONVERTIDO (sistema) e DIFERENÇA (sistema). O usuário pode buscar colunas, exibir ou ocultar, reordenar, fixar à esquerda e restaurar o padrão. A tabela aplica a ordenação ao conjunto filtrado antes de paginar. A ordem inicial continua seguindo a proximidade da referência quando informada.
- O navegador guarda somente os identificadores de coluna, a ordem, a visibilidade e a fixação. Relatórios com colunas diferentes reaproveitam as preferências compatíveis. Arquivos, valores, filtros e dados pessoais ficam em memória.
- A personalização se aplica à apresentação e à pesquisa. AJ, PTAX e as regras de vínculo comercial conservam o mapeamento fixo homologado.

### Fase 2 — conciliação simplificada em sessão

- Em `/grl019`, pesquise, marque contratos na primeira coluna fixa e confira a distribuição na própria tabela. Seleções sobrevivem à busca, aos filtros e à paginação. A opção **Ver selecionados** reúne toda a seleção e o botão **Limpar seleção** descarta o rascunho. As colunas **PTAX NEGOCIADA**, **VALOR A CONCILIAR** e **SALDO DO CONTRATO NO MÓDULO** integram o gerenciador e ficam disponíveis durante a seleção. Os demais campos originais continuam disponíveis pelo gerenciador.
- O primeiro contrato selecionado estabelece a cooperativa e a trading pagadora (AT — CLIFOR CONTR. VINCULADO). Uma referência reúne contratos de uma única cooperativa e uma única trading, independentemente dos filtros. O contexto da cooperativa prioriza COD.EMPRESA (O) e usa o nome normalizado quando o código falta e a associação é inequívoca. Um nome associado a vários códigos exige identificação por código. Vínculo ausente ou cabeçalho AT duplicado impede a seleção e gera alerta. Confirmar, limpar ou desmarcar todos os contratos libera o contexto.
- O sistema sugere o menor valor entre o saldo convertível do contrato e o valor recebido ainda disponível para distribuir. Sugestões usam a ordem de seleção e reservam primeiro os valores editados manualmente. Para USD, a PTAX da linha prevalece sobre a comum e aceita até seis casas decimais. BRL usa AJ diretamente.
- Valores recebidos e atribuídos são registrados em centavos de BRL, com até duas casas na entrada. A confirmação exige soma exatamente igual à referência, valores positivos e saldo suficiente. A comparação de centavos usa zero tolerância.
- O saldo usa AJ em centavos na moeda original. Parcelas em USD guardam o equivalente em milionésimos de dólar pela PTAX utilizada, com arredondamento ao mais próximo e empate para cima. A tabela mostra saldos com duas casas e disponibiliza o valor exato em USD no campo de saldo e no histórico. O teto de uma parcela USD é o saldo convertido pela PTAX e arredondado ao centavo de BRL. Uma atribuição exatamente igual a esse teto abate o saldo USD integral. Uma atribuição menor usa a conversão inversa. O valor atribuído em BRL fica intacto em ambos os casos.
- A pesquisa por valor, a diferença e a ordem inicial usam o **SALDO DISPONÍVEL EM BRL**, separado do **VALOR NEGOCIAÇÃO (AJ)** original. Para USD, a conversão usa a PTAX vigente da linha. Contratos integrais continuam consultáveis na tabela e ficam fora dos KPIs de candidatos disponíveis e correspondências exatas.
- Na sessão, a chave preferencial é **COD.EMPRESA (O) + CONTRATO (A)**. Uma alteração no nome da cooperativa com o mesmo código preserva o saldo. Quando o código falta, usa-se o nome normalizado da cooperativa apenas se a associação for inequívoca. Uma reimportação com código pode recuperar um registro anterior identificado pelo nome; a sessão conserva os identificadores históricos já associados. Identificações incompletas ou duplicadas, moedas desconhecidas e conflitos de identidade, moeda, AJ, AS ou AT bloqueiam a conciliação até revisão na origem.
- A reimportação mantém o histórico da sessão e limpa a seleção anterior.
- A confirmação grava a referência, as parcelas, a moeda e a PTAX aplicada, e atualiza o saldo e a situação parcial ou integral. Desfazer uma conciliação inteira, após confirmação, restitui as parcelas na moeda contratual. Sugestões e saldos refletem os registros que permanecem na sessão. O saldo indica somente abatimentos registrados neste módulo e parte de AJ sem exigir saldo inicial.
- (Fase 2, substituído pela Fase 3) O histórico era temporário e existia somente em memória. Persistência entre sessões e exportação pertencem às fases posteriores.

## 7. Exportação

Proposta: Excel com resumo por agricultor e detalhamento por contrato/conciliação. Colunas candidatas: cooperativa, agricultor, contrato MX, trading, contrato vinculado, produto, safra, moeda, valores originais, taxa aplicada quando pertinente, parcela conciliada BRL, situação e observações. Agrupamento final depende de validação operacional. Exportar valor bruto conciliado, sem deduções ou cálculo de líquido a pagar. Incluir PTAX efetivamente aplicada e valor na moeda contratual para USD. Não incluir data/documento bancário fictícios nem anexar a foto. Não apresentar valores a pagar como definitivos se regras de repasse não estiverem homologadas. Exportar somente itens explicitamente confirmados; pendências, se exportadas para análise, devem ficar separadas e identificadas. Usar dados fictícios em exemplos públicos.

### Fase 1.1 — Acesso ao módulo

A Central de Módulos (`/`) oferece acesso direto ao GRL019 (`/grl019`) e ao GRL053 (`/grl053`). O cabeçalho do GRL019 indica processamento local e apresenta uma ação de retorno à Central. A saída com dados em andamento exige confirmação de descarte.

## 8. Persistência e limites

Na Fase 2, importação, pesquisa, parcelas e histórico da sessão do GRL019 usam apenas a memória do navegador. A persistência em nuvem está prevista para a Fase 3 do GRL019, sem autenticação individual no aplicativo. A Central e o GRL053 têm rotas independentes, com acesso direto.

A arquitetura atual do GRL053 é em memória; preservá-la. O novo módulo GRL019 terá persistência no Lovable Cloud, conforme decisão de 04/12/2026, para recuperar conciliações e parcelas de dias anteriores. Não cadastrar extratos, bancos ou comprovantes. A persistência é de contratos importados, referências internas de análise e alocações confirmadas, não de lançamentos bancários.

Modelo conceitual proposto (não constitui schema homologado): contratos GRL019 identificados por cooperativa e chave MX validada; referências de conciliação com valor BRL, contexto de trading e identificador interno; alocações vinculando referência e contrato, com moeda, valor BRL, valor na moeda contratual, PTAX usada, data/hora de registro e situação. Preservar snapshot dos valores utilizados na confirmação. Histórico deve sobreviver a recarga, fechamento da aba, mudança de módulo e reimportação. Reimportar dados atualizados sem apagar histórico nem reprecificar parcelas confirmadas; divergências de identidade e mudança de AJ exigem revisão explícita. Não exigir saldo inicial nem importar pagamentos anteriores à implantação. O saldo de referência do módulo é AJ menos as parcelas registradas no próprio sistema (na moeda contratual); não representa necessariamente o saldo financeiro real do contrato. A interface e exportação devem explicitar essa limitação. Ausência de registro não significa ausência de recebimento anterior; não classificar automaticamente como dívida em aberto. Permitir iniciar a operação sem conciliação retroativa. Eventual desconsideração/encerramento de contratos legados ou ajuste pontual fica para evolução, com regra própria; não simular recebimentos nem exportar baixas fictícias. Proteger gravações concorrentes e duplicação de uma mesma alocação por transação/idempotência.

### Fase 3 — persistência sem login no aplicativo

- O usuário acessa a Central, o GRL053 e o GRL019 sem cadastro, login, senha, perfis de usuário ou nova etapa de identificação individual. Não exigir autoria individual nem atribuir registros a uma identidade fictícia; manter identificadores de operação, data/hora, snapshots, histórico e rastreabilidade das retificações/estornos.
- Persistir os dados importados do GRL019, suas referências confirmadas e alocações no Lovable Cloud, mantendo as regras financeiras da Fase 2. Rascunhos, filtros e seleção temporária continuam em memória; preferências de colunas continuam locais. Preservar idempotência, transações, validação no servidor e isolamento lógico por cooperativa.
- Ausência de login no aplicativo não autoriza acesso público irrestrito ao banco ou à API. Para dados reais, validar uma proteção de acesso interno efetiva, inclusive às operações de leitura e escrita, sem exigir autenticação individual dentro da aplicação. Manter RLS e privilégios mínimos, negar acesso anônimo público aos dados financeiros e pessoais e não expor credenciais privilegiadas no frontend. Uma URL pouco divulgada, proteção apenas da interface ou chave pública não é controle suficiente.
- Se o ambiente atual não oferecer uma forma comprovadamente segura de restringir o acesso sem login no aplicativo, implementar e validar a persistência apenas com dados sintéticos em ambiente controlado, informar a limitação e não liberar dados reais até resolver a proteção de acesso. Não habilitar políticas públicas de leitura/escrita para contornar essa condição. Não introduzir login por iniciativa própria nesta fase.
- Não introduzir cadastro bancário, não persistir dados do GRL053, não publicar dados sensíveis. A autorização de arquitetura não constitui autorização para aplicar migrations ou acionar o Lovable nesta etapa documental.

## 9. Questões pendentes de homologação

1. Qual origem do contrato comercial externo e quais filtros do Maxicon geram o GRL019 adequado?
2. Confirmar cardinalidade dos vínculos, modalidades, códigos e comportamento com registros de várias cooperativas/filiais.
3. Definir atualização por reimportação e identidade de contrato. Saldo inicial/recebimentos retroativos dispensados na V1; eventuais ajustes de contratos legados serão tratados em evolução.
4. Homologar arredondamento, diferença residual, tolerância e cálculo de saldo de parcelas em USD com taxas distintas.
5. Validar layout final do Excel com o financeiro e distinguir valor bruto conciliado de valor efetivamente autorizado para repasse, sem calcular deduções na V1.
6. Confirmar se existe demonstrativo comercial adicional além da foto e se será utilizado sem cadastro de extrato.
7. Validar proteção efetiva do acesso interno ao módulo persistente sem login no aplicativo, isolamento por cooperativa, retificação/estorno e controle de exportação. Perfis e autenticação individual ficam fora da V1.

Decisões encerradas em 04/12/2026: AJ como referência; não calcular fretes/descontos/taxas; PTAX negociada livre no fechamento/pagamento, sem usar a taxa interna de 4,00; persistência no Lovable Cloud sem autenticação individual no aplicativo na V1.

## 10. Critérios de aceite preliminares

- Importar layout original validado sem edição manual; não alterar comportamento do GRL053.
- Selecionar trading importada e digitar apenas valor de referência; mostrar candidatos daquela trading, incluindo valor exato e diferença.
- Contrato de outra trading com valor idêntico não aparece como candidato no filtro ativo.
- Permitir seleção e distribuição integral/parcial, inclusive várias referências e vários contratos na mesma sessão.
- Usar AJ como referência; para BRL usar AJ diretamente, para USD multiplicar AJ pela PTAX informada; jamais aplicar automaticamente 4,00, nem calcular deduções. Não somar moedas sem conversão válida, não extrapolar referência, não confirmar automaticamente.
- Recuperar histórico confirmado após recarga e em dias posteriores sem exigir login no aplicativo, preservar taxa histórica e valores confirmados na reimportação, impedir gravação repetida da mesma confirmação e proteger dados de acesso indevido. Validar que acesso público anônimo à API/banco não consegue consultar ou modificar dados reais; caso a proteção interna não esteja disponível, homologar somente com dados sintéticos.
- Permitir primeira utilização e importação sem informar saldo inicial ou histórico anterior; indicar que o saldo calculado considera exclusivamente conciliações registradas no módulo. Não criar baixas fictícias nem bloquear a operação por falta de histórico legado.
- Exportar itens confirmados com identificação de agricultor/trading/contrato, valores e totais coerentes, sem extrato ou anexo obrigatório.
- Testes proporcionais com fixtures sintéticas: mesmo valor em tradings distintas, vínculo ausente/ambíguo, moedas distintas, parcial, múltiplos contratos, múltiplas referências, limites de centavos, exportação e regressão GRL053.

## 11. Evolução da documentação

PRD-06 concentra a especificação inicial. Após homologar as pendências, detalhar PRD-07 (importação), PRD-08 (motor), PRD-09 (tela) e PRD-10 (exportação), sem duplicar regras. Atualizar README distinguindo funcionalidades implementadas e planejadas. Nenhum dado pessoal, extrato ou planilha real deve ser incluído no repositório público nesta etapa.


## 10. Fase 3 — implementação inicial (04/12/2026)

Acesso
- Senha única da equipe, somente no GRL019. Validação no servidor com comparação em tempo constante; a senha não fica no código, na documentação nem nos logs.
- Limite de tentativas: 8 falhas por endereço e 40 no total a cada 15 minutos.
- A conta interna compartilhada usa credencial aleatória própria do servidor, não derivada da senha. Trocar a senha da equipe invalida todas as sessões anteriores.
- Todas as tabelas negam acesso público; leitura apenas pela sessão válida da equipe; sem TRUNCATE, DELETE ou gravação direta.

Persistência
- Último GRL019 importado com todas as colunas originais, recuperado automaticamente ao abrir o módulo, com data da última importação.
- Cadastro de contratos atualizado a cada reimportação, sem duplicar (chave do contrato por cooperativa + número). Histórico, saldos e PTAX das parcelas preservados.
- Conciliações gravadas por função do servidor que valida total recebido, saldo, PTAX/conversão, moeda e trading; atômica, idempotente (nova tentativa reaproveita o identificador) e com bloqueio dos contratos contra conciliações simultâneas acima do saldo.
- A tela só mostra sucesso após a gravação; em falha mantém valor, PTAX e seleção. Confirmar, estornar e importar ficam bloqueados enquanto o histórico carrega ou está indisponível.
- Estorno permanente: preserva o registro original com data do estorno, restitui saldo e impede estorno duplicado.
- Preferências de colunas (visíveis, ordem, fixadas) compartilhadas pela equipe no Lovable Cloud; na primeira sincronização as preferências locais existentes são enviadas. "Restaurar padrão" mantido.

Interface
- Valores no padrão brasileiro (R$ 125.000,00) e PTAX com vírgula, 4 casas por padrão e até 6, sem arredondar a taxa usada.
- Tabela sem rolagem vertical interna (rolagem horizontal e paginação mantidas), larguras proporcionais ao conteúdo e títulos/valores alinhados à esquerda. Cabeçalho fixo na rolagem da página não é viável junto com a rolagem horizontal e não foi aplicado.

Pendências
- Isolamento por cooperativa é lógico (chave do contrato inclui a cooperativa); não há perfis por cooperativa, por decisão de equipe única.
- A exportação Excel foi implementada depois, conforme a seção 11.


### Refinamento de segurança da Fase 3

- O cadastro financeiro sai das colunas originais do relatório recebido. O backend determina a chave e o contexto de cooperativa por COD.EMPRESA, com fallback de nome inequívoco. A reimportação confronta identidade, moeda, AJ, AS e AT com o cadastro e o histórico ativos. Divergências, duplicidades e contratos ausentes ficam indisponíveis na revisão vigente. Os registros anteriores e seus snapshots permanecem preservados.
- As RPCs de confirmação, importação e estorno serializam as alterações da equipe e exigem a revisão lida pelo cliente. A confirmação exige importação vigente, uma cooperativa, uma trading e igualdade exata em centavos. Registra o snapshot canônico do cadastro e aplica a conversão em USD com arredondamento inteiro, incluindo o fechamento pelo teto em BRL. Uma repetição idêntica da confirmação recupera o resultado anterior.
- O histórico usa páginas ordenadas por data de confirmação e ID, com contagem total. A aplicação verifica a revisão antes e depois da leitura. Contagem incompleta, página com falha ou revisão alterada impede novas gravações até carregar novamente os dados.
- O login reserva tentativas de forma atômica antes da verificação da senha. A autorização usa o ID da sessão atestada na geração vigente. A rotação revoga a geração anterior imediatamente, inclusive para tokens renovados de sessões antigas.

### Desempenho e uso de recursos

- A importação resolve as chaves em lote. Cada contrato é inserido ou atualizado somente quando o cadastro canônico muda. O mapa de chaves aprovadas no relatório vigente determina a participação de cada contrato. Se o arquivo e a revisão validada coincidirem, a importação reaproveita o mapa e guarda os metadados da operação.
- As linhas do relatório usam os valores e a ordem das colunas originais, com os cabeçalhos armazenados uma vez. Os relatórios legados continuam legíveis. Ao substituir o relatório vigente, o sistema mantém os metadados dos anteriores, o cadastro contratual e todo o histórico financeiro.
- O relatório fica em memória durante a sessão da equipe. O servidor devolve a identidade da sessão, a revisão, o ID da importação e as preferências compartilhadas. A revisão inalterada permite reutilizar o histórico completo. Após uma mudança no histórico, o navegador carrega as páginas novamente e reaproveita o relatório se o ID da importação continuar igual. A validação financeira no backend continua obrigatória.
- O cálculo definitivo agrupa os valores quitados das chaves solicitadas em uma única consulta indexável. Excel, pesquisa, filtros, ordenação, paginação visual, edição de colunas e simulações continuam no navegador.

O benchmark `node scripts/benchmark-grl019-db.mjs 143c769` exercita a versão anterior desta PR. Use `working` no primeiro argumento para testar a versão atual. Ambos geram arquivos sintéticos de 58 colunas em PostgreSQL 17 descartável. O teste contabiliza separadamente inserções e atualizações do cadastro, volume lógico do relatório e do mapa, espaço físico e tempos de consulta com `EXPLAIN ANALYZE`. Os resultados locais não estabelecem limites de carga ou latência da infraestrutura do Lovable Cloud.

| Operação no teste local | 10 mil contratos, antes → depois | 50 mil contratos, antes → depois |
| --- | ---: | ---: |
| Importação inicial | 24,41 s → 6,95 s | 672,29 s → 82,52 s |
| Reimportação idêntica | 39,66 s → 0,37 s | > 120 s → 1,83 s |
| Reimportação com cinco alterações contratuais | 39,85 s → 10,86 s | > 120 s → 33,75 s |
| JSON do relatório enviado, antes da compressão HTTP | 21,33 MB → 10,65 MB | 107,15 MB → 53,75 MB |
| Confirmação de 50 contratos com 1.200 conciliações prévias | 124 ms → 33 ms | 1.303 ms → 33 ms |
| Abertura inicial do módulo no Chromium, mediana de 3 execuções | 1,35 s → 1,33 s | 3,40 s → 2,09 s |
| Retorno ao módulo na mesma sessão, mediana de 3 execuções | 0,93 s → 0,28 s | 3,15 s → 0,49 s |

As duas reimportações anteriores de 50 mil contratos foram interrompidas pelo limite de 120 s e ficaram sem tempo de conclusão. Nos dois volumes, a versão atual inseriu todos os contratos na primeira importação, atualizou zero no arquivo idêntico e cinco no editado. A versão anterior atualizou os 10 mil contratos em cada reimportação concluída. O relatório e o mapa ativos de 50 mil contratos ocupavam juntos 10,73 MB em valores armazenados pelo PostgreSQL e passaram a ocupar 8,13 MB. Com 1.200 conciliações, a página de histórico medida ficou entre 1 e 5 ms nas duas versões.

O Chromium usou respostas sintéticas servidas localmente. Na abertura sem cache, foram transferidos 24,53 → 13,25 MB com 10 mil contratos e 121,23 → 64,87 MB com 50 mil. No retorno sem mudança de revisão, o módulo caiu de oito para duas requisições, com 140 bytes de respostas em ambos os volumes. Esses números excluem compressão HTTP e recursos estáticos.

#### Aplicação posterior no Lovable Cloud

Registro histórico da Fase 3: a migration `0002_grl019_hardening` e a atualização de `team-login` exigiam aplicação coordenada. A aplicação da 0002 e a homologação posterior da Fase 06 foram reportadas pelo responsável (seção 13.2). O procedimento a seguir é referência para ativação/rotação autorizada, não ordem para reaplicar a 0002.

1. Em uma janela combinada, aplicar a migration incremental e usar o frontend e a função Edge desta revisão. As RPCs antigas perdem acesso e as sessões anteriores ficam revogadas assim que a migration entra em vigor.
2. Preparar uma geração inédita em formato UUID para `TEAM_PASSWORD_VERSION`. No procedimento de ativação ou troca de senha, executar `grl019_rotate_team_sessions(uuid)` com essa geração por um operador autorizado. Atualizar `TEAM_PASSWORD_VERSION` e `TEAM_PASSWORD` nos segredos da função Edge. A versão tem uso único por troca. Ativar primeiro a nova geração no banco revoga as sessões anteriores antes de qualquer novo login; durante a atualização dos segredos, a função recusa a geração antiga. Preservar a credencial interna existente da conta compartilhada.
3. Homologar o login, a rejeição da sessão antiga e a recuperação do histórico. Reimportar o GRL019 vigente para validar o cadastro antes da primeira confirmação com a versão nova. Validar importação, confirmação, estorno, concorrência e preferências no Preview autorizado antes de avançar para a Fase 4.

## 11. Fase 4 — Proposta inicial de exportação Excel

O operador pode baixar a última conciliação confirmada ou abrir o Histórico para reexportar um registro ou consolidar uma seleção. O Histórico apresenta a soma bruta e a quantidade de conciliações selecionadas. Registros estornados ficam disponíveis para consulta. A exportação só é liberada para registros ativos de um histórico carregado por completo e após conferir a sessão e a revisão com o servidor. O download é gerado no navegador a partir dos snapshots e parcelas salvas. A imagem do extrato continua sendo encaminhada separadamente fora do sistema.

- **Resumo por agricultor.** Cooperativa, trading/cliente, agricultor, quantidade de contratos distintos e valor bruto conciliado em reais. Mostra subtotais por cooperativa e trading, além do total geral. A identidade registrada, com código CLIFOR e CPF/CNPJ quando presentes, é usada para agrupamento. Se o snapshot só tiver o nome, a linha fica separada por contrato para evitar agrupar homônimos.
- **Detalhamento dos contratos.** Cooperativa, trading, agricultor, contratos MX e vinculado, moeda, valor original AJ, PTAX usada, parcela na moeda contratual, valor bruto em reais e situação. Uma linha representa uma parcela confirmada. A PTAX em USD conserva até seis casas e as somas usam os centavos gravados. A situação indica a confirmação da análise.
- **Identificação do agricultor.** O nome histórico tem prioridade nas duas abas. Quando faltar, a exportação pode usar o nome da coluna NOME/RAZÃO SOCIAL do GRL019 vigente já carregado. A linha precisa ter chave contratual aprovada e única, contrato MX e cooperativa compatíveis, além de código CLIFOR e CPF/CNPJ coincidentes com os identificadores registrados. A origem aparece com asterisco e legenda. Sem correspondência inequívoca, a planilha exibe o código CLIFOR ou a identificação disponível no snapshot. O resumo mantém o agrupamento financeiro por identidade histórica e usa essa identificação se os nomes recuperados para o mesmo grupo divergirem.
- **Campos sujeitos à homologação.** O CPF/CNPJ participa apenas da conferência da identidade e do agrupamento. Sua inclusão no arquivo depende de homologação pelo financeiro. Produto e safra ficam fora da proposta, pois não compõem os snapshots. O complemento do nome é apenas visual e preserva snapshots, saldos, valores e PTAX históricos.
- **Apresentação.** O arquivo `GRL019-conciliacoes-AAAA-MM-DD.xlsx` tem valores numéricos, datas no horário de Cuiabá, identificadores preservados como texto, filtros, cabeçalhos congelados e totais destacados. Valores em moeda contratual aparecem por parcela, com o total somente em reais.

A proposta aguarda homologação do financeiro, incluindo os campos de identificação necessários ao repasse. [Excel demonstrativo com dados exclusivamente fictícios](../exemplos/GRL019-demonstrativo.xlsx)

## 12. Fase 5 — Interface e pesquisa de contratos

- O cabeçalho reúne acesso à Central, Histórico e Importar GRL019. Mostra o arquivo vigente, quantidades de registros e horário de importação em Cuiabá. Alertas operacionais e a ação de exportar após a confirmação continuam disponíveis.
- A área de filtros separa a pesquisa de contratos do valor recebido e da PTAX. Trading e agricultor usam seleção múltipla e busca por nome e código. As filiais são opções independentes. O agricultor é identificado no escopo da cooperativa com CLIFOR e os identificadores disponíveis. Homônimos sem identificação segura permanecem separados por contrato. A pesquisa global também consulta as colunas ocultas.
- Os filtros avançados combinam cooperativa, contrato MX, produto, safra e situação em **Contratos**. **Período** oferece as datas do relatório vigente. **Financeiro** usa a moeda e a faixa de AJ na moeda original. As abas compartilham o rascunho do modal. **Aplicar filtros** confirma as alterações. Cancelar ou fechar descarta o rascunho.
- Filtros de categorias diferentes são combinados com E. Opções dentro de uma categoria são combinadas com OU. Os indicadores ativos podem ser removidos por categoria e a tabela volta à primeira página. Os quatro KPIs acompanham as linhas exibidas. **Ver selecionados** continua reunindo a seleção mesmo quando os contratos ficam fora da pesquisa. A limpeza dos filtros preserva a distribuição e os dados do recebimento.
- A tabela exibe **Trading / Armazém vinculado** com a identificação da coluna AT na dica. O cabeçalho original, os identificadores da coluna e as preferências continuam vinculados ao relatório Maxicon. Uma reimportação válida limpa as seleções de dropdown, os filtros avançados e a seleção de contratos, conforme o fluxo de substituição do relatório.
- As opções derivam do relatório em memória. Listas extensas renderizam 50 opções por página e a seleção em lote considera toda a pesquisa. A pesquisa global prepara o texto de cada contrato quando necessário e o reutiliza durante a mesma importação.

A verificação local usou Chromium e um GRL019 sintético de 50 mil registros com 58 colunas. A abertura do seletor, a busca, a seleção em lote e a pesquisa global usaram os dados em memória. As capturas abaixo usam uma amostra fictícia menor para legibilidade. O rodapé do modal também foi conferido à altura de 480 px. [Desktop 1366×768](../evidencias/grl019-fase05/desktop-1366.png) · [Modal 1920×1080](../evidencias/grl019-fase05/desktop-1920-filtros.png) · [Móvel 390×844](../evidencias/grl019-fase05/mobile-390.png) · [Modal no móvel](../evidencias/grl019-fase05/mobile-390-filtros.png)


## 13. Evolução homologada em requisitos — 07/12/2026 (Fases 06–09)

**Situação:** evolução implementada e integrada à `main` pelas PRs #37 (Fase 06), #38 (Fase 07), #39 (Fase 08) e #40 (Fase 09). As fases 06 e 07 foram homologadas segundo o responsável; a Fase 08 teve importação real validada e liberação para a Fase 09. A cadeia até 0010 teve estruturas confirmadas pelos diagnósticos fornecidos pelo responsável. A homologação funcional final e a conferência do Excel pelo financeiro ainda estão pendentes, assim como a estabilidade do FITID real em extratos sobrepostos. O GRL053 permanece independente e inalterado por esta evolução.

### 13.1. Objetivo e UX

Evoluir a conferência assistida de recebimentos de contratos de grãos para controlar, em conjunto, valores, quantidades e datas, com posterior conciliação manual assistida por extrato OFX. O módulo não executa pagamentos, não efetua lançamentos no Maxicon e não se transforma em ERP. A decisão de vincular recebimentos permanece humana; sugestões são determinísticas.

Priorizar simplicidade operacional e o mínimo de elementos visíveis. Reutilizar tabela, pesquisa global, gerenciador de colunas, filtros, drawer, histórico, distribuição e exportação atuais. Ajustes visuais pontuais são permitidos se melhorarem a leitura; não impor redesign, novos KPIs ou botões redundantes. Cooperativa deve estar visível por padrão e acessível em filtro pesquisável; Contrato cliente também deve estar disponível e em posição útil na tabela padrão. Preservar preferências existentes (introduzir novos campos e defaults de forma compatível, sem restaurar preferências de forma indiscriminada); permitir ocultar/reordenar. Dados adicionais podem ficar no drawer e no gerenciador. O fluxo diário não exige wizard; avaliar wizard, modal amplo ou área de trabalho integrada somente para OFX se simplificar a operação. Manter desktop-first, responsividade, acessibilidade, paginação/ordenação do conjunto completo e KPIs coerentes com filtros.

### 13.2. Fase 06 — Layout atualizado e múltiplas cooperativas

No Maxicon, GRL019 analítico de recebimento, marcar **Imprimir Dados do Contrato do Cliente**. A amostra recebida em 07/12/2026 possui 59 colunas (layout anterior com 58), primeira aba, cabeçalho na linha 7. A nova coluna B, CONTRATO CLIENTE, desloca as demais colunas. Não versionar a amostra real nem seus dados pessoais no GitHub.

Mapeamento de referência (letras apenas informativas; usar nomes exatos dos cabeçalhos, normalização determinística já existente e validação de duplicidade de campos críticos):

| Cabeçalho | Layout anterior | Layout atualizado | Finalidade |
|---|---|---|---|
| CONTRATO | A | A | Contrato MX, identificação interna |
| CONTRATO CLIENTE | — | B | Identificador comercial da trading/armazém |
| DESC.ITEM | N | O | Produto |
| COD.EMPRESA | O | P | Código da cooperativa |
| EMPRESA | P | Q | Nome da cooperativa |
| DATA EMISSÃO | R | S | Data do contrato/emissão |
| DATA VENCTO | S | T | Vencimento |
| DATA PAGAMENTO | U | V | Data no ERP, não comprovação bancária |
| MOEDA | V | W | Moeda do contrato |
| PESO CONTRATADO | AA | AB | kg contratados |
| PESO ENTREGUE | AB | AC | kg entregues fisicamente |
| PREÇO UNIT. S/ICMS | AI | AJ | Preço da saca na moeda contratual |
| VALOR NEGOCIAÇÃO | AJ | AK | Valor financeiro de referência na moeda contratual |
| PESO PAGAMENTO | AN | AO | Campo original informativo |
| CONTRATO VINCULADO | AS | AT | Contrato MX vinculado |
| CLIFOR CONTR. VINCULADO | AT | AU | Trading/armazém vinculado |
| VALOR CONTR. VINCULADO | AU | AV | Valor vinculado informativo |

- Compatibilidade com os dois layouts: CONTRATO CLIENTE opcional na estrutura legada e pode estar vazio em linhas válidas do layout atualizado. Não bloquear a conciliação financeira por sua ausência. Não confundir com CONTRATO ou CONTRATO VINCULADO; não substituir a chave financeira nem presumir unicidade global. Tratar como identificador textual, sem separador de milhar ou perda de zeros à esquerda quando presentes na origem; busca global, filtro avançado, ordenação, gerenciador de colunas, drawer, histórico/snapshot e exportação devem suportá-lo. Não preencher históricos antigos por aproximação.
- Exibir EMPRESA como Cooperativa (manter identificador original de coluna); filtro por cooperativa com código e nome, aproveitando o filtro existente. Não confundir com trading ou agricultor. Evitar duplicar filtros.
- Evoluir do último relatório ativo para um cadastro operacional acumulado por cooperativa e contrato MX: importar A, depois B, mantém A e B consultáveis; relatório com várias cooperativas distribui os registros por sua identidade; reimportação atualiza/inclui registros sem duplicar e preserva histórico, saldos e estornos. Não apagar, encerrar ou inferir quitação de contratos ausentes de uma extração por período. Manter origem, data de importação e informação de atualização por contrato; disponibilizar esses dados no detalhe, sem poluir a tabela. Ausência no último arquivo não é confirmação de que o saldo contratual permanece atualizado; sinalizar a origem/desatualização de forma operacional e preservar bloqueios de segurança. Não apresentar dados antigos como atualizados.
- Identidade preferencial: COD.EMPRESA + CONTRATO; preservar regra existente de fallback por nome inequívoco e bloqueios de ambiguidades. Mesmos números em cooperativas diferentes não compartilham saldo. Conciliação mantém uma cooperativa e uma trading por referência; não confundir a seleção visual de várias cooperativas com permissão de misturar seus pagamentos. Respeitar conflitos de identidade, moeda, valor negociado, vínculo e trading: não sobrescrever silenciosamente dados financeiros incompatíveis com histórico. Reimportação inválida deve preservar registros e seleção anterior conforme fluxo vigente.
- Persistência e leitura precisam refletir o conjunto ativo consolidado, não apenas as chaves do último relatório. Migrar o estado existente sem duplicar contratos ou reativar automaticamente registros históricos ausentes/conflitantes. Preservar revisão, atomicidade, idempotência, validação de servidor e desempenho (não duplicar arquivos completos sem necessidade). Definir transição compatível com dados existentes após conferir a versão efetivamente aplicada no ambiente.
- Aceite: ambos os layouts importam corretamente; pesquisa pelo contrato comercial encontra os registros esperados; identificador vazio não impede conciliar; cooperativas distintas com mesmo contrato ficam isoladas; importações A → B → A e A+B preservam registros e histórico, inclusive conflitos e extrações parciais; nenhum impacto no GRL053.

**Estado da implementação.** A Fase 06 foi integrada pela PR #37 (commit `681a0be0`). A migration 0003 promove somente as chaves verificadas do relatório vigente na 0002. A origem de cada linha aprovada acompanha o cadastro. Na troca de relatório, somente as linhas que precisam permanecer consultáveis são retidas com seus metadados. O cadastro é lido em páginas, com validação da revisão antes e depois da leitura. O detalhe mostra o arquivo de origem, a data da última importação válida e a última alteração do cadastro financeiro.

Uma extração mantém disponíveis contratos das outras cooperativas. Dentro de uma cooperativa presente na extração, registros ausentes, duplicados ou financeiramente conflitantes permanecem consultáveis com o saldo registrado e exigem uma linha válida antes de nova confirmação. A leitura do histórico preserva os snapshots existentes. Novas confirmações registram o contrato cliente e, quando aplicável, a condição de referência herdada. Os snapshots já gravados são preservados.

A migration 0004 mantém a última referência conhecida na reimportação sem o cabeçalho CONTRATO CLIENTE, com indicação dessa condição no detalhe. Com o cabeçalho presente, a célula passa a valer para o cadastro, inclusive quando vazia. A 0004 também mantém as pendências por identidade e guarda uma linha representativa com o motivo e a origem. Pendências ficam fora das chaves de confirmação e são regularizadas somente por nova importação aprovada da mesma identidade. O relatório completo permanece apenas na importação vigente. A transição recupera pendências com evidência nesse relatório e referências ainda presentes no cadastro ou na própria linha aprovada. Dados já descartados antes da 0004 exigem reimportação da origem.

**Homologação da Fase 06 reportada pelo usuário.** A integração ocorreu pela PR #37 e o usuário confirmou a aplicação das migrations 0002 a 0004 e a conclusão da homologação no Lovable. O roteiro abaixo fica como referência de regressão.

1. Conferir em um ambiente de homologação se a migration 0002 está aplicada e se `team-login` atesta uma nova sessão na geração ativa. Verificar o acesso com senha e a ausência de acesso sem sessão atestada. Conferir o histórico da 0003 e coordenar a disponibilização da 0004 com o frontend revisado da Fase 06.
2. Importar planilhas sintéticas de 58 e 59 colunas. Em uma sequência 59 → 58 → 59, conferir zeros à esquerda, a referência herdada no detalhe, a limpeza por célula vazia, pesquisa e filtros após recarregar.
3. Importar A → B → A e A+B com o mesmo número MX em cooperativas distintas. Recarregar e conferir a origem, os saldos independentes e o bloqueio de um pagamento misto. Recarregar após importar B e conferir que as pendências de A mantêm origem e motivo. Reimportar A com os dados regulares e verificar que os bloqueios são removidos apenas para as chaves aprovadas.
4. Confirmar e estornar uma conciliação sintética. Comparar histórico e Excel antes e depois da reimportação. Abrir a Central e executar uma conferência GRL053 com dados sintéticos.

### 13.3. Fase 07 — Volume financeiro equivalente e datas

Regras confirmadas: saca de 60 kg para todos os produtos do módulo; PESO CONTRATADO em kg, PREÇO UNIT. S/ICMS é preço negociado por saca na moeda V do layout anterior (W no novo), BRL ou USD; VALOR NEGOCIAÇÃO continua sendo a base financeira homologada, não VALOR CONTR. VINCULADO. Referir-se aos cabeçalhos, não às letras. A amostra de cinco contratos BRL de milho é coerente com peso / 60 × preço da saca, arredondado em centavos; validar também USD, outras condições e casos-limite com dados sintéticos e amostra USD quando disponível.

- Para cada parcela ativa confirmada: valor na moeda do contrato = BRL recebido para BRL; para USD, equivalente contratual apurado pelo motor existente com PTAX negociada daquela parcela. Sacas equivalentes = valor na moeda contratual ÷ preço por saca; kg equivalentes = sacas × 60; toneladas = kg ÷ 1.000. Saldo de volume = peso contratado − soma dos kg financeiros equivalentes de parcelas ativas. Não reprecificar parcelas passadas com PTAX ou preços atuais. Exemplo sintético: 600 kg, R$ 100/sc, AJ R$ 1.000, recebimento R$ 900 → 540 kg equivalentes, saldo 60 kg e R$ 100.
- Peso financeiro equivalente não é entrega física (PESO ENTREGUE) nem comprovação de pagamento ao agricultor; preservar ambos como conceitos distintos. Exibir volume contratado, conciliado e saldo em toneladas, com sacas disponíveis no gerenciador/detalhes. Usar precisão decimal/exata compatível com motor financeiro, arredondar somente para exibição e definir tratamento de resíduos de centavos com testes; quitação integral financeira pode fechar resíduo exclusivamente de arredondamento demonstrável quando a base peso/preço/valor for coerente. Não usar tolerância para alterar regra financeira homologada de igualdade em centavos.
- Peso/preço ausente, zero, unidade inválida ou divergência relevante entre AJ e peso/preço: sinalizar volume indisponível ou divergente, sem fabricar volume nem forçar saldo zero. Preservar análise financeira validada e explicitar a pendência volumétrica. Mudança posterior de peso ou preço com histórico deve ser tratada como conflito/revisão de dados, não recalcular parcelas salvas.
- Persistir em cada nova alocação os dados necessários para reprodução do cálculo (peso, preço, moeda, valor contratual, PTAX, volume equivalente e versão da regra), com cálculo definitivo validado no servidor. Estorno preserva o registro original e restitui o saldo correspondente financeiro e volumétrico. Histórico legado sem base documental suficiente mantém volume desconhecido; não retroagir preço atual como fato histórico. Se houver parcelas legadas com volume indeterminado, não apresentar saldo volumétrico total como definitivo.
- Data do contrato = DATA EMISSÃO do ERP; vencimento e DATA PAGAMENTO do ERP permanecem disponíveis e distintos da data efetiva do crédito bancário. Na confirmação manual de novo recebimento, informar data efetiva do crédito, editável (pode sugerir a data local do dia, mas deve permitir confirmação/correção pelo operador). Registrar automaticamente data/hora de confirmação e de estorno pelo servidor; datas bancárias e de contrato são datas civis, sem deslocamento de fuso, timestamps exibidos em Cuiabá. Não inventar data bancária para históricos existentes. Último recebimento conciliado e última conciliação são derivados das parcelas ativas; histórico por parcela mantém datas individuais.
- Atualizar histórico, drawer, colunas e Excel existente com contrato cliente, cooperativa, datas, preço, volume e saldos; exportar apenas conciliações confirmadas ativas, identificar indisponibilidade, manter valor bruto conciliado, PTAX histórica e agrupamento correto. Não somar sacas/toneladas de produtos diferentes sem identificação nem moedas diferentes sem conversão válida.
- Aceite: BRL integral e parcial; USD com diferentes taxas por parcela; arredondamento residual; preço/peso inválido; múltiplas parcelas e estorno; datas distintas; legado sem dados; reimportação e exportação coerentes.

**Estado da implementação.** A Fase 07 foi integrada pela PR #38 (commit `e3ed3c5`), com a migration 0005 e a correção incremental 0006. A RPC de confirmação exige uma data bancária civil válida, registra a confirmação com o relógio do servidor e deriva peso, preço e datas do ERP da linha de origem aprovada. O servidor grava o volume com numerador e denominador inteiros. Os saldos exportados são os do momento de cada confirmação e volumes ficam separados por contrato e produto.

O peso e o preço são aceitos como decimais positivos com até 18 casas. A base suporta volume definitivo quando peso × preço ÷ 60, arredondado ao centavo, coincide com o valor negociado. A diferença exata entre o peso contratado e o volume equivalente ao AJ arredondado limita o ajuste. Uma parcela que ultrapasse o peso por esse resíduo pode ser limitada ao saldo volumétrico disponível. Ao quitar, o restante exato pode ser conciliado se o histórico ativo respeitar a mesma base e os limites do resíduo. O snapshot guarda o volume nominal quando houver ajuste e as parcelas anteriores permanecem intactas. Um histórico excedente ou incompatível fica pendente de revisão, sem saldo negativo definitivo. Contratos com identidade financeira pendente conservam o peso do relatório e só passam a apresentar volumes conciliados e saldos após aprovação da identidade. A apresentação arredonda para três casas. Uma parcela anterior sem base suficiente ou calculada com peso ou preço diferente bloqueia o saldo volumétrico definitivo. Cada estorno continua revertendo uma conciliação inteira, mesmo quando ela corresponde a um recebimento parcial do contrato.

**Homologação da Fase 07.** O responsável pelo projeto confirmou a conclusão da homologação funcional no Lovable Preview e a aplicação das migrations 0005 e 0006. O roteiro permanece como referência de regressão.

1. Em backend isolado, conferir 0002 a 0004 e a sessão atestada de `team-login`. Coordenar a 0005 e a 0006 com o frontend que coleta a data bancária.
2. Importar contrato sintético de R$ 1.000, 600 kg e R$ 100/sc. Confirmar R$ 900 com data bancária distinta das datas do ERP e conferir 0,540 t conciliadas, 0,060 t e R$ 100 de saldo.
3. Distribuir um recebimento e repetir com duas parcelas USD sob PTAX diferentes. Testar quitação com resíduo, estorno de um recebimento parcial e de um integral, preço ausente, divergência e mudança de peso ou preço após a confirmação.
4. Recarregar, verificar filtros de datas, detalhes e histórico e exportar Excel. Conferir ausência de data bancária e de volume definitivo para o legado sem evidência. Repetir o fluxo de cooperativas e pendências da Fase 06 e uma conferência GRL053 sintética.

### 13.4. Fase 08 — Importação OFX

Novo escopo substitui a restrição histórica de não importar extratos. Implementar somente após homologar Fases 06–07. Solicitar amostras OFX dos bancos efetivamente usados, preferencialmente anonimizadas; validar variantes reais antes de fechar o parser. Sem API bancária, OCR, IA ou integração externa; parse local no navegador com validação de conteúdo e persistência normalizada no servidor. Não armazenar arquivo bruto por padrão; manter metadados de importação, conta, identificador bancário, data, valor, natureza crédito/débito, descrição e dados necessários à auditoria. Não expor dados bancários em logs ou repositório.

- Associar conta de forma explícita à cooperativa (não inferir pelo nome do arquivo); permitir múltiplas contas quando necessário, respeitando escopo por cooperativa. Importar períodos sobrepostos sem duplicar, usando identidade banco/conta + FITID quando disponível; detectar conflito de mesmo identificador com dados diferentes. Identificador ausente ou instável exige revisão explícita, sem deduplicar só por valor/data.
- Tela/área de extrato compacta, filtros por cooperativa, conta, período, descrição e situação. Créditos são candidatos à conciliação de recebimentos; débitos e lançamentos não relacionados a grãos ficam separados/classificáveis, sem baixa de contratos.
- Aceite: arquivos válidos e inválidos, variantes comprovadas, contas diferentes, créditos/débitos, duplicidade/reimportação sobreposta, conflitos, recuperação após recarga e proteção de dados. Detalhes de parsing e cadastro de conta dependem das amostras OFX, não de suposição.

**Estado da implementação.** A Fase 08 foi integrada pela PR #39 no commit `82d7a12`. O responsável confirmou a aplicação das migrations 0007 e 0008 e a importação de 12 lançamentos Sicredi reais sem conflitos, e liberou o início da Fase 09. A aba **Extrato bancário** aceita lotes de até 24 arquivos e 12.000 lançamentos, com 2 MB por arquivo e 5 MB no total. O navegador interpreta o OFX 1.02 SGML do Sicredi, tenta UTF-8 válido e usa Windows-1252 quando necessário. A data civil vem do próprio dia registrado no OFX. O servidor valida os dados normalizados e grava o lote de forma atômica.

O vínculo usa banco e conta. Novos vínculos exigem COD.EMPRESA de uma cooperativa aprovada. O nome de cada arquivo é referência visual no modal junto à conta mascarada e fica no navegador. Vínculos históricos por nome conservam a mesma conta, escopo e lançamentos. Quando o cadastro não confirma esse escopo, passa a apresentar um código correspondente ou registra homônimos, a aba sinaliza a revisão e o servidor bloqueia novos envios para a conta. A decisão sobre o vínculo exige revisão operacional e não é feita por aproximação de nome nem pela aba de extratos. A exibição da conta é mascarada. O banco retém metadados de período, data de importação e hash da extração normalizada. A identidade principal dos lançamentos é banco, conta e FITID. Uma variante divergente do mesmo FITID mantém a origem e o conteúdo de ambos em revisão. FITIDs diferentes com mesma referência, dia, valor e descrição ficam sinalizados para revisão, sem fusão. A falta de FITID rejeita o lote e exige uma nova extração válida. A estabilidade do FITID em todos os períodos sobrepostos segue pendente de confirmação com amostras autorizadas. Lançamentos sem referência podem escapar dessa detecção de instabilidade.

As tabelas têm RLS e ficam acessíveis pelo aplicativo por RPCs com sessão da equipe atestada. A segregação por cooperativa e conta é operacional; a sessão compartilhada continua sendo a fronteira de acesso. Importação e classificação revalidam a sessão sob a mesma trava transacional usada na revogação e na atualização cadastral. A classificação administrativa de lançamentos fora de grãos é reversível e não movimenta o financeiro dos contratos.

**Roteiro no Lovable Preview.** Em backend isolado com as migrations anteriores, a 0007 e a 0008, entre com a sessão da equipe e importe as nove contas sintéticas. Vincule contas novas, recarregue e reimporte extratos idênticos e sobrepostos. Confira créditos, débitos, centavos e datas civis. Introduza conflito de FITID e verifique as duas origens em revisão. Teste a classificação e o bloqueio sem sessão, depois confira os fluxos de contratos das Fases 06 e 07.

### 13.5. Fase 09 — Conciliação bancária integrada e exportação

- Selecionar crédito importado preenche valor, data efetiva e descrição; reutilizar pesquisa, sugestões determinísticas, seleção e distribuição existentes. Operador decide e confirma vínculo; nunca conciliar automaticamente. Permitir um recebimento para vários contratos e várias parcelas por contrato, sempre dentro de uma cooperativa e trading por referência.
- Separar saldo/status bancário (pendente, parcial, integral, fora do escopo) do saldo/status contratual (pendente, parcial, integral e pendência volumétrica). Um crédito totalmente distribuído pode liquidar somente parte de um contrato. Para distribuir parcialmente um crédito, a referência confirmada é a parcela escolhida e inteiramente distribuída em centavos; o restante continua disponível no lançamento, sem relaxar a igualdade financeira por confirmação. Estorno restabelece apenas as alocações correspondentes e mantém auditoria.
- Manter entrada manual com origem identificada. Ao importar extrato depois de uma conciliação manual, permitir vinculação explícita e segura à operação já existente, sem baixar novamente o contrato; candidatos ambíguos ficam para revisão. Não inferir identidade de depósitos apenas pelo valor. Proteger contra uso simultâneo e dupla alocação do mesmo crédito/contrato com operação atômica, idempotente e validação de revisão no servidor.
- Exportar demonstrativo para lançamento humano no Maxicon: resumo por agricultor, detalhe de contratos/parcelas com valores, PTAX, datas e volumes, e extrato conciliado com vínculos e identificação da conta. Preservar identificação histórica, separar pendências e estornos; não declarar pagamento ao produtor executado.
- Aceite: crédito dividido entre contratos, crédito parcialmente distribuído em confirmações sucessivas, contrato pago em vários créditos, estorno, concorrência, conciliação manual posteriormente vinculada sem dupla baixa, segregação por conta/cooperativa/trading e Excel validado pelo financeiro.

**Estado da implementação.** A Fase 09 foi integrada pela PR #40 (commit `512f562`) e depende das migrations incrementais 0009 e 0010. Na aba **Extrato bancário**, a ação **Conciliar** seleciona um crédito pendente ou parcial, abre **Contratos** e restringe os candidatos ao escopo da conta. Preenche valor e data, e mostra descrição, conta mascarada e FITID para conferência. O operador pode informar um valor menor e deve distribuir integralmente o valor escolhido, com a PTAX de cada parcela quando aplicável. A confirmação aplica as regras financeiras e volumétricas existentes. Aba de extrato e contratos mantêm suas próprias situações, filtros e ordenação.

O vínculo registra a origem e os dados bancários exibidos no momento da associação. A situação do crédito deriva da soma de conciliações ativas. Estornos mantêm os vínculos no histórico e liberam o crédito correspondente. Uma reimportação com conflito de FITID mantém o histórico e bloqueia novos vínculos. A vinculação explícita de uma baixa manual exige a mesma cooperativa, saldo bancário suficiente e compatibilidade das datas conhecidas. Datas históricas ausentes permanecem ausentes. Quando há candidatos manuais ativos e sem vínculo, o diálogo pede a conferência do comprovante e permite vincular a baixa existente ou confirmar explicitamente que é outro recebimento. O servidor verifica os candidatos e a decisão na revisão vigente. A proteção contra dupla utilização combina sessão atestada, trava transacional comum, revisão e validações no servidor. O acesso às contas brutas continua restrito.

O Excel apresenta a origem, a conta mascarada e as referências bancárias. Para pagamentos vinculados, a aba **Extrato bancário conciliado** usa uma linha por pagamento. O identificador da conciliação liga cada linha às suas parcelas. O total bancário soma somente os pagamentos vinculados da seleção. A situação e os saldos bancários vêm de uma leitura do servidor com a mesma sessão e revisão dos dados exportados. Se um FITID entrar em conflito, o Excel identifica o saldo bloqueado em coluna própria. Quando a situação bancária estiver indisponível, os saldos bancários ficam em branco e os valores e volumes contratuais continuam sendo os gravados na confirmação.

**Roteiro no Lovable Preview**

1. Use um backend isolado com a cadeia até 0010 e a versão de `team-login` compatível com sessões atestadas. Entre com a sessão da equipe e importe GRL019 e OFX exclusivamente sintéticos de duas cooperativas. Confira o cadastro e o extrato após recarregar.
2. Acione **Conciliar** em um crédito e confirme cooperativa, conta mascarada, valor, data, descrição e FITID. Pesquise pelo contrato cliente com zeros à esquerda, contrato MX, agricultor e trading. Distribua parte do crédito entre contratos BRL e USD da mesma trading. Use outro crédito e outra PTAX para completar o saldo de um dos contratos.
3. Use o saldo restante do primeiro crédito. Confira filtros por situação, saldos bancário, financeiro e volumétrico e o bloqueio para outra cooperativa, trading, débito, fora de grãos e crédito acima do disponível. Estorne um pagamento, consulte o vínculo preservado e volte a usar o crédito restituído.
4. Registre uma baixa manual antes de importar um OFX compatível e verifique o aviso ao acionar **Conciliar**. Vincule a baixa após conferir o comprovante e verifique o saldo contratual e as datas históricas. Importe outro recebimento legítimo com o mesmo valor e data e teste a confirmação explícita. Reimporte o mesmo OFX e depois uma variante conflitante. Confira a ausência de duplicidades, a revisão e a preservação dos vínculos.
5. Recarregue os dados e confira histórico, saldos e as três abas do Excel para uma seleção com vínculos. Valide com o financeiro os totais por agricultor, os valores, os saldos bloqueados por conflito e a correspondência entre pagamentos e parcelas antes do uso no Maxicon. Repita a regressão essencial de GRL019 e GRL053.

**Estado de entrega e verificação (07/12/2026).** O responsável retornou `true` para os seis indicadores do diagnóstico de leitura de 0009 e 0010: tabela de vínculos, vínculo manual, assinatura atual da confirmação integrada, função de candidatos manuais, leitura da situação bancária para exportação e RLS da tabela de vínculos. Isso comprova a presença das estruturas verificadas, não uma auditoria de execução de cada instrução SQL nem a homologação funcional. No CI da revisão final da PR #40, build, TypeScript e 77 testes em sete arquivos passaram; o executor reportou 83 testes GRL019, PostgreSQL 17 descartável, Drizzle e lint dos arquivos alterados aprovados. A suíte geral reportou 146 testes aprovados e as três falhas preexistentes de `match.test.ts` no GRL053; não foram tratadas nesta evolução.

A homologação da Fase 09 no Lovable Preview está pendente. A estabilidade do FITID em extrações reais sobrepostas do Sicredi continua pendente de validação separada. O Excel ainda precisa de conferência final pelo financeiro. Não declarar a publicação ou a homologação concluída sem evidência.

### 13.6. Restrições transversais e entrega

Preservar acesso por senha única da equipe e RLS, sem leitura/gravação pública, segredos no frontend ou permissões ampliadas. O isolamento atual é lógico, não autorização por usuário/cooperativa; não alegar auditoria individual sem identidade individual. Manter RPCs e validação server-side, revisão e idempotência. Verificar migrations, journal, snapshots Drizzle, dependências e histórico efetivamente aplicado; migrations aplicadas não são reescritas. A preparação de migrations não autoriza aplicar no banco real, executar backfill/destruição ou publicar. O responsável confirmou as estruturas de 0002 a 0010 pelos diagnósticos de leitura e reportou as validações das fases 06–08 descritas acima. Conferir a cadeia e a versão de team-login em ambiente isolado antes da homologação final. Não reaplicar migrations confirmadas; migrations e histórico do repositório não são prova isolada do banco real. Homologar com testes proporcionais (incluindo regressão GRL053). O responsável autorizou especificamente a evolução da seção 14 antes da conclusão da homologação funcional da Fase 09; suas pendências não foram dispensadas e as regressões integradas entram no aceite da 10.1. Atualizar README e esta seção com o estado realmente entregue, mantendo documentação histórica e sem duplicar regras. As decisões de apresentação, tratamento de resíduos, transição de legados e detalhes OFX que ainda exigem validação não autorizam inventar dados ou substituir regras homologadas.

### 13.7. Referência técnica para manutenção e retomada

| Migrations | Responsabilidade |
| --- | --- |
| 0000–0002 | Persistência financeira, revisão, sessão atestada e segurança |
| 0003–0004 | Cadastro consolidado, origens, pendências e referência de contrato cliente |
| 0005–0006 | Datas bancárias, frações volumétricas e resíduos de arredondamento |
| 0007–0008 | Contas, importações e lançamentos OFX normalizados; vínculos de cooperativa e concorrência |
| 0009–0010 | Vínculos bancários de conciliações, uso parcial, revisão de baixa manual e situação bancária para Excel |

- Contratos e histórico: `src/pages/Grl019.tsx`, `src/components/grl019/`, `src/lib/grl019/history-store.ts`, `session.ts`, `money.ts`, `volume.ts` e `export-xlsx.ts`. Importação GRL019 pelos cabeçalhos em `report.ts` e `parse.ts`; extratos em `ofx.ts` e `ofx-store.ts`, `BankStatement.tsx` e `OfxImportDialog.tsx`.
- Banco: `drizzle/schema.ts`, `drizzle/migrations/` (journal e snapshots), `src/integrations/supabase/types.ts`; autorização em `supabase/functions/team-login/`. Leitura do cadastro via `grl019_catalog_page` (catálogo financeiro versão 7, ou 8 com a identificação fiscal da 0011), histórico completo paginado e revisão via `grl019_data_revision`.
- Confirmação atual: `public.grl019_confirmar(text,bigint,jsonb,uuid,text,text,uuid,boolean)`. A data bancária é obrigatória; crédito OFX opcional; decisão explícita sobre outro recebimento quando houver candidatos manuais. `grl019_ofx_link_manual` vincula uma baixa existente sem repetir alocações. `grl019_estornar` mantém o registro e libera o saldo; o saldo do crédito é derivado de conciliações vinculadas ativas. As versões antigas das RPCs não devem ser liberadas para contornar as validações.
- OFX: `grl019_ofx_context`, `grl019_ofx_import`, `grl019_ofx_list`, `grl019_ofx_classify`; leitura bancária da exportação via `grl019_ofx_export_state`, sob sessão e revisão. Contas brutas não são acessíveis pela API da equipe. Não armazenar OFX reais, números de conta ou segredos no repositório. Casos ambíguos permanecem bloqueados para revisão; não há transferência automática de vínculo.
- Testes sintéticos: `src/test/grl019-*.test.*`, workflow `.github/workflows/grl019-check.yml` e `scripts/test-grl019-db.mjs` em PostgreSQL descartável. Reutilizar evidências válidas; testar apenas o necessário para a mudança. O módulo não executa pagamentos nem lança no Maxicon.

## 14. Fase 10 — Central de conciliação assistida

**Situação:** direção de produto aprovada pelo responsável em 07/12/2026. O responsável avaliou positivamente o fluxo da 10.1 após a PR #44 e autorizou a 10.2. A identificação fiscal foi integrada pela PR #45. A 10.3 depende do aceite da 10.2. A seção 13 permanece fonte das regras financeiras, volumétricas e de segurança. Esta seção substitui a organização do fluxo principal da 13.5 somente à medida que cada etapa for implementada; não altera retroativamente a homologação ou o banco existente.

### 14.1. Problema e objetivo operacional

A listagem de extratos da Fase 09 permite escolher um crédito e encaminhar o operador para Contratos, mas exige identificação comercial e navegação que reduzem a vantagem frente à foto do extrato. A central deve permitir a operação contínua em uma única tela: selecionar o recebimento, identificar o pagador/trading, encontrar contratos elegíveis, conferir as informações comerciais, editar valores e PTAX quando necessário, visualizar volumes e saldos e confirmar. O operador deve trabalhar principalmente por exceção, sem consultar novamente Maxicon, Excel ou outras telas para dados que já estão no GRL019/OFX. Se o dado comercial estiver ausente na origem, não o inventar; exigir conferência humana. A aplicação não executa pagamentos nem lança no Maxicon.

### 14.2. Fase 10.1 — Central integrada (tela piloto)

**Navegação e layout:** a aba inicial **Conciliação** é a estação de trabalho dedicada na rota existente `/grl019`. Preservar **Contratos** para consulta geral e conciliação manual e **Extrato completo** para consulta, importação, classificação, revisão e administração de todos os lançamentos. Acesso à Central, Histórico, Importar GRL019 e Importar OFX deve continuar disponível de forma contextual, sem perder as funções existentes. No desktop, painel de recebimentos à esquerda (~30%) e contratos à direita (~70%), com ajuste proporcional à largura útil, rolagens independentes quando necessárias e rodapé de distribuição/confirmar sempre acessível. Usar o padrão visual atual, componentes existentes, filtros compactos, sem novos KPIs redundantes. Não usar modal para a operação principal. Em tela estreita, adaptar os painéis sem perder o contexto, seleção ou acesso à confirmação. Evitar rolagem horizontal da página; se necessário, rolagem local da tabela com identificador e edição acessíveis. Não reduzir tipografia ou esconder dados essenciais para caber.

**Painel de recebimentos:** por padrão, mostrar somente créditos elegíveis pendentes ou parcialmente conciliados com saldo disponível, incluindo pagador ainda não identificado; excluir débitos, fora de grãos, conciliados integralmente, conflitos de FITID e vínculos bancários em revisão da fila normal. Preservar esses registros e o acesso pelo Extrato completo. Exibir descrição bancária original, data civil, cooperativa, conta mascarada, valor original, valor já conciliado e saldo disponível, situação e trading identificada/selecionada quando houver. Referência e FITID consultáveis sem poluir a lista. Filtros por cooperativa, conta, período, pesquisa e situação pertinente; filtro por trading acompanha a identificação confiável disponível (não simular identidade automática na 10.1). Filtrar e ordenar o conjunto completo antes de paginar, reaproveitando consulta existente de créditos candidatos e paginação, sem baixar extrato integral para filtrar a página. Exibir estados de carregamento, vazio, erro e atualização.

**Seleção e elegibilidade:** ao selecionar um crédito, a Central preenche a data e o saldo bancário e exibe imediatamente os contratos elegíveis da cooperativa. O filtro pesquisável de trading é opcional. Quando a tabela reúne várias tradings, cada contrato identifica a sua trading. O primeiro contrato selecionado restringe a lista à mesma trading e o painel informa essa condição. Limpar a seleção libera o filtro. A lista exige saldo positivo, cadastro válido e os bloqueios financeiros vigentes. A pesquisa aceita contrato cliente, MX, agricultor e demais campos úteis. O rascunho fica associado ao crédito durante a sessão, inclusive ao alternar recebimentos, filtros ou abas. Uma alteração na revisão ou na situação bancária exige nova conferência antes da confirmação.

**Tabela de trabalho:** CONTRATO CLIENTE como identificador visual prioritário e textual (zeros à esquerda, sem alterar a chave financeira cooperativa+MX); manter MX acessível e permitir valor ausente sem inventar referência. Mostrar agricultor/razão social, produto, moeda, peso contratado (t), preço por saca na moeda contratual, valor negociado original, saldo financeiro e saldo volumétrico, seleção e valor BRL a conciliar editável, PTAX por parcela USD e sacas/toneladas conciliadas e saldo projetado. Usar colunas compactas, células agrupadas ou gerenciador de colunas para acomodar os campos, preservando acesso direto aos principais: contrato cliente, agricultor, produto, peso, preço/saca, saldo e valor a conciliar. Evitar cards altos para cada contrato. Reutilizar drawer de detalhe: todos os dados do GRL019 disponíveis, inclusive MX, contrato vinculado, origens, datas, valores, pesos físico e financeiro distintos, histórico de parcelas e estornos. Abrir/fechar sem abandonar ou reinicializar a distribuição. Pop-ups reservados à importação, descarte solicitado pelo operador, estorno e outras exceções. A seleção do crédito, a distribuição e a conferência de baixa anterior acontecem nos dois painéis. Ações por ícone têm nome acessível e tooltip; feedback somente após resultado real.

**Distribuição e confirmação:** um crédito pode liquidar um ou vários contratos da mesma cooperativa e trading. Permitir editar o valor por contrato, utilizar todo o crédito ou escolher explicitamente uma parcela do saldo disponível e distribuir integralmente essa parcela. Exibir separadamente valor original, saldo bancário antes da confirmação, parcela escolhida, total distribuído, diferença da distribuição e saldo bancário projetado; não confundir fechamento da referência com quitação de todos os contratos. Rodapé mostra valores e, quando a base é válida, volumes por produto/unidade; não agregar produtos incompatíveis. Manter centavos inteiros, limites financeiros, snapshots, PTAX por parcela, volume equivalente exato, regras de resíduos, pendências e arredondamento existentes. Se peso/preço/base histórica não permitir volume definitivo, sinalizar indisponibilidade em vez de fabricar quantidade. Não realizar confirmação automática, nem enviar gravação ao apenas selecionar crédito, trading, contrato ou editar valores.

**Exemplo de aceite sintético:** crédito de R$ 700.000,00, contrato A BRL saldo R$ 500.000,00, preço R$ 125/sc, peso 240 t; contrato B BRL saldo R$ 226.000,00, preço R$ 100/sc, peso 135,6 t. Operador distribui R$ 500.000,00 e R$ 200.000,00. Resultado: crédito totalmente conciliado, A quitado (4.000 sc/240 t), B parcial (2.000 sc/120 t conciliadas; saldo R$ 26.000,00, 260 sc/15,6 t). Novo crédito de R$ 26.000,00 para essa mesma trading permite completar B. Outro teste utiliza somente parte de um crédito, mantendo o restante bancário disponível. Ambos os estados devem ser recuperados após recarga; estorno restitui exatamente as parcelas correspondentes e preserva vínculos/histórico.

**USD:** manter PTAX negociada informada pelo operador, editável individualmente por parcela, e cálculo automático existente de equivalente contratual, sacas, toneladas e saldos. Exemplo: saldo US$ 100.000, preço US$ 20/sc, peso 300 t; parcela de R$ 260.000 com PTAX 5,2000 corresponde a US$ 50.000, 2.500 sc/150 t, restando US$ 50.000 e 150 t. Não usar taxa interna 4,00 do Maxicon, PTAX de mercado nem deduzir taxa a partir do BRL isoladamente. Eventual sugestão de taxa implícita exige evidência independente do montante USD liquidado e aprovação específica; a origem da PTAX negociada no fluxo real permanece questão a esclarecer, sem bloquear 10.1.

**Integração e segurança:** reutilizar os motores e serviços em `src/lib/grl019/` e os componentes em `src/pages/Grl019.tsx` e `src/components/grl019/`, sem duplicar fonte de estado financeiro, cálculo ou RPC. Reaproveitar `manualBankCandidates` para mostrar um aviso recolhível no painel de contratos quando houver baixa manual compatível. A consulta e a distribuição continuam disponíveis. Antes da confirmação financeira, o operador confere o comprovante e pode vincular uma baixa anterior, usando somente o saldo bancário, ou declarar explicitamente outro recebimento sob a revisão vigente. Contratos quitados podem aparecer no histórico da baixa anterior e ficam fora dos candidatos a uma nova baixa. O servidor continua validando o vínculo, a revisão e a decisão de outro recebimento. Preservar sessão atestada, revisão, idempotência, concorrência, RLS, limites de saldo, bloqueios por conta/cooperativa/trading, estorno, conflitos bancários e exportação. Espera-se uma evolução de frontend sobre a cadeia até 0010 e as RPCs existentes; não criar migration por padrão. Se uma lacuna real impedir solução segura, registrar evidência e propor mudança mínima separadamente, sem aplicar SQL real. Sem novo serviço externo, IA, mudança do importador ou do GRL053. Atualizar documentação do comportamento efetivamente entregue.

**Aceite e gate:** testes sintéticos cobrem seleção de crédito, fila sem débitos/bloqueados, trading manual, cooperativas e tradings distintas, pesquisa pelo contrato cliente inclusive zeros à esquerda, detalhes e rascunho preservado, distribuição integral/parcial BRL, crédito usado em confirmações sucessivas, USD com PTAX individuais, divergência volumétrica, tentativa acima dos saldos, manual compatível, revisão concorrente, falha de gravação, estorno, recarga e retorno à fila. Validar preservação de Contratos, Extrato completo e exportação Excel. Usar testes existentes e regressões focadas, build/TypeScript e CI. Conferir desktop 1366×768 e 1920×1080, além de adaptação estreita e teclado, com navegador disponível e dados fictícios. A avaliação positiva do responsável liberou a Fase 10.2. As regressões funcionais pendentes da 09, a conferência do Excel pelo financeiro e o FITID real sobreposto seguem no roteiro de homologação.

**Estado da implementação da 10.1.** A aba **Conciliação** é a entrada de `/grl019`. A fila usa os filtros, a ordenação e a paginação do servidor. **Contratos** mantém a conciliação manual, e **Extrato completo** reúne os lançamentos e as operações de administração bancária. A Central usa a cadeia existente até 0010. As preferências de colunas da Central são locais ao navegador. A Central usa a rolagem vertical natural da página, sem altura fixa da janela ou rolagens verticais independentes nos painéis de recebimentos e contratos. Mantém a paginação e a rolagem horizontal da tabela quando necessária. O resumo da conciliação fica no rodapé, aderente à parte inferior no desktop e no fluxo normal em telas estreitas.

A seleção de crédito é direta, inclusive quando há uma baixa anterior para conferir. A distribuição permanece vinculada ao mesmo crédito ao pesquisar, paginar, abrir detalhes e alternar recebimentos ou abas. Os rascunhos manual e OFX guardam separadamente a revisão conferida. Alterações no histórico exigem nova conferência dos valores e saldos antes de confirmar. O rodapé mostra volumes por produto e sinaliza bases volumétricas indisponíveis.

**Evidências e próximo aceite.** O fluxo revisado foi validado com dados sintéticos no Chromium. A captura em [1366×768](../evidencias/grl019-fase10-1/fluxo-direto-1366x768.png) mostra os contratos imediatamente após selecionar um crédito com baixa compatível. A captura em [1920×1080](../evidencias/grl019-fase10-1/fluxo-direto-1920x1080.png) mostra a restrição à trading do primeiro contrato e a consulta da baixa no painel. A tabela mantém rolagem local em 390 px.

No Lovable Preview isolado, o responsável deve repetir o cenário BRL desta seção, confirmar a liquidação do saldo com outro crédito, testar o uso parcial de um crédito e conferir as parcelas USD. O aceite também inclui a dupla baixa manual, o estorno, a recarga, conflitos FITID e a exportação com o financeiro. O responsável aprovou o avanço após avaliar o fluxo da Central. As verificações restantes deste roteiro continuam pendentes.

**Refinamento de consulta da 10.2.** O drawer de contratos mantém o cabeçalho e o fechamento acessíveis durante a rolagem. O resumo comercial e a posição financeira e volumétrica ficam abertos em duas ou três colunas, com o peso entregue identificado como físico. Parcelas e estornos, datas complementares, identificação fiscal e origem e todos os campos da extração ficam em seções recolhíveis. Fechar o drawer restaura o foco e preserva o rascunho. [1366×768](../evidencias/grl019-fase10-2/drawer-1366x768.png) · [1920×1080](../evidencias/grl019-fase10-2/drawer-1920x1080.png)

Na Central, **Data do contrato** vem da emissão normalizada e aparece ao lado do contrato cliente no padrão. O gerenciador inclui também **Vencimento**, **Data de pagamento no ERP** e **Último recebimento conciliado**. A ordenação usa datas civis do conjunto filtrado antes da paginação e deixa datas indisponíveis no fim. As preferências anteriores se mantêm ao incorporar os novos campos.

O critério cronológico compara emissão e recebimento bancário. Emissão no mesmo dia ou antes é compatível. Emissão posterior é uma exceção consultável e exige conferência explícita antes da confirmação, inclusive na conciliação manual. A conferência do rascunho fica vinculada à data bancária, aos contratos e à revisão. Emissão ausente ou inválida aparece como indisponível para conferência. Vencimento e pagamento no ERP continuam sendo datas de consulta. O critério pode ser reutilizado pela 10.3 quando a etapa for autorizada.

### 14.3. Fase 10.2 — Identificação determinística do pagador

O Maxicon é a fonte do cadastro comercial. O leitor projeta apenas as colunas comerciais das linhas de expedição. Na mesma transação que aprova o cadastro financeiro, o servidor exige uma expedição inequívoca com o mesmo `COD.EMPRESA`, os dois contratos MX apontando um para o outro e as duas contrapartes compatíveis com as respectivas linhas. O CNPJ completo e válido vem da expedição. A chave financeira continua sendo cooperativa e contrato MX.

A migration 0011 guarda vínculos mínimos com a cooperativa, chave do recebimento, MX da expedição, CLIFOR e razão social, CNPJ, importação de origem e situação. A 0012 registra divergências explícitas nas expedições conhecidas pelo mesmo código de cooperativa e MX, mesmo que o recebimento correspondente tenha ficado fora da extração. A ausência da expedição ou de um dado na linha avulsa preserva a evidência anterior. O vínculo em revisão continua fora da identificação automática se apenas o recebimento reaparecer. Uma extração que comprove novamente as duas pontas pode resolver uma divergência de contraparte. Um CNPJ alternativo comprovadamente distinto permanece registrado como evidência conflitante. A tabela mantém o acesso restrito ao servidor, sob a mesma sessão, revisão e transação do cadastro consolidado.

Ao selecionar um crédito, `grl019_ofx_payer` confere o MEMO persistido e a cooperativa da conta sob a revisão atual. A 0012 reconhece `TED-REFERÊNCIA CNPJ RAZÃO SOCIAL`, `TED REFERÊNCIA CNPJ RAZÃO SOCIAL` e `RECEBIMENTO PIX-PIX_CRED CNPJ RAZÃO SOCIAL`. A função verifica a posição, o formato e os dígitos verificadores do documento e preserva zeros à esquerda. Usa o CNPJ completo como identidade fiscal e mantém o MEMO original para a conferência.

A conferência de dois MEMOs reais encontrou CNPJs de estabelecimentos ausentes da extração disponível. O GRL019 continha expedições e vínculos recíprocos para outros estabelecimentos das mesmas raízes. A migration 0013 restringe o fluxo a vínculos comprovados na cooperativa da conta e aplica a seguinte ordem.

- Um CNPJ completo com estabelecimento inequívoco preenche a trading e limita a seleção aos contratos elegíveis desse vínculo.
- A mesma raiz oferece somente estabelecimentos comprovados. O operador confere o comprovante, escolhe explicitamente entre alternativas e valida o vínculo no painel de contratos. A Central mantém as seleções bloqueadas enquanto aguarda a validação.
- A associação persistida guarda a cooperativa, os CNPJs completos, o CLIFOR, a trading, o lançamento de origem, a data e a situação da validação. Um novo recebimento com CNPJ no MEMO pode reutilizar a associação vigente quando houver um único estabelecimento compatível na cooperativa. Quando houver múltiplos estabelecimentos, cada crédito exige escolha explícita.
- Se o MEMO estiver sem identificação fiscal, o operador informa o CNPJ do comprovante e confere um vínculo comprovado no GRL019. Um documento incompatível ou ambíguo bloqueia a operação até a revisão da origem. Nomes, siglas e valores servem à consulta.
- Uma divergência em recebimento ou expedição coloca provas incompatíveis em revisão. Uma ausência em extração parcial conserva a evidência anterior, sujeita à vigência dos contratos. O operador reconfirma uma associação revisada após restabelecer a prova.

A confirmação OFX e o vínculo posterior de conciliações manuais conferem essa identidade novamente no servidor sob a sessão atestada, o bloqueio de escrita e a revisão atuais. As duas operações respeitam cooperativa, trading, saldo, data, histórico e prevenção de dupla baixa. Vínculos de pagamentos manuais conferem também o snapshot histórico, inclusive de contratos quitados. Os rascunhos preservam os valores digitados durante as revisões. A conciliação manual independente, os snapshots financeiros, a PTAX e os volumes seguem as regras existentes.

**Homologação pendente no Lovable Preview.** Em ambiente isolado com a cadeia até 0013 e sessão atestada, importe GRL019 sintético com recebimentos e expedições recíprocos e OFX com TED com hífen, TED com espaço e PIX. Confira a identificação exata, o bloqueio de outra trading, a associação matriz/filial, a escolha entre estabelecimentos, a recarga e a separação de cooperativas. Repita para documento ausente ou ambíguo, baixa manual anterior e recebimento distinto. Reimporte dados parciais e depois uma divergência explícita. Confira o bloqueio, a permanência do histórico, a recuperação autorizada por nova prova, a revisão do rascunho, o estorno e o Excel. [Checkpoint de migrations](../MIGRATIONS.md)

A Central foi conferida em Chromium com dados e respostas de API sintéticos. [Identificação por CNPJ exato](../evidencias/grl019-seguranca-comercial/trading-identificada.png) · [Conferência de matriz e filial](../evidencias/grl019-seguranca-comercial/conferencia-matriz-filial.png)

**Etapa seguinte planejada.** Após homologar a segurança comercial, evoluir Extrato completo para Acompanhamento, com Histórico, exportações consolidadas, posições bancárias e contratuais e estados de conciliação. Preservar a consulta integral do extrato e os estornos. Preparar a entrada em operação definitiva com identificação verificável dos registros de teste, autorização específica, backup e procedimento controlado, preservando contratos e extratos reais.

### 14.4. Fase 10.3 — Sugestões assistidas (planejada)

Após a 10.2 homologada e o refinamento de Acompanhamento, priorizar contratos elegíveis da cooperativa e trading verificadas, usando identificadores comerciais do extrato quando houver evidência suficiente e os saldos vigentes. Distinguir correspondência matemática exata de comprovação comercial. Apresentar sugestões de um contrato ou combinações que fechem o saldo do crédito/referência em centavos; indicar alternativas e ambiguidades sem escolher silenciosamente. Permitir pré-seleção apenas como rascunho de uma alternativa inequívoca segundo critérios validados, sempre com edição e confirmação humana; manter a opção manual. Pagamentos parciais mostram diferenças e saldos remanescentes; não inventar rateios, taxas, descontos, deduções ou quitações para fazer o total bater. USD só entra em sugestões monetárias quando a PTAX negociada necessária for conhecida; não presumir taxa. Definir limites determinísticos de busca de combinações e desempenho sobre dados representativos, evitando explosão combinatória, sem afirmar inexistência/unicidade global quando a busca for limitada. A ordenação não constitui confirmação de vínculo. Validar cenários de igualdade, alternativas de mesmo valor, pagamentos parciais, histórico, múltiplas moedas e PTAX, concorrência e cálculo sem regressões. Nenhuma implementação ou regra de ranking específica é homologada nesta seção além destes requisitos.

### 14.5. Entrega incremental e conformidade

Uma Draft PR por etapa, com refinamentos na mesma PR. A 10.2 usa a base integrada da 10.1. Usar as fontes da `main`, manter PRD, README e roadmap coerentes com o estado entregue, e preservar o histórico de decisões. Não autorizar deploy, publicação, aplicação de migrations, dados reais de teste nem créditos Lovable. Preservar a independência do GRL053, as estruturas até 0010 confirmadas pelo responsável e todos os dados existentes. Se houver necessidade de reexaminar OFX reais, solicitar amostras autorizadas/anonimizadas atualizadas; não depender de anexos antigos ou versionar dados sensíveis. Encerrar cada etapa ao satisfazer o aceite e obter aprovação operacional, sem redesenhos fora do escopo.
