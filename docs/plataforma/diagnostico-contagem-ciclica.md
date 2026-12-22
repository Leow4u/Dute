# Diagnóstico: a Contagem cíclica antes da recontagem das caixas da BTG

Levantamento de 17/11/2026 sobre a tela Estoque › Contagem, aba "Contagem
cíclica", do shell da Armazenagem, no código da `main` em `72899bcc` (PR 610)
mais os registros do acerto desta branch (`77f921f3`). Responde a duas
perguntas do Leonardo: **o inventário de abertura da BTG acabou de vez?** e
**o que a aba cíclica faz, o que não faz e onde a recontagem de todas as
caixas (CX-000xxx), que começa hoje, vai travar ou deixar o registro errado.**
Lista as oportunidades de melhoria em ordem, para decidir antes de começar.

Não muda código, dado nem configuração; a produção não foi lida. A ordem dos
PRs fica na seção 6 e as decisões que esperam o Leonardo, na seção 7. Como o
levantamento foi feito está na seção 8.

## 1. Resumo

A abertura da BTG acabou de vez, com três ressalvas (seção 2). A aba cíclica
faz bem o que foi desenhada para fazer: corrige o saldo de um SKU numa
prateleira, em transação, com recibo, movimento e evento, respeitando a
reserva e a separação em curso, fora da cobrança (F28 a F30). O que ela não
faz é o que a recontagem de hoje precisa, do mais grave ao mais cosmético:

1. **Não sabe de caixa (F01, F04, F05).** A recontagem é caixa a caixa, e a
   tela só aceita o total do SKU na prateleira; cada diferença gravada
   corrige o razão e deixa o registro da caixa errado (etiqueta, Mapa,
   sugestão da separação, caixa vazia que segue ocupando a prateleira); não
   há folha do que o sistema espera em cada caixa nem relatório caixas ×
   saldo. É o mesmo motivo pelo qual as cinco rodadas de correção de outubro
   e novembro foram gravadas por script.
2. **A peça fora do lugar não entra (F03).** "Saldo não encontrado… Cadastre
   o recebimento" manda ao Receber, que cobra e duplica; não existe
   transferência; o lançamento manual nasce com `ESTOQUE_BTG` como destino.
3. **Três armadilhas de uso em sequência.** O produto anterior continua
   casado pelo SKU interno e a próxima contagem pode ir para ele (F02); o
   endereço é texto livre comparado ao pé da letra (F08); o "Custo unitário",
   visível e editável para quem conta, reescreve o preço do SKU na base do
   ad valorem (F07).
4. **Sem controle da rodada (F06, F10, F14, F18, F23).** Quem conta ajusta
   direto, sem segunda contagem nem aprovação; nada lista o que foi contado;
   na produção o evento de atenção não cai em fila nenhuma; o portal da BTG
   muda na hora, sem aviso.
5. **Polimento.** Quantidade fracionada e sem teto, a hora do navegador, o
   FIFO do ajuste para mais, o motivo obrigatório sem divergência, as
   legendas de uma tela fora da v3, o celular (F11 a F13, F16, F24 a F27).

A recontagem pode começar hoje no papel, com a folha gerada só de leitura e
as regras de campo da seção 5.5. Onde gravar o que foi contado, pela tela ou
pelo plano do acerto, é a pergunta 1 da seção 7; o que muda no sistema, e em
que ordem, está na seção 6.

## 2. A pergunta da abertura

**Sim, com ressalvas: para a BTG a aba "Inventário de abertura" está
encerrada de fato e de direito.** A sessão de abertura é uma por cliente, com
id fixo (`opening_<cliente>`). Com a sessão `completed`:

- abrir outra sessão é recusado ("O inventário de abertura deste cliente já
  foi concluído.", `functions/wms/src/domain/operations.ts:1686-1693`, trava
  em `operations.integration.test.ts:1601-1610`);
- lançar no modo de abertura é recusado ("O inventário de abertura não está
  ativo.", `operations.ts:2149-2153`);
- "Corrigir caixa" e "Remover para corrigir" são recusados
  (`operations.ts:3076-3078` e `:3288-3292`);
- a conclusão da BTG gravou `stock_initialized: true` e
  `opening_inventory_required: false` em `system_controls/inventory`
  (`operations.ts:1888`) e liberou os pedidos do portal
  (`publishOutboundBlock(..., false)`, `:1901`);
- a Contagem abre direto na cíclica (`defaultCountMode`,
  `artifacts/app/src/lib/opening-inventory.ts:29-36`) e, na aba de abertura,
  mostra "Inventário de abertura encerrado · Novas entradas agora entram por
  Estoque › Receber." com os botões de escrita escondidos
  (`features/warehouse-ops/inventory.tsx:489` e `:1314-1321`);
- não existe "reabrir a abertura" por tela nem por callable; o único caminho
  que volta a flag é a zeragem total (`tools/full_reset_btg.py:1002-1003`),
  que apaga estoque, caixas, sessão e eventos.

Tudo que entra agora é recebimento (`createInboundReceipt`, por linha ou por
caixa) ou ajuste do que já existe; produto novo nasce no Receber ou no aviso
do portal, nunca mais na Contagem (`docs/manual-armazenagem.md:491`). A
decisão de 30/10 já tratava assim: "a sessão de abertura da BTG está
concluída, então as correções por caixa da Contagem não servem"
(`tools/acerto-btg-2026-10/README.md:11`).

As ressalvas:

1. **A aba continua visível e clicável, só de leitura** (as linhas da
   abertura e "Imprimir etiquetas"). Quem for recontar pode achar que corrige
   ali; toda correção vai para a aba cíclica, que não sabe de caixa (seção 3).
   A lista das linhas da abertura, com caixa e endereço, ajuda a comparar.
   *No código desde 18/11/2026 (PR 630):* com a sessão concluída,
   `/wms/contagem` é a entrada das contagens, na v3 (desenho em
   `docs/superpowers/specs/2026-11-18-abertura-concluida-na-contagem-design.md`,
   fotos em `docs/mockups/contagem-entrada/`): "Em andamento" com o cartão
   da recontagem geral, "Continuar" e "Ver prateleiras", e "Anteriores" com
   a linha do inventário de abertura (quando, quem, lançamentos e unidades,
   da sessão). A aba da abertura e a cíclica saíram da Contagem da BTG: a
   tela de hoje, com as abas, passou para `/wms/contagem/abertura`, para o
   cliente com a abertura pendente ou em curso, e volta à entrada quando a
   sessão conclui. O "Contar este item" da ficha do item vai à bancada da
   prateleira do item, ou à rodada quando ele está em várias (F10, em
   parte); os três links da abertura (Estoque › Itens, Pedidos e o SKU) vão
   à tela da abertura. "Iniciar contagem", o fim da contagem e as anteriores
   além da abertura esperam a coleção da rodada (seção 6, item 4).
2. **A abertura continua existindo para outro cliente** que entre com
   estoque já no galpão: cada cliente tem a própria sessão e o próprio
   bloqueio de saída (`domain/customer-scope.ts:39-49`). Cliente que começa
   pelo Receber vem com `opening_required: false` e a Contagem já abre na
   cíclica.
3. **A premissa "tudo que entra e sai é do que já existe ou é recebimento"
   vale também para a devolução** (que volta sem caixa) **e para o
   cancelamento no meio da separação** (o separado vai à `EXPEDICAO`): os
   dois mexem no saldo sem passar por nenhuma das duas abas.

## 3. O que a aba cíclica faz hoje

### 3.1 A tela

`artifacts/app/src/features/warehouse-ops/inventory.tsx`, `CycleCountWorkspace`
(linhas 287 a 337, as duas abas) e `ExistingCycleCountWorkspace` (2385 a
2697, o formulário). A página é `pages/wms-inventory.tsx` (rota
`/wms/contagem`; "Ver itens" leva a `/estoque`). A tela não está em
`TELAS_DO_WMS_NA_V3` (`lib/wms-v3.ts:11-28`): segue o visual antigo.

- **Campos:** Cód. cliente, SKU interno, Produto, Endereço contado (texto
  livre, placeholder "Rua / prateleira / caixa"), Contagem física (número,
  `step="1"`), Custo unitário (opcional, pré-preenchido pelo catálogo em
  `applyProduct`, `:2506-2511`), Referência e Motivo do ajuste.
- **O produto:** o catálogo inteiro do cliente ativo vem de
  `/api/skus?limit=5000` e `/api/products?limit=5000` (`:2398-2410`) e o
  digitado é casado no navegador por `findExistingProduct`
  (`features/warehouse-ops/receiving.tsx:241-251`): primeiro pelo SKU
  interno, depois pelo código do cliente, por fim pelo código de barras. O
  casado aparece no cartão com "Usar este cadastro"; sem casar, "Produto
  ainda não localizado" (depois de o catálogo chegar, carregamento v2, parte
  13c).
- **O envio:** só com produto casado, endereço, contagem maior ou igual a
  zero e motivo com 3 caracteres ou mais (`canSubmit`, `:2445-2450`). A
  chamada (`:2457-2481`) manda `sku_code` do produto casado, o endereço como
  foi digitado, o custo do campo ou do catálogo e `occurred_at` do relógio do
  navegador; a chave de idempotência é por tentativa (`useTentativaDaEscrita`,
  "Tentar de novo" com o mesmo pedido, parte 13k). O botão é o `BotaoDeAcao`
  ("Registrando…").
- **Depois do sucesso:** toast "Contagem registrada" ou "Estoque ajustado ·
  Diferença registrada: −3"; a tela limpa só a contagem, o motivo e a
  referência e mantém Cód. cliente, SKU interno, Produto e Endereço
  (`:2497-2499`). Não há lista do que foi contado.
- **Textos fora de rótulo, dado e ação:** o subtítulo da página, "Conte um
  item num endereço; a diferença vira ajuste com evento.", o bloco
  "Confirmação operacional", os cartões "Regra operacional" e "Memória do
  Agent Dute" e o selo "ajuste auditado".
- **De outras telas:** "Contar este item", na ficha do item
  (`pages/estoque.tsx:1047-1052`), é um link para `/wms/contagem` sem levar o
  item nem a prateleira.

### 3.2 A callable e a transação

`recordCycleCount` (`functions/wms/src/index.ts:6929-6941`): entra por
`requireWarehouseWrite` (owner, admin, interno e wms; `:1448`) e
`requireCustomerScope`; a entrada é `CycleCountSchema`
(`domain/cycle-count-input.ts`: `counted_qty` não negativo, sem inteiro nem
teto; `reason` com 3 ou mais; `location_id` qualquer texto; `occurred_at`
qualquer string). A transação é `recordCycleCountTransaction`
(`domain/operations.ts:1945` até perto de `:3012`), no modo `cycle`, nesta
ordem:

1. Valida cliente, SKU, endereço e motivo; recusa contagem negativa
   (`:1958-1976`). O endereço só perde os espaços: não vai para maiúsculas
   nem é conferido em `warehouse_positions`.
2. Recibo idempotente em `operational_operations` (a mesma chave com o mesmo
   corpo devolve o resultado anterior; com outro corpo, recusa; `:1991-2010`
   e `:651-660`) e o congelamento do estoque (`system_controls/inventory`,
   `movements_frozen`; `:706-730`).
3. Exige o saldo exato do SKU naquela posição (`exactBalanceQuery`,
   `:732-744`); sem ele, "Saldo não encontrado para SKU … no local …. Cadastre
   o recebimento antes do inventário cíclico." (`:2183-2191`).
4. A contagem é o novo saldo da prateleira. Abaixo da reserva, recusa ("A
   contagem física (N) é menor que a reserva ativa (R)…", `:2219-2225`). Com
   reserva, lê `stock_reservations` da prateleira: reserva `picked` recusa
   ("tem itens separados esperando a entrega (pedido X). Conte depois da
   entrega.") e reserva `reserved` com linha de separação já separada
   (`pick_lines.separated_qty > 0`) recusa pelo mesmo motivo (`:2228-2270`).
5. Lê todos os saldos do SKU (`:2280-2283`), porque a projeção do portal é
   por SKU.
6. Grava: o saldo (`qty_on_hand`, `qty_available`, `status: empty` quando
   zera, `last_cycle_count_*`; `:2765-2797`); o documento `cycle_counts`
   (antes, contado, diferença, motivo, referência, ator, hora; `:2801-2838`);
   com diferença, o movimento ENTRADA ou SAIDA com `source:
   functions_cycle_count` (`:2841-2866`; `createMovement` grava o
   `occurred_at` do navegador em `data` e `occurred_at`, `:1336-1365`), a
   projeção `client_inventory` (`updateClientInventory`, `:2870-2888`) e os
   agregados do catálogo com custo (`applyCatalogStockAggregates`, `cost =
   delta × unitCost`, `:2889-2892`); sem diferença, só o snapshot da projeção
   (`:2896-2929`); o evento `inventory.adjusted` ("Inventário cíclico
   ajustado" ou "… sem divergência", `severity: attention` quando há
   diferença, a prateleira só no payload; `:2932-2985`); o recibo (`:3011`).
7. O custo: `unitCost = input.unit_cost || saldo || catálogo` (`:2491-2498`).
   Com diferença, `updateClientInventory` chama `rememberCatalogPrice`
   (`:1026-1035`), que grava `preco_unit` em `catalog_prices` quando o custo
   é maior que zero (`domain/catalog-prices.ts:92-107`); sem diferença,
   `setClientInventorySnapshot` faz o mesmo (`:1097-1102`). `catalog_prices`
   é a base do `merchandiseValue` do ad valorem (`index.ts:3555`).

### 3.3 O que a gravação muda e o que ela não toca

- **Não toca a caixa.** O `box_code` é zerado fora da abertura
  (`operations.ts:1961`) e `warehouse_boxes` só é lido e escrito no bloco do
  modo de abertura (`:2119` e `:2754`). `lines[]` e `taken_lines` da caixa
  (a regra em `lib/dominio/src/saldo-da-caixa.ts`) ficam como estavam. O
  Mapa, as Etiquetas, "Posições ocupadas", a sugestão da caixa mais antiga
  na separação e "Etiquetas para trocar" leem a caixa. A regra de ouro do
  mapa, "por posição e SKU, a soma do conteúdo das caixas é igual ao saldo"
  (`docs/mapa-do-armazem-enderecamento-dirigido.md:109-114`), quebra a cada
  diferença gravada, e nenhuma tela mostra a divergência
  (`docs/plataforma/separacao-com-caixas.md:791-794`).
- **Não confere a posição.** Um endereço inexistente passa quando por acaso
  há saldo nele; "b-10" ou "B10" dão "Saldo não encontrado" para um saldo em
  "B-10"; o código da caixa digitado no endereço dá o mesmo; `RECEBIMENTO` e
  `EXPEDICAO` são aceitos (`domain/areas-de-passagem.integration.test.ts:463`).
- **Não abre fila para ninguém na produção.** O evento de atenção só abre
  aviso na caixa antiga do agente onde o agente do núcleo não roda
  (`operations.ts:592-596`, `domain/caixa-do-agente.ts:15-17`,
  `CORE_AGENT_PROJECTS` inclui o `dute-prod`); o painel "Para decidir" lê só
  alertas de parados, anotações e playbooks (`pages/agente-painel.tsx:38`); o
  "Precisa de você" da Armazenagem não conta eventos. O rascunho de aviso ao
  cliente ("Estoque atualizado pela Dutelog") só nasce quando alguém roda a
  sincronização (`syncOperationalNotificationsFlow`, `index.ts:1855-1895`,
  pela tela antiga `pages/ai-control.tsx`), um por evento `inventory.*`
  (`notificationDraftFromEvent`, `:1640-1660`), e precisa de aprovação.
- **Redata o que ajusta para mais.** As datas do FIFO saem das ENTRADAs do
  razão pelo `created_at` do movimento (`domain/datas-do-saldo.ts:228-234`):
  a diferença para mais ganha a data da contagem e passa a ser o mais novo da
  prateleira; a hora do navegador não entra aí. O relógio dos parados não
  muda (`functions_cycle_count` não está em `ORIGENS_QUE_CONTAM`,
  `lib/dominio/src/parados.ts:51-63`).
- **Não cobra.** `functions_cycle_count` fica fora das entradas, saídas e
  movimentações da fatura (`domain/billing-scope.ts:98-100`; a régua
  `billing-callables.integration.test.ts:621-640` semeia um e confirma). O
  que muda é o valor da mercadoria, pela quantidade e, se o custo for
  digitado, pelo preço.

## 4. Achados

Cada achado tem o número com que passou pela verificação (seção 8), a
severidade pela recontagem de hoje (alta = impede a recontagem ou deixa o
saldo ou o registro das caixas errado; média = atrapalha muito ou gera
retrabalho; baixa = polimento) e o que fazer. Os de tipo "confirmação" são o
que está certo e vale manter.

### 4.1 O registro das caixas

- **F01 · alta · lacuna. A contagem cíclica não sabe de caixa.** O modo
  `cycle` descarta o `box_code` (`operations.ts:1961`) e nunca lê nem
  escreve `warehouse_boxes` (só o bloco da abertura, `:2119` e `:2754`). A
  diferença contada vira ENTRADA ou SAIDA no saldo da prateleira, e o
  conteúdo da caixa (`lines[]` ou as linhas da abertura por `box_code`) e o
  retirado pela separação (`taken_lines`) ficam como estavam. Tudo que lê a
  caixa passa a divergir do razão: o Mapa soma o saldo das caixas e conta a
  prateleira em "Posições ocupadas" enquanto houver caixa `stored`
  (`lib/warehouse-map.ts:171` e `:224`); a etiqueta imprime entrada menos
  retirado (`lib/warehouse-labels.ts:334`); a separação sugere a caixa mais
  antiga pelo saldo de cada caixa (`domain/pick-progress.ts:784`) e marca
  `emptied` pela conta dela. É a divergência que a recontagem quer eliminar,
  recriada pelo próprio registro dela, e foi por isso que a recontagem de
  16/11 foi gravada por script. *O que fazer:* decidir antes de começar
  (seção 7, pergunta 1); no produto, uma porta "recontar caixa" (seção 6).
- **F04 · alta · lacuna. Não existe folha do que o sistema espera em cada
  caixa, nem tela que mostre caixas × razão.** O Mapa guarda o saldo do razão
  ao lado das unidades das caixas sem confrontar os dois
  (`lib/warehouse-map.ts:174`; só mostra "Saldo sem caixa registrada" quando
  a prateleira não tem caixa, `pages/warehouse-map.tsx:471`); `reports.ts`
  não lê caixa; o núcleo não lê `warehouse_boxes`; nenhuma página lê
  `cycle_counts`. O relatório diário da regra de ouro previsto no desenho do
  mapa não existe. O único leitor que junta saldo, movimentos e caixas é
  `tools/corrigir-codigo-do-produto/ler-estoque.mjs`, por código. Sem a
  folha, a pessoa compara o físico com a etiqueta, e a divergência que já
  existe entre caixa e razão se mistura com a divergência física do dia. *O
  que fazer:* a folha por prateleira só de leitura, antes de começar; é o
  primeiro PR da seção 6.
- **F05 · alta · risco. A caixa vazia continua ocupando a prateleira, e a
  caixa física sem registro não tem como nascer com conteúdo.** Contar zero
  zera o saldo, mas a caixa segue `stored`: só a separação
  (`pick-progress.ts:871`) e o script marcam `emptied`, e `removeWarehouseBox`
  recusa caixa com conteúdo (`warehouse-boxes.ts:944`). "Cadastrar caixa já
  armazenada" só existe dentro do workspace da abertura e cria a caixa sem
  conteúdo (`inventory.tsx:836` e `:1344`). *O que fazer:* hoje, a caixa
  vazia sai pelo plano do acerto; reencaixotar não tem caminho até haver a
  porta por caixa.
- **F20 · média · melhoria. A etiqueta e o Mapa dizem o saldo da caixa
  (entrada menos retirado), não a entrada.** O retirado é gravado só pela
  separação (`pick-progress.ts:863`); o razão vem dos movimentos. A etiqueta
  pode estar errada com o razão certo (a separação tirou de outra caixa sem
  "Outra caixa"; a entrada da abertura veio da etiqueta do fornecedor) ou o
  contrário. Quem conta não distingue "falta peça" de "a separação tirou
  daqui e a etiqueta não foi trocada". *O que fazer:* a folha de contagem com
  entrada, retirado e saldo por caixa; reimprimir "Etiquetas para trocar"
  antes de começar.

### 4.2 A peça que a tela não aceita e os desvios

- **F03 · alta · lacuna. A peça achada onde o razão não tem saldo não
  entra.** O modo `cycle` exige saldo existente do SKU na prateleira
  (`operations.ts:2183-2191`): a peça na prateleira errada, o tamanho trocado
  (o XGG que era XG) e a caixa física sem registro param em "Saldo não
  encontrado… Cadastre o recebimento antes do inventário cíclico". A
  mensagem manda ao Receber, que cria uma chegada cobrada (`wms_receiving` é
  a única entrada cobrada, `domain/billing-scope.ts:98`) e não tira a peça de
  onde ela falta. Não existe callable de transferência entre prateleiras
  (`index.ts`: só `openAreaPutaway`, das áreas de passagem). O desvio que
  existe é o lançamento manual ("Ajustar saldo" e "Registrar movimentação" em
  Estoque › Itens, `pages/estoque.tsx:300-308` e `:1062-1070`): dois
  lançamentos à mão, não atômicos, com Origem e Destino de texto livre cujos
  padrões são `ESTOQUE_BTG`, `FORNECEDOR` e `CLIENTE`
  (`pages/movements.tsx:450-458` e `:533-541`); a ENTRADA cria saldo na
  posição digitada sem conferir `warehouse_positions`
  (`operations.ts:1391-1531`), então com os padrões o saldo nasce em
  "ESTOQUE_BTG", fora do mapa; ele também recusa o SKU fora do cadastro
  (`:1472-1477`), então o tamanho que ainda não existe não entra nem por
  ele, e grava o evento "Entrada manual de estoque" (`inventory.received`),
  não `inventory.adjusted`, o que esconde depois os acertos feitos por esse
  caminho. *O que fazer:* hoje, listar esses casos à
  parte e gravá-los pelo plano do acerto (bloco `transferencias`), que faz as
  duas pernas juntas; no código, a mensagem certa e uma ação "Transferir" da
  coordenação (seção 6). *No código desde 23/11/2026 (PR 641):* a ficha do item com
  caixa guardada não mostra "Ajustar saldo", e "Contar em …" é a ação
  principal dela; o lançamento manual fica só para o item sem caixa
  (`pages/estoque.tsx`, trava em `estoque.carregamento.test.tsx`).
- **F08 · média · risco. "Endereço contado" é texto livre comparado ao pé
  da letra.** `locationId` só perde os espaços (`operations.ts:1958`) e a
  consulta é por igualdade (`:732-744`): "b-10", "B10" ou o código da caixa
  (que o placeholder "Rua / prateleira / caixa" sugere) dão "Saldo não
  encontrado"; um endereço válido digitado por engano ajusta a prateleira
  errada quando ela tem saldo do mesmo SKU; `RECEBIMENTO` e `EXPEDICAO` são
  aceitos e mudam o "Em recebimento" do portal
  (`areas-de-passagem.integration.test.ts:463`). *O que fazer:* hoje, a
  folha com o código da prateleira em maiúsculas e a instrução de não digitar
  a caixa; no servidor, maiúsculas e posição ativa de `warehouse_positions`;
  na tela, a prateleira escolhida numa lista (mockup).

### 4.3 A tela usada em sequência

- **F02 · alta · defeito. Depois de um sucesso, o SKU interno anterior
  continua no formulário e manda na identificação.** A tela limpa só a
  contagem, o motivo e a referência (`inventory.tsx:2497-2499`) e
  `findExistingProduct` casa primeiro pelo SKU interno, depois pelo código do
  cliente (`receiving.tsx:241-251`). Quem digita o próximo Cód. cliente sem
  apagar o SKU anterior vê o cartão do produto anterior e, se não reparar,
  grava a contagem nele (`sku_code: existingProduct?.skuCode`,
  `inventory.tsx:2465-2469`): um ajuste errado em dois SKUs. O "Custo
  unitário" também não é limpo, e o corpo manda o custo que ficou no campo
  (`:2470-2472`): mesmo acertando o produto, o ajuste pode sair com o custo
  do anterior (F07). *O que fazer:* hoje, apagar os quatro campos (os três do
  produto e o custo) antes de cada SKU; no código, limpar o produto e o custo
  no sucesso (ou casar primeiro pelo campo que mudou por último) e levar o
  foco ao Cód. cliente.
- **F10 · média · lacuna. Contagem cega sem confirmação da diferença, sem
  desfazer e sem lista do que já foi contado.** A tela não mostra o saldo nem
  a reserva da prateleira ("O saldo atual será lido no backend…",
  `inventory.tsx:2642-2648`) e grava no primeiro clique; a diferença só
  aparece no toast (`:2484-2492`). Desfazer é outra contagem, com outro
  movimento e outro evento. `cycle_counts` tem tudo (antes, contado,
  diferença, ator, hora), mas nenhuma página o lê. *O que fazer:* com
  mockup, mostrar saldo e reserva ao escolher produto e prateleira, pedir
  confirmação acima de um limite e listar as contagens do dia por
  prateleira.
- **F16 · média · melhoria. "Motivo do ajuste" obrigatório mesmo sem
  divergência.** O servidor exige 3 caracteres em toda contagem
  (`cycle-count-input.ts:31`) e a tela só habilita o botão com ele
  (`inventory.tsx:2445-2450`), também quando a contagem confere; Motivo e
  Referência limpam a cada sucesso. Em centenas de contagens o motivo vira
  qualquer coisa e deixa de servir à auditoria. *O que fazer:* motivo da
  rodada preenchido uma vez, ou obrigatório só com diferença (mockup).
- **F17 · média · risco. O esforço da tela como está.** Três a cinco
  gravações por caixa, somando no papel as caixas do mesmo SKU na mesma
  prateleira: entre 600 e 1.000 gravações com motivo, sem lista do contado e
  com o produto anterior casado pelo SKU (F02). *O que fazer:* as regras de
  campo da seção 5 e os PRs 1 e 2 da seção 6.
- **F26 · baixa · melhoria. "Contar este item" leva à Contagem sem levar o
  item nem a prateleira** (`pages/estoque.tsx:1047-1052`). *O que fazer:*
  levar o SKU e a prateleira na rota e preencher os campos (mockup).
- **F25 · baixa · melhoria. No celular cabe em 390 px, mas sem leitura de
  código, com campos de 40 px e foco que não volta ao primeiro campo.** O
  botão tem 44 px (`inventory.tsx:2654`); os `Input` têm 40
  (`components/ui/input.tsx:10`); um leitor Bluetooth que manda Enter
  dispara o envio. *O que fazer:* com mockup, leitura pela câmera, campos de
  44 px e foco no primeiro campo depois do sucesso.
- **F24 · baixa · melhoria. A aba está fora da v3 e tem legenda que a regra
  1.2 proíbe.** `/wms/contagem` não está em `TELAS_DO_WMS_NA_V3`
  (`lib/wms-v3.ts:11-28`); o subtítulo, "Conte um item num endereço…", o
  bloco "Confirmação operacional", os cartões "Regra operacional" e "Memória
  do Agent Dute" e o selo "ajuste auditado" são legenda; o `axe` roda em dois
  estados da aba (o catálogo que falhou,
  `devolucoes-e-contagem.carregamento.test.tsx:380`, e o resultado incerto,
  `escritas-por-tentativa.test.tsx:520`), mas a lista dos textos do formulário
  não existe em teste nenhum, nem o `axe` nos estados vazio, produto achado,
  enviando e recusado. O cartão do agente promete o que a produção não faz
  (F14). Qualquer mudança nesta tela pede
  mockup v3 aprovado e o alinhamento de UX decidido em 23/10/2026.

### 4.4 Reserva, separação e concorrência

- **F09 · média · risco. Reserva e separação em aberto travam a correção
  para baixo, e contar enquanto se separa grava um número que já mudou.** As
  três recusas (`operations.ts:2219-2270`) estão certas (F28), mas: a
  prateleira com pedido aprovado só se conta com o reservado incluído; a
  prateleira com linha já separada ou separado esperando a entrega não se
  conta até a entrega, e os pedidos da BTG levam de 3 a 4 dias; a pessoa só
  descobre a reserva na recusa; e a peça que o separador já tirou da
  prateleira antes de gravar a linha passa na trava e é contada a menos. O
  congelamento (`movements_frozen`) para a contagem também. *O que fazer:*
  decisão da seção 7 (pergunta 3): pedidos abertos entregues ou cancelados
  antes, ou as prateleiras com reserva por último, com a separação parada
  naquela rua.
- **F18 · média · risco. Duas pessoas na mesma prateleira e a contagem
  repetida não têm teste nem aviso.** A contagem é o novo saldo
  (`operations.ts:2214`); duas gravações seguidas ou concorrentes deixam a
  última e geram dois `cycle_counts` e dois eventos (o da que só confirma a
  anterior sai `info`; só o que muda o saldo sai `attention`); a chave de
  idempotência é por tentativa da tela, então nunca colidem. Os testes de
  concorrência do WMS cobrem a aprovação de reserva
  (`operations.integration.test.ts:381`) e a conclusão da separação
  (`pick-progress.integration.test.ts:368`); a contagem cíclica não tem teste
  de concorrência, de repetição com chave distinta nem da chave com outro
  corpo. *O que fazer:* hoje, uma pessoa só grava, por rua; testes de
  integração dos três casos; decidir se a prateleira contada por outra
  pessoa há poucos minutos recusa ou avisa.

### 4.5 Dinheiro e dados

- **F07 · média · risco. O "Custo unitário" da contagem aparece para quem
  conta, prevalece sobre o catálogo e reescreve o preço do SKU na base do
  ad valorem.** A tela mostra o campo a todo papel que grava, sem guarda por
  papel (`inventory.tsx:2607`). O preço do catálogo só chega a quem vê valor:
  o leitor do app apaga os campos de dinheiro de `/api/skus` e
  `/api/products` para quem não passa em `canSeeCatalogPrice` (owner, admin e
  financeiro; `lib/cloud-api.ts`, `stripPublishedMoney`;
  `lib/permissions.ts:44`), então para wms e interno o campo vem vazio. O
  risco é o valor digitado: o servidor usa `input.unit_cost` antes do saldo e
  do catálogo (`operations.ts:2491`) e, com ou sem diferença,
  `rememberCatalogPrice` grava `preco_unit` em `catalog_prices` quando o custo
  é maior que zero (`:1026-1035`, `:1097-1102`; `catalog-prices.ts:92-107`),
  a base do `merchandiseValue` do ad valorem (`index.ts:3555`); os agregados
  de custo de `skus` e `products` são apagados a cada escrita
  (`publishedMoneyDeletes`), então `catalog_prices` é a única escrita de
  dinheiro que a contagem alcança. Um "12" no campo errado muda o preço de
  todo o saldo daquele SKU e a fatura de novembro, sem evento próprio. *O que
  fazer:* hoje, ninguém toca no campo, e owner ou admin conferem
  `catalog_prices` no fim; no código, o modo `cycle` ignora `unit_cost` e a
  tela esconde o campo de quem não vê preço.
- **F11 · média · defeito. A contagem aceita quantidade fracionada e sem
  teto.** `counted_qty` é `z.number().nonnegative()` sem `.int()` nem
  máximo (`cycle-count-input.ts:28`); a tela confia no `step="1"` do
  navegador (`inventory.tsx:2597-2603`); a API e a callable direta aceitam
  2,5 ou 2.500.000. *O que fazer:* `.int()` e um teto, com caso em
  `cycle-count-input.test.ts`; confirmação acima de um limite na tela.
- **F12 · média · risco. `occurred_at` vem do navegador sem validação.**
  Qualquer string (`cycle-count-input.ts:33`) vira a data do movimento, do
  `cycle_counts` e do `last_cycle_count_at`; o evento e o FIFO usam a hora do
  servidor (`createEvent`; `datas-do-saldo.ts:232`) e a cobrança ignora a
  contagem, então um relógio errado só desordena o Histórico de movimentos e
  a hora do registro. `recordOperationalEvent` descarta a hora do cliente
  (`index.ts:6999`); a contagem não. *O que fazer:* no modo `cycle`, a hora
  do servidor; conferir o relógio dos aparelhos antes de começar.
- **F13 · média · risco. FIFO por data: o ajuste para mais nasce "de hoje",
  o para menos apaga as datas mais antigas, e "zerar e contar de novo"
  redata a prateleira inteira.** As datas saem de toda ENTRADA do razão pelo
  `created_at` (`datas-do-saldo.ts:14` e `:232`); a diferença para mais ganha
  a data da contagem e vai para o fim da fila, no portal e na sugestão da
  caixa mais antiga. O relógio dos parados não muda (`parados.ts:51-63`). *O
  que fazer:* instrução de campo: nunca zerar para recontar; decisão da
  seção 7 sobre a data que a ENTRADA de contagem deve valer.

### 4.6 Quem ajusta, quem revisa e o que o cliente vê

- **F06 · alta · lacuna. Quem conta é quem ajusta.** `recordCycleCount`
  entra por `requireWarehouseWrite` (owner, admin, interno e wms;
  `index.ts:1448`) e grava movimento, saldo, portal e agregados na mesma
  chamada, inclusive zerando a prateleira sem reserva, sem segunda contagem,
  aprovação ou limite. O modelo alvo de `docs/modulos-e-permissoes.md:122` e
  `:143` promete o contrário: "wms conta, interno aprova ajuste" e "resultado
  publicado somente após revisão, quando afetar saldo do cliente". *O que
  fazer:* decisão da seção 7 (pergunta 2); no código, um estado pendente
  acima do limite com a confirmação da coordenação, que muda a linha de
  `recordCycleCount` em `callables-papeis` e pede mockup da fila.
- **F14 · média · lacuna. Na produção o evento de atenção não cai em fila
  nenhuma, e a tela promete o contrário.** O aviso na caixa antiga do agente
  só abre onde o agente do núcleo não roda (`operations.ts:593-597`,
  `caixa-do-agente.ts:15-17`; `CORE_AGENT_PROJECTS` tem o `dute-prod`); o
  "Para decidir" lê só alertas de parados, anotações e playbooks
  (`pages/agente-painel.tsx:38`); o "Precisa de você" tem a linha "avisos
  para revisar" da caixa antiga, suprimida onde o agente do núcleo roda
  (`lib/home-inbox.ts:253-268`); a rotina de avisos da Operação não tem
  `inventory.adjusted`. O evento fica em
  `events` e no Movimentações como "Ajuste · Contagem". *O que fazer:* hoje,
  a coordenação revisa Relatórios › Movimentações filtrado por origem
  "Contagem" ao fim de cada turno; decisão da seção 7 (pergunta 7).
- **F15 · média · risco. Quando a sincronização de avisos roda, cada evento
  da contagem vira um rascunho ao cliente "Estoque atualizado pela
  Dutelog".** Os rascunhos nascem em `syncOperationalNotificationsFlow`
  (`index.ts:1855-1895`), chamada pelo botão do painel antigo
  (`pages/ai-control.tsx`), que não abre onde o agente do núcleo está
  liberado (o `dute-homolog` e o `dute-prod`); a callable
  `syncOperationalNotifications` continua publicada e qualquer papel interno
  pode chamá-la (`lib/functions-api.ts:690-694`). Quando roda, lê até 500
  eventos e todo tipo `inventory.*` vira aviso ao cliente, salvo a abertura e
  o que cita `CX-` (`index.ts:1563` e `:1654`), inclusive o "conferido sem
  diferença". *O que fazer:* ninguém sincroniza nem aprova rascunho de
  estoque durante a recontagem; no código, `inventory.adjusted` vira aviso
  interno e o sem diferença não vira rascunho.
- **F23 · média · pergunta. O que a BTG vê.** O portal lê só
  `client_inventory`, que muda a cada gravação (`operations.ts:2870`), sem
  histórico, motivo nem aviso; as regras negam `events` e `movements` ao
  cliente. *O que fazer:* decisão da seção 7 (pergunta 4).
- **F27 · baixa · melhoria. A severidade `attention` em todo ajuste vira
  ruído numa recontagem planejada**, e não há evento de rodada que agrupe os
  ajustes com o resumo líquido. *O que fazer:* a sessão de recontagem da
  porta por caixa (seção 6).

### 4.7 Testes e ensaio

- **F19 · média · lacuna. Não existe ensaio da recontagem no emulador.** O
  cenário da BTG (`tools/acerto-btg-2026-10/cenario-emulador.mjs`) serve ao
  acerto por script: sem `taken_lines`, sem caixas `emptied`, sem reservas,
  sem usuários nem Functions; `--conferir` não compara a soma das caixas com
  o saldo. A primeira contagem real de hoje é também o primeiro teste do
  fluxo com o estado atual. *O que fazer:* um `--conferir-caixas` (a regra de
  ouro por posição e SKU) e o estado de 16/11 no cenário, antes de qualquer
  PR que mexa na contagem.
- O que os testes garantem hoje: a transação sem romper reservas
  (`operations.integration.test.ts:1641`), a espera da entrega do separado
  (`:1754`), a projeção agregada sem divergência (`:2513`), os agregados do
  catálogo (`:2578`), a reativação do arquivado (`:2754`), a entrada do
  schema (`cycle-count-input.test.ts`), os papéis
  (`callables-papeis.integration.test.ts:209`), a cobrança
  (`billing-callables.integration.test.ts:621`); no app, a espera do
  catálogo e a chave por tentativa
  (`devolucoes-e-contagem.carregamento.test.tsx:358`,
  `escritas-por-tentativa.test.tsx:275`). O que não tem teste: inteiro e
  teto (F11), posição inexistente e texto livre (F08), hora do navegador
  (F12), custo digitado (F07), duas pessoas e a repetição (F18), a lista dos
  textos e o `axe` do formulário (F24).

### 4.8 Processo

- **F21 · média · melhoria. O que o 16/11 ensina.** A quarta rodada (03/11)
  somou à azul-marinho 59 peças pela etiqueta do fornecedor, e a recontagem
  peça por peça de 16/11 provou que a abertura estava certa; o acerto teve
  de desfazer a rodada, mover o retirado entre caixas e esvaziar as três
  (`tools/acerto-btg-2026-10/README.md`, quinta rodada). Cinco rodadas de
  correção em três semanas (quatro gravações na produção), com divergências
  de várias naturezas: cadastro (a letra O no lugar do zero, o tamanho no fim
  do código, a família nomeada no gênero errado), peças tiradas para o saldão
  fora do sistema, a peça que ficou fora da contagem de uma caixa e a chegada
  repetida de 06/11. O que se repete é a correção feita sem recontar a peça e
  sem o sistema saber de qual caixa; a Referência de texto livre dá trilha
  legível, mas não liga a contagem ao registro da caixa. *O que fazer:* as
  regras de campo da seção 5.5 e o relatório caixas × saldo (F04) como
  fechamento.
- **F22 · média · pergunta. A recontagem de hoje vai pelo plano do acerto ou
  pela tela?** Seção 7, pergunta 1.

### 4.9 O que o crítico de completude apontou

Depois dos 33 achados, um revisor de completude apontou seis frentes que
ninguém tinha olhado. Quatro delas receberam uma rodada própria de leitura
(20 achados, G01 a G20, todos confirmados pelos dois revisores); o resumo de
cada uma vem depois da lista.

1. **Guardas abertas e chegadas em curso.** A transação da contagem lê só
   `stock_reservations` e `pick_lines`; não lê as tarefas de guarda abertas
   nem a caixa em `committing`. O domínio conhece o conceito
   (`domain/area-putaway.ts:39`, `OPEN_PUTAWAY`, "a guarda que ainda vai
   tirar peças da origem"). Uma prateleira contada com uma guarda a caminho
   dela, ou de saída dela, pode ficar errada quando a guarda conclui.
2. **O motor da abertura já conta por caixa.** No modo de abertura a mesma
   transação exige que a caixa exista, seja do cliente e esteja guardada
   naquela posição (`operations.ts:2117-2160`), soma ao saldo quando é mais
   uma caixa do mesmo SKU na prateleira (`additive`, `:2206-2215`) e grava a
   linha por `box_code`, com a conferência retomável
   (`domain/opening-inventory-conference.ts`). Está fechado para a BTG com a
   sessão concluída; a porta "recontar caixa" do PR 4 tem onde se apoiar.
3. **Ponto de volta.** Cada contagem grava saldo, `cycle_counts`, movimento,
   projeção do portal, agregados, `catalog_prices` (com custo), evento e
   recibo, e não existe desfazer; a volta de uma rodada errada (como a quarta
   rodada, desfeita em 16/11) não tem ferramenta. A produção tem PITR de 7
   dias e backup diário, e a volta é sempre para um banco novo
   (`docs/plataforma/backup-e-recuperacao.md`). Um export gerenciado antes da
   primeira gravação custa pouco.
4. **Não há como marcar a prateleira "em contagem".** `warehouse_positions`
   tem os status `review` e `blocked`, que a guarda respeita como destino
   (`domain/warehouse-positions.ts:117-140`), mas a contagem não lê a posição
   (F08) e a reserva e a separação não foram conferidas quanto a esses
   status; o único congelamento (`movements_frozen`) para a contagem também.
5. **A peça de SKU arquivado e a peça fora da zona.** O acerto arquivou os
   SKUs errados já em zero; o catálogo da aba não traz arquivados, e a
   reativação só existe no modo de abertura (`operations.ts:2041-2060`). A
   peça cujo cadastro certo foi arquivado cai em "ainda não localizado".
6. **Afirmações sem teste.** Recontar depois de zerar (o saldo `empty` que
   deveria aceitar nova contagem), "Mais de um saldo existe", a hora do
   navegador, a quantidade fracionada e a contagem com guarda aberta não têm
   teste na cíclica.

O que a rodada das lacunas confirmou:

- **Guardas e chegadas (G01 a G05).** A contagem não lê `putaway_tasks` nem
  a caixa em `committing`. Contar o RECEBIMENTO com guarda aberta grava um
  saldo que a guarda ainda vai baixar (G01); contar a prateleira de destino
  antes de a guarda concluir dá "Saldo não encontrado" ou dobra a prateleira
  quando a guarda soma (G02); a caixa em `committing` aparece na prateleira
  do Mapa com o saldo ainda no RECEBIMENTO (G03); a única lista das guardas
  abertas é Receber › "Para guardar" (G04). A decisão (G05) é de processo:
  parar o Receber e as guardas durante a recontagem, ou contar as áreas de
  passagem por último, com as guardas concluídas antes.
- **O motor da abertura (G06 a G10).** Não serve como está para a
  recontagem: iniciar a sessão trava o portal (`outbound_blocked`) e marca o
  faturamento "em abertura" (G06); o conteúdo da caixa da abertura é a soma
  de `opening_inventory_lines` por `box_code`, sem sessão nem status, e não
  existe a primitiva "conteúdo = contado" (G07); a soma `additive` só vale
  para saldo da própria sessão sem reserva (G08); cada linha reescreve o
  catálogo e `catalog_prices` e exige custo, gênero e grupo (G09); a sessão
  única por cliente prende "Corrigir caixa", a conferência e as datas do FIFO
  (G10). A porta "recontar caixa" do PR 4 reaproveita a validação da caixa e
  a soma por prateleira, com primitiva própria e sem o resto.
- **Ponto de volta (G11 a G15).** Nenhum marco antes da primeira gravação:
  nem export, nem o minuto do PITR anotado, nem um manifesto "antes" (G11);
  a volta por PITR ou import é por coleção inteira e devolveria também os
  pedidos do dia, porque contagem e separação escrevem em `stock_balances`,
  `movements` e `events` (G12); `cycle_counts` guarda o `qty_before` de cada
  contagem, mas nenhuma ferramenta lê isso para uma volta seletiva (G13);
  não existe "pare só a contagem" (G14); o PITR cobre 7 dias e a última
  rodada errada foi descoberta 13 dias depois (G15).
- **A prateleira em contagem (G16 a G20).** `review` e `blocked` só freiam a
  guarda e o motor de caixas; a reserva do pedido, a separação e a própria
  contagem nunca leem `warehouse_positions` (G16); o único congelamento é
  tudo ou nada e só liga por script (G17); pôr "em verificação" é um clique
  por prateleira, de owner, admin ou interno, e o evento não diz o status nem
  o motivo (G18); `review` quer dizer "uma recusa marcou", não "em contagem"
  (G19); a base que existe é o status lido em transação pela guarda, com
  papel e evento (G20).

### 4.10 O que está certo e vale manter

- **F28.** As travas de reserva, `picked` e linha separada; a semântica
  "contagem = novo saldo da prateleira"; a idempotência pela chave da
  tentativa e pelo hash do corpo (`operations.ts:651-660`); os papéis; o
  evento no mesmo fluxo, com a prateleira só no payload; o carregamento v2
  na aba (`BotaoDeAcao`, "Tentar de novo", a espera do catálogo); as
  consultas sem índice composto.
- **F29.** A contagem não entra na cobrança por movimento
  (`billing-scope.ts:93-100`), não mexe no relógio dos dias parado nem em
  `ai_measures` e `ai_case_memory`; nos relatórios é "Ajuste · Contagem". O
  lançamento manual (`functions_manual_inventory`) conta no relógio: corrigir
  por ele mascara item parado.
- **F30.** O `total_cost = 0` da contagem sem divergência (Fase 7) está
  corrigido: `setClientInventorySnapshot` só grava custo maior que zero e
  `merchandiseValue` calcula saldo × `preco_unit` (`catalog-prices.ts:146`).
- **F31, F32, F33.** O isolamento por cliente (`requireCustomerScope`,
  `customer-isolation.integration.test.ts:94`); as Rules (o cliente não lê
  `cycle_counts`, `stock_balances`, `movements`, `warehouse_boxes` nem
  `events`, `firestore.rules:1097`); a zeragem apaga `cycle_counts` com o
  estoque, por descoberta (vale nomear em `APAGADAS_DE_PROPOSITO`).

## 5. A recontagem caixa a caixa com o que existe hoje

### 5.1 O passo a passo por caixa

Uma caixa física com três SKUs, na prateleira B-10:

1. Abrir a caixa e contar cada SKU. Como a aba grava por **SKU × prateleira**,
   somar antes todas as caixas do mesmo SKU que estão na mesma prateleira: a
   tela não aceita o código da caixa e não sabe de qual caixa falta.
2. Digitar o código do cliente (ou o SKU, ou o código de barras), conferir o
   cartão do produto, digitar "B-10" como está na etiqueta da posição (com
   hífen e em maiúsculas), a contagem total da prateleira para aquele SKU,
   um motivo e, se quiser, a referência.
3. "Registrar contagem": o toast diz se houve diferença; o portal da BTG já
   mostra o novo saldo; o evento ficou em `events`.
4. Repetir para o segundo e o terceiro SKU. Antes de digitar o próximo
   código, apagar o SKU interno do anterior (seção 4, achado sobre o produto
   que continua casado).

Cerca de 200 caixas em 43 prateleiras, três a cinco SKUs por caixa: entre
600 e 1.000 gravações, cada uma com motivo, sem lista do que já foi contado
e sem folha do que o sistema espera em cada caixa.

### 5.2 Onde trava

- A peça achada numa prateleira onde o SKU não tem saldo (a peça na
  prateleira errada, o tamanho trocado, a caixa física sem registro): "Saldo
  não encontrado… Cadastre o recebimento".
- A prateleira com reserva de pedido aprovado: a contagem precisa incluir o
  reservado; abaixo dele, recusa.
- A prateleira com linha já separada ou com separado esperando a entrega:
  recusa até a entrega. Com os pedidos da BTG levando de 3 a 4 dias para
  separar, essas prateleiras ficam para o fim.
- O estoque congelado (`movements_frozen`) para tudo, inclusive a contagem.
- O endereço em minúsculas, sem hífen ou com o código da caixa: "Saldo não
  encontrado".

### 5.3 O que fica inconsistente

Toda diferença gravada pela aba corrige o razão e deixa o registro das caixas
como estava: a etiqueta e o Mapa continuam com o número velho, a separação
continua sugerindo tirar de uma caixa que não tem a peça, a caixa que ficou
vazia continua ocupando a prateleira e a regra de ouro fica quebrada sem
nenhuma tela que a mostre. Foi por isso que a recontagem de 16/11 das
CX-000136, CX-000138 e CX-000140 foi contada no papel e gravada pelo plano do
acerto, não pela tela (`tools/acerto-btg-2026-10/README.md`, quinta rodada).

### 5.4 Os caminhos que existem hoje

| Caminho | O que grava | O que não faz |
|---|---|---|
| Aba "Contagem cíclica" | O saldo da prateleira por SKU, com movimento, evento e recibo, na hora. | Não toca a caixa; não cria saldo em prateleira nova; grava sem conferir a diferença. |
| "Ajustar saldo" e "Registrar movimentação" (Estoque › Itens, `pages/movements.tsx`) | ENTRADA ou SAIDA por SKU e posição (`createInventoryMovement`), inclusive em posição nova. | Origem e Destino de texto livre com os padrões `ESTOQUE_BTG`, `FORNECEDOR` e `CLIENTE`: com os padrões, o saldo nasce fora do mapa. Sem as travas de separação da Contagem. Não toca a caixa. |
| Plano do acerto (`tools/acerto-btg-2026-10`) | A caixa e o saldo juntos (`baixar_caixa` com itens, `ajustar_linha`, `adicionar_linha`, `mover_retirado`, `remover_caixa`), com dry-run e recibo. | Cada caixa divergente é uma operação escrita no `plano.mjs` e gravada da máquina do Leonardo. Desde a recontagem por caixa, lê a caixa pela regra do saldo, com os ajustes (`count_adjustments`), e recusa mexer no item que a recontagem ajustou e na caixa inteira com ajuste (README da pasta, "A caixa recontada"). |
| `tools/corrigir-codigo-do-produto` | O tamanho errado, pela transferência entre SKUs. | Só o caso do código do cliente. Leva o ajuste da recontagem do código errado para o certo junto com as peças e, no mesmo SKU, aceita a recontagem por caixa sem diferença (decisões de 17/11/2026); o `ler-estoque.mjs` mostra o ajuste e o que fica. |

### 5.5 Regras de campo, se a recontagem começar com o que existe

1. Peça por peça, caixa aberta. Nunca pela etiqueta do fornecedor nem pela da
   Dutelog: foi assim que a quarta rodada pôs 59 peças que não existiam.
2. A folha por prateleira, gerada antes só de leitura, com caixa, SKU,
   entrada, retirado, saldo esperado e reservado; o contado é anotado por
   caixa, e a soma por SKU é o que vai para a tela.
3. A ordem é por rua e prateleira (a `sequence` de `warehouse_positions`,
   a mesma da lista de separação). As prateleiras com pedido aberto (reserva
   ou linha separada) ficam para o fim, com a separação parada naquela rua, ou
   os pedidos são entregues ou cancelados antes.
4. Uma pessoa só grava, por rua. Quando a diferença passa de um limite (10
   peças ou 10%), outra pessoa conta a caixa antes de gravar. A segunda
   contagem é da operação, no papel: o sistema recebe só o número já
   conferido (decisão do Leonardo, 17/11/2026).
5. Grava-se só a diferença: nunca zerar a prateleira para contar de novo
   (redata o FIFO), nunca pelo Receber (cobra e duplica) e, no lançamento
   manual, nunca com os padrões de Origem e Destino.
6. Na tela: apagar os três campos do produto antes de cada SKU; o endereço
   como está na etiqueta da posição ("B-10"); "Custo unitário" sempre vazio;
   a Referência com a caixa ("CX-000136") e o motivo padrão ("Recontagem
   geral 17/11"), para o `cycle_counts` e o evento guardarem de qual caixa foi.
7. O que a tela não aceita (peça fora do lugar, tamanho trocado, caixa vazia,
   caixa sem registro) vai para uma lista à parte, por caixa, para o plano do
   acerto.
8. Ninguém roda a sincronização de avisos nem aprova rascunho de estoque. A
   coordenação revisa Relatórios › Movimentações filtrado por origem
   "Contagem" ao fim de cada turno; owner ou admin conferem `catalog_prices`
   no fim.
9. Os aparelhos com o relógio e o fuso certos.
10. O fechamento é a folha regerada: caixas × saldo sem diferença em cada
    prateleira, e a lista das divergências por caixa para a Cristiane.

*Com a bancada da contagem por caixa (PR 625; decisões do Leonardo de
17/11/2026, seção 7):* a recontagem grava pela tela
(`/estoque/contagem/rodada`, botão "Contagem por caixa" na Contagem), caixa a
caixa, e não pela aba cíclica: as regras 2 (a soma por SKU), 6 e 7 ficam para
quem ainda conta pela aba. O plano do acerto fica para a caixa sem registro;
a peça achada noutra prateleira entra como fora da lista, e a prateleira de
onde ela faltou se acerta quando for contada. A caixa com tamanho trocado
também se acerta pela bancada (decisão de 18/11/2026, seção 7): o tamanho
registrado recebe o que existe dele de fato (zero, se todas as peças são do
outro tamanho) e o tamanho certo entra por "Item fora da lista"; a prateleira
se conta inteira, porque o fora da lista pode puxar por um momento de outra
caixa ainda não contada, e a contagem dela acerta a diferença. Três casos não
fecham na bancada, e a caixa espera: o tamanho certo fora do cadastro, que o
plano do acerto cria antes (`criar_sku` em `tools/acerto-btg-2026-10`, rodado
da máquina do Leonardo), para a caixa se contar com ele por "Item fora da
lista"; a recusa por reserva de pedido no tamanho errado, que espera a linha do
pedido separar a menos e a coordenação concluir; e a recusa da prateleira que
precisa de acerto (`BOX_RECOUNT_SHELF_SHORT`), que passa antes pelo plano do
acerto. As guardas da prateleira se concluem antes de
contá-la, e as prateleiras com pedido em separação ficam para o fim, com a
separação parada naquela rua, ou o pedido é entregue antes. Uma pessoa por
rua, com a separação parada na rua em contagem, até a rodada ter o estado "em
contagem" (PR da coleção da rodada). A recontagem geral é uma rodada só, de
vários dias: a prateleira começada num dia continua no outro sem perder o que
foi confirmado.

## 6. Oportunidades de melhoria, em ordem

A ordem é a da dor da recontagem: primeiro o que não muda o sistema, depois o
que é só leitura, depois o servidor e, por último, as telas, que só entram
com mockup v3 aprovado. Um problema por PR, com o teste que falha antes. As
pranchas da proposta (a rodada por prateleira, a prateleira caixa a caixa, o
celular e a folha) estão em `docs/mockups/WmsContagem*.dc.html`, registradas
no README da pasta com o canvas privado; **a direção foi aprovada pelo
Leonardo em 17/11/2026**, com a segunda contagem fora do sistema.

0. **Sem código, antes de começar.** As regras da seção 5.5; a folha gerada
   por script só de leitura (um `ler-estoque.mjs` ampliado para todas as
   caixas do cliente ativo, por prateleira); a reimpressão das "Etiquetas para
   trocar"; a lista das prateleiras com reserva ou separação e das guardas
   abertas (Receber › Para guardar); o relógio dos aparelhos; um export
   gerenciado do Firestore antes da primeira gravação (seção 4.9, item 3).
   *Pronto quando* a folha impressa por rua traz entrada, retirado,
   saldo esperado e reservado por caixa e SKU, com a divergência caixa × razão
   que já existe marcada antes de contar.
1. **Folha de contagem e "Caixas × saldo", só leitura (F04, F20, F01).** A
   folha A4 por prateleira no molde da lista de separação (`/pedidos/lista`),
   na ordem de caminhada, com caixa, SKU, esperado e "Contado" em branco; e o
   relatório da regra de ouro (saldo do razão, soma das caixas, diferença) por
   prateleira, em Relatórios ou no Mapa, com a lista das contagens do dia. Sem
   callable nova: lê `warehouse_boxes`, `opening_inventory_lines`,
   `stock_balances`, `warehouse_positions` e `cycle_counts`. Tela com mockup,
   lista de textos e `axe`. *Pronto quando* a folha e o relatório batem com o
   emulador e o `--conferir-caixas` do cenário (PR 6) dá zero depois de um
   acerto. **No código desde 17/11/2026 (PR 615):** a folha em
   `/estoque/contagem/folha?rua=A` e o relatório em
   `/estoque/contagem/caixas`, os dois abertos pela Contagem, na v3, com os
   papéis do armazém; a conta em `lib/warehouse-ops/contagem-por-caixa.ts`
   (o esperado pelo `saldoDaCaixa` do domínio, a entrada pela
   `entradaDasCaixas`), as leituras as do Mapa e das Etiquetas e as
   contagens do dia lidas de `cycle_counts` por `occurred_at`. A caixa
   `committing` sai marcada "a caminho" e fora das somas; o saldo que
   nenhuma caixa tem sai como linha "sem caixa"; a prateleira que fecha no
   total e não por SKU conta como diferente ("2 itens diferem"). Conferido
   com a prancha pela folha de estilos do build, não com o emulador; o
   `--conferir-caixas` (PR 6) continua pendente.
2. **O servidor da cíclica mais seguro, sem tela (F11, F08, F07, F12, F15,
   F03, F18).** `counted_qty` inteiro com teto; o endereço em maiúsculas e
   conferido em `warehouse_positions`, com a área de passagem só para owner e
   admin; `unit_cost` ignorado no modo `cycle` (o preço muda só no Catálogo,
   por quem vê valor); `occurred_at` do servidor; a recusa "Saldo não
   encontrado" dizendo o caminho certo; `inventory.adjusted` como aviso
   interno e o sem diferença sem rascunho; a recusa da prateleira com guarda
   aberta ou caixa em `committing` e o respeito ao status `review` e
   `blocked` da posição (seção 4.9, itens 1 e 4); os testes das duas
   pessoas, da repetição, da chave com outro corpo, do recontar depois de
   zerar e do "Mais de um saldo existe". Cada um com o teste que falha antes
   (`cycle-count-input.test.ts`, `operations.integration.test.ts`,
   `rascunhos-de-aviso.integration.test.ts`). *Pronto quando* `billing-callables`
   e `callables-papeis` seguem verdes e nenhum valor digitado na Contagem muda
   `catalog_prices`.

   *No código desde 17/11/2026 (PR 616, três commits, só no modo `cycle`; a
   abertura não muda):* a quantidade inteira, com teto de 100.000, no esquema
   e na transação (a callable recusa a entrada fora do formato com a frase
   para quem opera, não mais com o `INTERNAL` do ZodError cru); o endereço em
   maiúsculas, a prateleira conferida em `warehouse_positions` (a recusa diz o
   que foi digitado) e RECEBIMENTO e EXPEDICAO, em qualquer grafia, só para
   owner e admin; o `unit_cost` digitado ignorado (o custo sai do saldo ou de
   `catalog_prices`, e a contagem não grava nada em `catalog_prices`, com ou
   sem diferença) e `occurred_at` do servidor, no movimento, no registro e no
   saldo. A tela ainda manda os três campos; o servidor trata. Ficam: a recusa
   "Saldo não encontrado" com o caminho certo, o `inventory.adjusted` como
   aviso interno, a guarda aberta e a caixa em `committing`, o status `review`
   e `blocked` da posição (pergunta 9) e os testes das duas pessoas, da
   repetição e da chave com outro corpo.
3. **A aba cíclica para a sequência, com mockup v3 (F02, F10, F16, F17, F24,
   F25, F26).** Limpar o produto no sucesso e levar o foco ao código; a
   prateleira escolhida numa lista; saldo, reserva e "em separação" antes de
   digitar; a diferença confirmada acima de um limite; o motivo da rodada
   uma vez; a lista das contagens do dia; "Contar este item" com o item e a
   prateleira; campos de 44 px e leitura pela câmera; sem legenda, com a
   lista de textos e o `axe`. *Pronto quando* uma prateleira com três SKUs se
   conta no emulador sem retocar nenhum campo do produto.
4. **Contagem por caixa, servidor e depois tela (F01, F05, F06, F14, F18,
   F27).** A callable "recontar caixa": a caixa e os itens contados; o
   esperado é entrada menos retirado; a diferença gravada no razão (pela
   própria `recordCycleCountTransaction`, ou chamando-a) e na caixa
   (`lines[]` ou as linhas da abertura, `taken_lines` intacto) na mesma
   transação; o item que a caixa não tinha entra, mesmo sem saldo prévio na
   prateleira; contado zero marca `emptied`; a caixa no `cycle_counts`, no
   movimento e no evento; uma sessão de recontagem (progresso por prateleira,
   quem, quando; eventos `inventory.recount_*` com o resumo líquido) e o
   ajuste acima do limite pendente da coordenação; a peça de SKU arquivado
   reativada como a abertura já faz (seção 4.9, item 5). O molde é o motor
   da abertura (seção 4.9, item 2): a validação da caixa, o `additive` por
   prateleira e a linha por `box_code`. Paridade com
   `saldo-da-caixa.ts` travada em teste; linhas novas em `callables-auth`,
   `callables-papeis`, nos índices e na zeragem (`test_full_reset_btg.py`); a
   régua `billing-callables` verde. *Pronto quando* recontar B-10 no emulador
   deixa caixas e razão iguais e o relatório do PR 1 em zero.

   *A regra e os leitores no código desde 17/11/2026 (PR 617, sem escrita
   nova):* o saldo da caixa passa a ser a entrada menos o retirado mais os
   ajustes da recontagem, gravados na própria caixa (`count_adjustments`,
   com sinal e o id da contagem), sem apagar a entrada nem o `taken_lines`
   (achado G07). A regra mora em `lib/dominio/src/saldo-da-caixa.ts`
   (`saldoDaCaixa` com os ajustes, `unidadesAjustadas`,
   `ajusteParaOContado`), com a cópia literal no WMS e os casos comuns; a
   separação (`box-balance.ts`, `pick-progress.ts`), a etiqueta para trocar
   (`box-relabel.ts`) e, no app, a caixa, a etiqueta, o Mapa, a bancada e a
   folha com o Caixas × saldo leem os ajustes pela mesma regra. Na folha, o
   achado a mais soma em "entrou" e o a menos em "saiu", sem coluna nova; a
   caixa recontada fica "aberta" (etiqueta com "saldo em"). As ferramentas do
   acerto (`tools/acerto-btg-2026-10`, `tools/corrigir-codigo-do-produto`)
   leem os ajustes pela mesma regra desde o PR 619, de 17/11/2026 (abaixo e
   na tabela da seção 5.4).

   *O servidor no código desde 17/11/2026 (PR 618, sem tela):* a callable
   `recountWarehouseBox` (`functions/wms/src/domain/box-recount.ts`), de
   owner, admin, interno e wms, reconta uma caixa guardada numa transação só.
   Entrada: o cliente, a caixa, a prateleira, todos os itens da caixa com o
   contado (`lines`, inteiro até 100.000, a regra da cíclica), os itens fora
   da lista (`extra_lines`, 1 ou mais), o motivo (sem ele, "Recontagem por
   caixa"), a referência, a chave e o `round_id` opcional. O esperado é o
   saldo da caixa; a diferença de cada item acerta a caixa (um ajuste com o
   id da contagem) e o saldo da prateleira (a sobra consome antes o saldo
   da prateleira que nenhuma caixa cobre, sem mexer nela, e só o resto sobe a
   prateleira), com o movimento
   `functions_cycle_count`, a projeção do portal, os agregados do catálogo,
   um `cycle_counts` por item (`mode: "box"`, com o esperado e o contado na
   caixa e o saldo da prateleira antes e depois), o recibo e um evento por
   caixa (`inventory.box_recounted`, `attention` só com diferença, a caixa e
   a prateleira só no payload, rascunho de aviso interno). O item fora da
   lista consome primeiro o saldo da prateleira que nenhuma caixa cobre,
   depois as outras caixas guardadas da prateleira que o têm, da mais antiga
   para a mais nova (o saldo da prateleira não muda; a caixa já recontada na
   mesma rodada não cede peça), e só o resto entra na prateleira; a resposta
   diz a origem de cada peça a mais, no fora da lista e na sobra (`origins`:
   `loose`, `box`, `entry`, com a quantidade); o SKU arquivado do cliente volta a ativo e o que não está no
   cadastro é recusado (produto novo nasce no Receber). Contado zero em tudo
   deixa a caixa `emptied`, com `warehouse.box_emptied`; a caixa que cede a
   última peça fica guardada com saldo zero. A ENTRADA da contagem vale o dia
   que o FIFO já dá ao conteúdo da caixa: na da abertura, o da sessão (o
   movimento leva `fifo_opening_session_id`); nas outras, o do `stored_at`
   (`fifo_day`); `entradasDoRazao` faz a conta, e o pedido e as datas do
   portal leem a sessão também por esse campo. As recusas da cíclica continuam (estoque
   congelado, prateleira fora do cadastro, abaixo da reserva, separado
   esperando a entrega, linha já separada) e entram as da prateleira com
   guarda aberta chegando ou saindo ou com caixa a caminho (G01 a G03), da
   caixa que não está guardada nela, da lista que mudou desde a tela e da
   prateleira com menos saldo do que as caixas dizem (a frase manda ao
   acerto pelo "Caixas × saldo"). As sete perguntas do PR e a pergunta nova
   (a sobra) foram decididas pelo Leonardo em 17/11/2026 (seção 7). A régua
   `billing-callables` roda uma recontagem de verdade: não cobra. Ficam: a
   tela (a rodada, a bancada e o celular), a coleção da rodada, a fila de
   revisão do admin, "Cadastrar caixa" (a caixa física sem registro) e o
   status `review` e `blocked` da posição (pergunta 9).

   *As ferramentas do acerto no código desde 17/11/2026 (PR 619):*
   `tools/corrigir-codigo-do-produto` e `tools/acerto-btg-2026-10` leem a
   caixa pela mesma regra, numa cópia gerada de `lib/dominio`
   (`tools/corrigir-codigo-do-produto/saldo-da-caixa.mjs`, travada no vitest
   do app). O `ler-estoque.mjs` e o `--caixa` do acerto mostram o ajuste e o
   que fica. Pelas decisões do Leonardo de 17/11/2026, a correção de código
   leva o ajuste do código errado para o certo junto com as peças, com o de
   antes em `acerto_codigo`, e no mesmo SKU aceita a recontagem por caixa
   sem diferença. O acerto recusa mexer no item que a recontagem ajustou e
   na caixa inteira com ajuste, e a caixa que a recontagem esvaziou fica
   `emptied` no registro. Nenhuma ferramenta apaga um ajuste. Achado na
   revisão: desfazer a separação numa caixa recontada apagava o `balance_at`
   dela no WMS, e a caixa voltava para "Etiquetas para trocar"; corrigido no
   PR 620.

   *A tela no código desde 17/11/2026 (PR 625, nas pranchas aprovadas):* a
   rodada em `/estoque/contagem/rodada`, aberta por "Contagem por caixa" na
   Contagem, e a bancada da prateleira em
   `/estoque/contagem/prateleira?posicao=A-03`, que é também a do celular,
   as duas na v3 (`TELAS_DO_WMS_NA_V3`), sem legenda, com a lista dos
   textos e o `axe`. A bancada lista as caixas guardadas da prateleira com o
   esperado de cada item (o saldo da caixa pela regra do domínio, a mesma
   conta da folha e do servidor: a lista só com o esperado maior que zero) e
   a reserva com o pedido antes de digitar; uma caixa por vez se conta, com a
   diferença antes de gravar, "Caixa vazia", "Item fora da lista" (a busca no
   catálogo do cliente, o arquivado também) e "Confirmar caixa" ("Confirmar
   caixa vazia" com tudo em zero); a confirmada fica numa linha, com "Contar
   de novo" e o que mudou, com a origem de cada peça a mais que a resposta
   devolve ("1 do saldo sem caixa", "2 de CX-000014", "entrada de 2 em
   A-03"), e a próxima por contar abre com o foco no primeiro campo. A guarda
   aberta e a caixa a caminho da prateleira e o pedido separado esperando a
   entrega aparecem antes de contar e travam o "Contar"; a linha já separada
   de um pedido em separação só aparece na recusa do servidor. A gravação é
   a `recountWarehouseBox`, com a lista inteira da caixa, o fora da lista, a
   chave da tentativa (a repetição depois do resultado incerto leva a mesma)
   e o `round_id` da rodada, sem campo vazio. A rodada, enquanto a coleção
   dela não existe, é a da recontagem geral, com o `round_id` fixo
   `recontagem-geral-2026-11-17` ("Recontagem geral · 17/11/2026"; decisão
   do Leonardo em 17/11/2026, seção 7): a recontagem leva vários dias, o
   progresso sai de todas as recontagens gravadas com esse `round_id`, lidas
   ao vivo, e não volta a "por contar" na virada do dia, e a caixa recontada
   nela, em qualquer dia, não cede peça ao fora da lista de outra caixa. A
   tela da rodada mostra as prateleiras com caixa por rua, com o estado na
   recontagem geral (por contar, em contagem, contada; a hora de outro dia
   sai com o dia, "contada 17/11 08:41"), os números da recontagem inteira,
   "Continuar" na prateleira em contagem (ou na primeira por contar livre) e
   o "Caixas × saldo" ao lado. Conferido no emulador: a A-03 com três
   caixas, uma contada com −3 e outra com 2 peças fora da lista vindas do
   saldo sem caixa, recontada pela tela, e o "Caixas × saldo" passou de −2 a
   zero nela. Desde o PR 627 (18/11/2026), a caixa confirmada com diferença
   ganha "Imprimir etiqueta" na bancada (e, com duas ou mais, "Etiquetas para
   trocar" no topo), até a impressão ser registrada; e "com diferença" passa
   a ser pelos itens, e não pelo total (M −2 e GG +2 também mudam a caixa).
   Ficam: a coleção da rodada (o motivo, o alcance, quem grava, o
   cartão "Rodada" e "Anteriores"), a fila de revisão do admin, "Cadastrar
   caixa" (a caixa física sem registro), a linha separada antes de contar e
   o estado "em contagem" da prateleira (decididos para o PR da coleção, na
   seção 7).

   *A entrada da Contagem no código desde 18/11/2026 (PR 630; o cartão
   "Rodada" e "Anteriores", em parte):* `/wms/contagem` passou a ser a
   entrada das contagens, na v3: "Em andamento" com o cartão da recontagem
   geral (o mesmo cabeçalho da rodada, agora o componente `CartaoDaRodada`),
   "Continuar" e "Ver prateleiras", e "Anteriores" com a linha do inventário
   de abertura, lida da sessão. A rodada continua em
   `/estoque/contagem/rodada`, com "Contagem" para voltar à entrada. A tela
   de hoje, com as abas da abertura e da cíclica, passou para
   `/wms/contagem/abertura` (a entrada manda para lá com a abertura pendente
   ou em curso; ela volta à entrada quando a sessão conclui): para a BTG, a
   cíclica saiu da Contagem, como decidido em 17/11/2026. Fotos aprovadas em
   `docs/mockups/contagem-entrada/`; desenho em
   `docs/superpowers/specs/2026-11-18-abertura-concluida-na-contagem-design.md`.
   "Iniciar contagem", o fim da contagem e as anteriores além da abertura (a
   segunda foto) entraram com o registro da rodada, abaixo.

   *O registro da rodada no código desde 19/11/2026 (PR 631; desenho em
   `docs/superpowers/specs/2026-11-18-registro-da-rodada-design.md`, as
   decisões na seção 7):* a rodada é um documento de `count_rounds`
   (`functions/wms/src/domain/count-rounds.ts`): o cliente, o título que o
   servidor dá ("Contagem geral · 19/11/2026", "Contagem da rua A · …",
   "Contagem de Polo Masculino Piquet Preto · P · …"), o alcance (`general`,
   `aisle` com a rua ou `item` com o SKU e o nome), `open` ou `closed`, quem
   e quando iniciou e concluiu e os sete números do fechamento (prateleiras
   e caixas do alcance, as contadas, as com diferença, a diferença líquida e
   as recontagens). `startCountRound` inicia (uma aberta por cliente; a rua
   tem de existir em Posições, o item tem de ser do cliente e o alcance
   precisa de caixa guardada do cliente, senão `COUNT_ROUND_EMPTY_SCOPE`) e
   `completeCountRound` conclui, as duas de quem opera o armazém, com recibo
   em `operational_operations` e os eventos `inventory.round_started` e
   `inventory.round_closed` (sem aviso na caixa do agente). Os números do
   fechamento saem no servidor, das recontagens da rodada (`cycle_counts`
   com o `round_id`) e das caixas do cliente, pela mesma conta da tela: a
   última recontagem de cada caixa vale, a prateleira está contada com
   todas as caixas confirmadas, a caixa tem diferença pelos itens; concluir
   com prateleira por contar conclui mesmo assim (decisão 1 de 18/11/2026).
   `recountWarehouseBox` só grava na rodada aberta do cliente e na
   prateleira do alcance dela: a concluída (`BOX_RECOUNT_ROUND_CLOSED`), a
   que não existe (`BOX_RECOUNT_ROUND_NOT_FOUND`), a de outro cliente e a
   prateleira fora do alcance (`BOX_RECOUNT_OUT_OF_SCOPE`; a rua é o que vem
   antes do hífen, e por item a prateleira precisa de caixa guardada com o
   item, contada inteira) recusam; sem `round_id`, segue como antes. **A
   recontagem geral de 17/11 vira documento ao concluir:** enquanto o
   documento não existe, as recontagens com o id fixo valem como a rodada
   aberta do cliente legado, a BTG (`LEGACY_CUSTOMER_CODE`; a entrada, a
   rodada e a bancada a tratam assim; o servidor aceita o id fixo só até o
   documento existir, e `startCountRound` recusa iniciar outra enquanto ela
   está assim); "Concluir contagem" nela cria o documento já concluído, com
   o começo da primeira recontagem. Outro cliente com recontagem no id fixo
   não a vê como rodada nem fica preso nela: inicia a dele, e aquelas
   recontagens ficam como histórico (o razão e as caixas não mudam). No app, a
   entrada lê as rodadas do cliente ao vivo (`lib/warehouse-ops/use-rodadas.ts`,
   `rodadas-da-contagem.ts`): "Em andamento" com o cartão da rodada aberta
   (o começo do registro), "Continuar", "Ver prateleiras" e "Concluir
   contagem" (o diálogo com os números e o aviso de quantas prateleiras por
   contar ficam fora; o cartão aparece até sem prateleira no alcance, para a
   rodada nunca ficar sem saída, e os dois diálogos ficam até a resposta,
   mesmo quando a leitura ao vivo traz a rodada antes dela); sem rodada
   aberta, "Iniciar contagem" no cabeçalho
   (o diálogo do alcance: geral, por rua com as ruas com caixa, por item
   com a busca no catálogo); "Anteriores" lista as concluídas, a mais
   recente primeiro ("17/11 a 21/11 · Guilherme Dantas", "5 prateleiras · 6
   caixas · 1 com diferença · −3 un.", "Ver"), e a abertura por último. A
   Contagem por caixa usa a rodada aberta e, com `?rodada=<id>`, abre a
   rodada concluída só leitura (o período e os números gravados no
   fechamento no cartão, os mesmos da linha de "Anteriores", sem Continuar e
   sem a ação das prateleiras); a bancada grava com o id da rodada aberta; sem
   rodada aberta, as duas dizem "Nenhuma contagem em andamento." com
   "Iniciar contagem" (decisão 2 de 18/11/2026). Por rua e por item, a
   rodada conta só as prateleiras do alcance. `count_rounds` é lida pela
   operação (`firestore.rules`, `canReadOperations`) e apagada na zeragem
   com o estoque, como `cycle_counts` (`tools/test_full_reset_btg.py`);
   nenhuma consulta nova pede índice composto (todas por igualdade,
   conferidas com `tools/indices_das_consultas.py`). Travas:
   `count-rounds.test.ts` e `count-rounds.integration.test.ts` (iniciar,
   concluir e a recontagem geral sem documento), o describe "a rodada" em
   `box-recount.integration.test.ts`, as linhas em `callables-papeis`, o
   `firestore.rules.test.ts` e, no app, `rodadas-da-contagem.test.ts`,
   `iniciar-contagem.test.tsx`, `concluir-contagem.test.tsx` e os testes das
   três telas (a entrada, a rodada e a bancada). Ficam: a fila de revisão do
   admin, com o limite da diferença (nada aqui depende dele); o estado "em
   contagem" da prateleira respeitado pela separação e pela guarda;
   "Cadastrar caixa"; a linha separada antes de contar; a bancada de uma
   rodada concluída (o "Ver" das anteriores para na rodada). Achados menores
   da revisão final, deixados para depois: `?rodada=` de uma rodada que não
   existe diz "Nenhuma contagem em andamento." em vez de "não encontrada"; a
   bancada de uma prateleira fora do alcance só recusa no "Confirmar caixa"
   (por URL ou "Contar este item", com rodada por rua ou por item); os
   diálogos não mostram o "Não iniciada"/"Não concluída" do `BotaoDeAcao` nem
   o "Tentar de novo" depois do resultado incerto (a chave da tentativa já
   repete certo); a tela conta a prateleira só com caixa a caminho e o
   servidor não.

   *A caixa contada vazia sem linha, no PR 637 (19/11/2026):* na recontagem
   geral de 17/11, na produção, a A-01 e a A-02 ficaram "em contagem · 6 de
   9" e "7 de 8 caixas" com as caixas contadas, e a rodada foi concluída
   assim (25 de 28 prateleiras, 137 de 142 caixas). A caixa guardada sem
   nada na lista (`saldoDaCaixa` tira as linhas zeradas) se reconta com
   `lines: []`: `recountWarehouseBox` a esvazia e grava o registro só na
   caixa (`last_recount_id`, `last_recounted_at`, `last_recounted_by`,
   `last_recount_round_id`, `emptied_recount_id`), sem linha em
   `cycle_counts`, porque não há item. A tela e o fechamento só liam
   recontagem pelas linhas: a caixa entrava no total da prateleira e nunca
   nas confirmadas, e caixa vazia não se reconta, então a prateleira não
   fechava. Na produção (leitura só de leitura, com o OK do Leonardo, em
   19/11/2026) eram três caixas da abertura sem linha nenhuma, contadas
   vazias em 18/11: a CX-000006 (A-01) e a CX-000009 (A-02), que perderam as
   linhas em 20 e 22/10 no "Corrigir caixa" e no "Remover para corrigir" da
   abertura, e a CX-000005 (A-01), "esvaziada no registro" pelo acerto em
   30/10. Essas portas zeram a caixa sem tirá-la da prateleira, e as três
   ficaram guardadas. O "Item fora da lista" leva ao mesmo estado (a caixa
   que cede a última peça fica guardada com saldo zero até alguém contá-la
   vazia, decisão de 17/11/2026), e é o caminho do ensaio no emulador. Agora
   a caixa que a rodada esvaziou e cuja última recontagem não tem linha vale
   a recontagem vazia, tirada do registro dela: esperado zero, contado zero,
   sem diferença, com o quando e o quem dela. A mesma regra no fechamento
   (`linhasDasCaixasContadasVazias`, em `count-rounds.ts`) e na tela
   (`recontagensDasCaixasContadasVazias`, em `recontagem-por-caixa.ts`, na
   bancada e na rodada). A caixa que o desfazer da separação devolve à
   prateleira depois da recontagem vazia volta a ser por contar. O servidor
   não grava nada novo: nenhuma linha sem SKU em `cycle_counts`, que a tela e
   o "Caixas × saldo" descartam, e as caixas já contadas vazias passam a
   contar sem migração. Com a regra nova, o fechamento de 19/11 teria dado 26
   de 28 prateleiras e 140 de 142 caixas: ficaram sem recontagem a CX-000004
   (A-01, 1 un.) e a CX-000224 (B-02, 2 un., a terceira prateleira), nunca
   recontadas na rodada. A caixa contada vazia não entra nas "contagens do
   dia" do "Caixas × saldo", que listam por item. Travas: `count-rounds.test.ts`
   (a caixa sem linha e os guardas: a com linha conta uma vez, a esvaziada
   pela separação vale a linha dela, a devolvida à prateleira fica por
   contar, a de outra rodada fica fora), `count-rounds.integration.test.ts`
   (o fora da lista deixa a CX-000010 guardada sem nada, contada vazia ela
   sai sem linha, e o fechamento conta as três caixas) e, no app,
   `recontagem-por-caixa.test.ts` (a bancada e a rodada). O teste de unidade
   do fechamento representava a caixa contada vazia com uma linha que na
   prática não existe, e o defeito passou por isso. As decisões do Leonardo
   sobre o que fica estão na seção 7 (19/11/2026). Achado da leitura,
   deixado para depois: o "Ver" da rodada concluída monta as prateleiras
   pela posição de hoje das caixas, e as doze recontadas que o Mover levou
   de prateleira depois do fechamento (19/11, das 19:36 às 19:55 UTC)
   aparecem na A-09, na B-04, na B-05 e na B-09 sem recontagem.

   *O "Ver" da rodada concluída depois do Mover, no PR 639 (23/11/2026):*
   o "Ver" das anteriores montava as prateleiras pela posição de hoje das
   caixas (`rodadaDaContagem`), e a caixa só conta como confirmada quando a
   recontagem é da mesma prateleira: a caixa recontada que o Mover levou
   depois do fechamento aparecia sem recontagem onde está hoje e sumia da
   prateleira em que foi contada. Agora a rodada concluída põe cada caixa
   como estava no fechamento (`caixasNoFechamento`, em
   `recontagem-por-caixa.ts`): a recontada, na prateleira da última
   recontagem dela na rodada; a que a rodada não recontou, onde estava no
   fechamento, lida da própria caixa (a de hoje ou, movida depois dele, a de
   onde o último mover a tirou, `moved_from_location_id`). Entram a caixa
   guardada no fechamento (guardada antes dele, pelo `stored_at`, e, se vazia
   hoje, esvaziada depois dele, pelo `emptied_at`) e a que a rodada esvaziou;
   a guardada depois do fechamento e a esvaziada antes dele ficam fora, como
   no fechamento do servidor (`contaNaRodada`), mesmo a recontada na rodada e
   esvaziada antes do fechamento por uma recontagem fora dela, que apaga a
   rodada da caixa. O resumo de cada prateleira leva
   o que a rodada contou em cada caixa recontada (a separação depois do
   fechamento não muda) e, na não recontada, o que a folha de hoje dá a ela
   (a que não está mais guardada, nada). A concluída não mostra o que impede
   recontar hoje (a guarda aberta, o pedido separado). A rodada aberta
   continua com as caixas de hoje, porque a bancada grava nela, e a regra da
   caixa contada vazia sem linha continua a mesma. O cartão continua com os
   números gravados no fechamento (na recontagem geral de 17/11, 25 de 28
   prateleiras e 137 de 142 caixas, decisão 2 da seção 7), e as linhas seguem
   a regra do PR 637, que a leitura de 19/11 deu como 26 prateleiras contadas
   e 140 caixas confirmadas. Limites, porque a caixa guarda só o estado de
   hoje e o último mover: a não recontada movida duas vezes depois do
   fechamento aparece na origem do último mover (o caso fica mais provável
   quanto mais velha a rodada); por item, o alcance usa os itens de hoje da
   caixa (`sku_codes`), e a caixa que ganhou o item depois do fechamento, num
   fora da lista de outra rodada, põe a prateleira dela na concluída, por
   contar; e o desfazer da separação depois do fechamento faz a caixa
   esvaziada antes dele contar como guardada. O exato pede o fechamento
   gravar onde estava cada caixa, com a situação e os itens (feito no PR
   640, abaixo); as rodadas já concluídas ficam com esta regra. O "Caixas ×
   saldo" e o "Imprimir folha" da concluída continuam com o estado de hoje,
   como antes. Travas:
   `recontagem-por-caixa.test.ts` (o describe "a rodada concluída"),
   `estoque-contagem-rodada-view.test.tsx` (a lista dos textos e o `axe` da
   concluída) e `estoque-contagem-rodada.test.tsx` (o "Ver" com a caixa
   movida). Falta conferir o "Ver" da recontagem geral na produção, depois da
   publicação.

   *O fechamento grava onde estava cada caixa, no PR 640 (23/11/2026):*
   `completeCountRound` grava no documento da rodada, junto com os números, a
   lista `boxes_at_close`: cada caixa que conta na rodada (`contaNaRodada`),
   com o código, a prateleira, a situação (`stored`, ou `emptied` pela
   rodada) e os itens (`sku_codes`). São as mesmas caixas dos números, nas
   prateleiras do alcance, com o mesmo agrupamento por prateleira
   (`prateleirasDaRodada` e `caixasDoFechamento`, em `count-rounds.ts`). A
   resposta, o recibo e o evento continuam só com os números. A entrada de
   cada caixa é pequena: 150 caixas com 3 itens dão 13 KiB, e 600 com 10
   itens, 97 KiB, longe do 1 MiB do documento. No app, `rodadaRegistrada` lê
   a lista (`caixasDoFechamento`, os nomes do servidor), e `rodadaDaContagem`
   monta a concluída com ela (`caixasDaListaDoFechamento`, em
   `recontagem-por-caixa.ts`): as prateleiras e as caixas são as da lista,
   cada caixa na situação e com os itens de lá, e o resto (o conteúdo e a
   última recontagem) vem da caixa de hoje. A confirmada é a da última recontagem na prateleira, e o resumo é o
   do PR 639. O alcance não se confere de novo pela caixa de hoje, porque a
   lista já é o alcance no fechamento. Os três limites acima deixam de valer
   nas rodadas concluídas depois da publicação, e a caixa contada vazia na
   rodada que o desfazer da separação devolveu depois do fechamento continua
   confirmada. Sem a lista, como na recontagem geral de 17/11, fica a regra
   do PR 639; a lista vazia é o registro de nenhuma caixa no alcance, e a
   lista com caixas e nenhuma que a tela entenda (um formato novo) também
   fica com a regra do PR 639, para o "Ver" não ficar vazio. A rodada
   aberta não muda, e nenhuma tela ou texto é novo. Fica um caso raro: a caixa
   contada vazia na rodada (sem linha), devolvida pelo desfazer e recontada
   em outra rodada, perde o registro da recontagem vazia, e o "Ver" a mostra
   na prateleira em que estava, sem confirmação. A entrada da Contagem, a
   rodada e a bancada de cada prateleira leem ao vivo todas as rodadas do
   cliente (`use-rodadas.ts`; a bancada só precisa da aberta), e cada
   concluída passa a trazer a lista: uns 13 KiB por rodada geral da BTG. Se
   as rodadas se acumularem, a lista pode ir para um documento à parte, lido
   só pelo "Ver", ou a bancada pode ler só a aberta. Travas:
   `count-rounds.test.ts` (a lista, o alcance e o tamanho),
   `count-rounds.integration.test.ts` (o documento no emulador, a rodada por
   rua, a caixa contada vazia e a recontagem geral), `rodadas-da-contagem.test.ts`
   (a leitura e o formato desconhecido), `recontagem-por-caixa.test.ts` (a
   concluída com a lista) e
   `estoque-contagem-rodada.test.tsx` (o "Ver" com a caixa movida duas
   vezes).
5. **Transferir entre prateleiras e caixas, pela coordenação (F03).** SAIDA
   e ENTRADA na mesma transação, com a caixa de origem e a de destino,
   recusando o que está separado; o lançamento manual sem os literais
   `ESTOQUE_BTG`, `FORNECEDOR` e `CLIENTE` e com a posição escolhida na lista.
   *Pronto quando* o XGG que era XG se corrige pela tela, sem script.
   **A caixa inteira entre prateleiras ("Mover caixa"), servidor no código
   desde 19/11/2026** (desenho e decisões em
   `docs/superpowers/specs/2026-11-19-mover-caixa-design.md`, mockup aprovado
   em `docs/mockups/mover-caixa/`). Decisões do Leonardo de 19/11/2026: movem
   a coordenação e quem opera (owner, admin, interno e wms); o sistema sugere
   a prateleira com o mesmo produto e depois a mais vazia, e a pessoa pode
   trocar à mão; uma caixa por vez, sem lista impressa; o "Mover" fica em
   cada caixa da ficha da prateleira no Mapa e no topo do Mapa, abrindo uma
   página v3; a caixa não vai para uma prateleira com algum item dela
   reservado. No WMS, `previewWarehouseBoxMove` (só lê) e `moveWarehouseBox`
   (`functions/wms/src/domain/box-move.ts`): numa transação, a caixa (a
   prateleira, o encaixe estrito do motor no destino; o `stored_at` não
   muda), as linhas da abertura dela (a primeira prateleira em
   `opening_location_id`), o saldo de cada item nas duas prateleiras, a SAÍDA
   e a ENTRADA no razão (`functions_box_move`, fora da cobrança e do relógio
   dos parados; a ENTRADA com o dia FIFO da caixa e `fifo_from_location_id`,
   que `entradasDoRazao` usa para tirar o dia da origem), o evento
   `warehouse.box_moved` e o recibo. Recusa a caixa que não está guardada ou
   saiu de onde a tela viu, o destino fora de Posições, de passagem, igual,
   bloqueado, de outra zona ou sem espaço, a caixa com outra em cima, o item
   reservado no destino e, na origem, o de pedido que já começou a separar
   (antes disso a reserva acompanha a caixa), a prateleira da contagem aberta (a
   origem como está, o destino como ficaria: com a recontagem geral de 17/11
   aberta, nenhuma caixa da BTG se move), a abertura em andamento, a
   prateleira com menos que a caixa e o saldo duplicado. A caixa movida entra
   em "Etiquetas para trocar" até a impressão. A ordem da guarda
   (`suggestPosition`) não mudou. **A tela entrou no PR seguinte**
   (`claude/mover-caixa-tela`):
   - a página `/estoque/mapa/mover`, na v3: o campo "Caixa", o cartão,
     "Mover para" (com a sugestão ou a escolha à mão e a linha do encaixe,
     que a tela manda e o servidor confere) e a caixa movida, com "Imprimir
     etiqueta" e "Etiquetas para trocar · N";
   - no Mapa, "Mover caixa" no cabeçalho e, no cartão de cada caixa
     guardada, "Etiqueta" e "Mover" no rodapé, só para quem opera;
   - os movimentos do mover dizem "Mudança de prateleira" no histórico do
     item e no Histórico; no relatório de movimentações, contam como
     transferência.

   **Conferido no emulador em 19/11/2026** (fotos
   `docs/mockups/mover-caixa/07-mapa-depois.png` e
   `08-movida-emulador.png`). A CX-000121 foi de A-01 para B-09 pela
   sugestão; a B-10, com o polo M reservado para o PED-0001, ficou em "Com
   reserva". A CX-000140 foi de A-02 para C-02 pela escolha à mão. Depois:
   - o Mapa mostra as caixas em B-09 e C-02;
   - o Caixas × saldo dá as cinco prateleiras iguais;
   - a lista de separação do PED-0002 (o polo G em B-09) acha a CX-000121
     em B-09;
   - as datas do item ficam em A-02 e B-09 desde 20/10 e em C-02 desde
     06/11, e nada fica em A-01;
   - os dias parados não mudaram;
   - a etiqueta impressa diz B-09 e tira a caixa de "Etiquetas para trocar".

   O lançamento manual e o XGG continuam como estavam.
6. **Ensaio no emulador (F19).** O cenário com `taken_lines`, caixas
   `emptied` e as reservas do PED-0001; o `--conferir-caixas`; um roteiro que
   suba o app com o WMS e deixe gravar uma contagem antes da produção. Entra
   junto com o PR 1 ou antes dele.
7. **A fila da revisão (F06, F14).** "N ajustes de contagem para revisar" no
   "Precisa de você" da Armazenagem (a régua única, `lib/resumo-do-modulo.ts`,
   lida de `cycle_counts` com diferença do dia) ou no "Para decidir" do
   agente; depende da pergunta 7 e de mockup.

## 7. Perguntas para o Leonardo

1. **Hoje.** Contar no papel e gravar pelo plano do acerto (caixa e razão
   juntos, com dry-run, da sua máquina), ou gravar pela tela (o razão na
   hora, as caixas acertadas depois por script)? A porta por caixa (PR 4)
   ainda não existe.
2. **Quem conta e quem grava.** Só interno e admin, ou também wms? O ajuste
   grande fica pendente até a coordenação confirmar? (A segunda contagem é da
   operação, fora do sistema, e o limite dela é regra de campo: decidido em
   17/11/2026.)
3. **Os pedidos e as guardas abertos.** Entregar ou cancelar os pedidos
   antes de começar, ou deixar as prateleiras com reserva e separação para o
   fim, com a separação parada naquela rua? E o Receber: parado durante a
   recontagem, ou as áreas de passagem contadas por último, com as guardas
   concluídas antes (G05)?
4. **A Cristiane.** Avisar antes que o portal vai oscilar e mandar um aviso
   único no fim (itens e quantidades líquidas, sem prateleira, caixa nem
   valor), ou nada até fechar?
5. **A data do ajuste para mais no FIFO.** O dia da contagem (hoje), o dia da
   abertura, a entrada mais antiga da prateleira ou sem data?
6. **O "Custo unitário".** Sai da cíclica, e o preço muda só no Catálogo, por
   quem vê valor?
7. **A revisão dos ajustes.** "Precisa de você" da Armazenagem ou "Para
   decidir" do agente?
8. **A v3.** A Contagem entra na v3 junto com a contagem por caixa (PR 4) ou
   antes, com o PR 3?
9. **A prateleira em contagem.** Um estado próprio da rodada, ou o "em
   verificação" de Posições com a observação, até a porta por caixa existir
   (G16 a G19)?

*Decidido em 17/11/2026, ao avaliar as pranchas: a segunda contagem não
entra no sistema; a operação conta duas vezes, no papel, e grava só o número
conferido.*

*Respostas do Leonardo em 17/11/2026 às perguntas do canvas:* a contagem é
por caixa, com a caixa e o saldo gravados na mesma transação ("faça o que for
melhor"); a rodada pode ser geral, por rua ou por item; a diferença é
aprovada por qualquer admin (pergunta 2, em parte); a data FIFO da peça
achada a mais é a data da caixa, não o dia da contagem (pergunta 5, com a
concordância deste levantamento: a peça sempre esteve na caixa, e datar de
hoje a mandaria para o fim da fila e ao portal como "desde 17/11"); a folha e
o relatório entram antes da bancada (seção 6, item 1). E, conforme a
recomendação deste levantamento ("pode fazer conforme a sua recomendação",
17/11/2026): o ajuste acima do limite grava na hora e vai para a revisão do
admin, na lista das diferenças da rodada, sem ficar pendente nem travar o
chão; e a peça "fora da lista" entra sempre: com saldo do SKU em outra caixa
da mesma prateleira, a tela move entre caixas e o saldo da prateleira não
muda; sem saldo em caixa nenhuma da prateleira, a tela cria o saldo ali, com
a origem dita ("entrada em A-03"), e a prateleira onde a peça estava
registrada se acerta quando for contada.

*Refinado pelo Leonardo em 17/11/2026, nas respostas às perguntas do PR 618:*
a peça fora da lista consome, nesta ordem, (a) o saldo do SKU na prateleira
que nenhuma caixa guardada cobre (o saldo da prateleira menos a soma das
caixas guardadas dela para o SKU, quando positivo), sem mexer no saldo da
prateleira; (b) as outras caixas guardadas da prateleira, da mais antiga para
a mais nova, menos a já recontada na mesma rodada; (c) só o resto entra como
entrada nova na prateleira, com a origem. O saldo solto é a diferença que o
"Caixas × saldo" mostra, quase sempre registro sem peça própria: consumi-lo
primeiro fecha a diferença, e tirar antes de outra caixa a manteria e
deixaria aquela caixa com sobra falsa. A sobra num item que a caixa já lista
(a contagem achou mais do que o esperado) também consome primeiro esse saldo
solto, sem mexer no saldo da prateleira, e só o que passar dele sobe a
prateleira; ela não tira de outras caixas, porque cada caixa que lista o item
é contada por conta própria e a falta numa e a sobra noutra se compensam na
prateleira (o saldo solto quase sempre é peça que alguém já pôs numa caixa, e
subir a prateleira a contaria duas vezes; decidido em 17/11/2026, na
pergunta nova do PR 618). A resposta da recontagem diz a origem de cada peça
a mais, com a quantidade. A data FIFO da peça achada a mais é a que o
FIFO já dá ao conteúdo da caixa: o dia da sessão na caixa da abertura, o da
guarda na do recebimento (a peça a mais não abre data nova no portal). A
caixa que cede a última peça fica guardada com saldo zero até alguém contá-la
vazia; as travas da separação continuam na recontagem por caixa; e a falta
que deixaria a prateleira negativa é recusada, com a prateleira mandada ao
acerto pelo "Caixas × saldo".

*Decidido pelo Leonardo em 17/11/2026, nas respostas às perguntas do PR 625
(a tela da contagem por caixa):* (1) a recontagem grava pela tela daqui em
diante, e o plano do acerto fica só para o que a tela não aceita (a caixa sem
registro e a peça em outra prateleira; a peça achada noutra prateleira também
entra pela bancada, como fora da lista, e a prateleira de onde ela faltou se
acerta quando for contada, como decidido antes; o plano só é preciso quando
aquela prateleira não vai ser recontada; o tamanho trocado, que estava nesta
lista, passou para a bancada em 18/11/2026, abaixo); (3) as guardas se
concluem antes de contar a prateleira, e as prateleiras com pedido em
separação ficam para o fim, com a separação parada naquela rua, ou o pedido é
entregue antes, com as travas da tela como estão; (8) a tela do PR 625 fica
como está, e no PR da coleção da rodada a rodada passa a ser a própria
Contagem na v3, com a aba cíclica e a abertura como entradas secundárias, e a
aba cíclica sai para a BTG, porque não mexe nas caixas; (9) a prateleira em
contagem é um estado da rodada, não o "em verificação" de Posições, com a
separação e a guarda respeitando-o, no PR da coleção, e até lá vale a regra
de campo da seção 5.5; e (a pergunta nova) a rodada deixa de ser o dia: até a
coleção da rodada, toda recontagem leva o `round_id` fixo da recontagem geral
(`recontagem-geral-2026-11-17`), porque a recontagem leva vários dias, o
progresso não pode voltar a "por contar" na virada do dia e a caixa já
recontada não pode ceder peça ao fora da lista de outro dia; a tela da rodada
mostra o progresso da recontagem geral inteira.

*Decidido pelo Leonardo em 18/11/2026 (o tamanho trocado), no lugar do plano
do acerto combinado na resposta à pergunta 1:* a caixa com tamanho trocado se
acerta pela bancada. O tamanho registrado recebe o que existe dele de fato
(zero, se todas as peças são do outro tamanho), e o tamanho certo entra por
"Item fora da lista". A prateleira é contada inteira, porque o fora da lista
pode puxar por um momento de outra caixa ainda não contada, e a contagem dela
acerta a diferença. Três casos não fecham na bancada, e a caixa espera: o
tamanho certo fora do cadastro (a bancada recusa com
`BOX_RECOUNT_PRODUCT_NOT_FOUND`), que o plano do acerto cria antes (`criar_sku`
em `tools/acerto-btg-2026-10`, com o cadastro copiado de um irmão da família e
sem saldo, rodado da máquina do Leonardo); a recusa por reserva de pedido no
tamanho errado (`BOX_RECOUNT_BELOW_RESERVED`), que espera a linha do pedido
separar a menos e a coordenação concluir; e a recusa da prateleira que precisa
de acerto (`BOX_RECOUNT_SHELF_SHORT`), que passa antes pelo plano do acerto. A
ferramenta de correção (`tools/corrigir-codigo-do-produto`) segue para a caixa
do Receber lançada com o código errado; a primeira versão desta decisão mandava
os três casos para ela (corrigido em 18/11/2026).

*Decidido pelo Leonardo em 18/11/2026, nas perguntas do registro da rodada (PR
631), pela sessão que o abriu:* (1) concluir com prateleira por contar conclui
mesmo assim, e o diálogo mostra os números e avisa quantas prateleiras por
contar ficam fora (a recontagem geral pode nunca chegar a 100%, com
prateleiras esperando a entrega de um pedido); (2) sem rodada aberta, a
bancada e a Contagem por caixa não contam: dizem "Nenhuma contagem em
andamento." com "Iniciar contagem" para a entrada (o progresso mora na
rodada, e o alcance por item cobre contar um item só). As escolhas propostas
ficaram aprovadas: a coleção `count_rounds`; `startCountRound` e
`completeCountRound` de quem opera o armazém, com recibo e os eventos
`inventory.round_*`; uma rodada aberta por cliente; o título pelo servidor; o
alcance por rua e por item com a prateleira contada inteira; "Ver" nas
anteriores abrindo a Contagem por caixa com `?rodada=<id>`, só leitura; a
recontagem geral de 17/11 virando documento ao concluir, sem migração à mão;
a zeragem apagando a coleção com o estoque, como `cycle_counts`; e o limite da
diferença fora deste PR, para a fila de revisão.

*Decidido pelo Leonardo em 19/11/2026, nas perguntas do PR 637 (a caixa
contada vazia sem linha):* (1) a conferência só de leitura das prateleiras
pendentes da recontagem geral de 17/11 na produção foi autorizada e feita
(seção 6, item 4); (2) os números gravados no fechamento dela (25 de 28
prateleiras, 137 de 142 caixas) ficam como estão, sem ferramenta de
correção; e (3) a caixa que cede a última peça ao "Item fora da lista" de
outra continua guardada até alguém contá-la vazia, como decidido em
17/11/2026: com o PR 637, contá-la vazia fecha a prateleira.

## 8. Como este levantamento foi feito

Só leitura, em 17/11/2026, sobre o código desta branch (a `main` em
`72899bcc` mais os registros do acerto, `77f921f3`). Nada foi executado,
nenhum teste rodou, a produção não foi lida e `tmp/` e `.secrets/` ficaram
fechados. A tela foi lida a partir da captura do Leonardo e do código; o
estado da sessão de abertura da BTG (`completed`) é inferido do registro do
acerto de 30/10 e da operação desde então.

1. **Leitura direta** da tela (`inventory.tsx`, `wms-inventory.tsx`,
   `receiving.tsx`, `product-match.ts`, `estoque.tsx`, `movements.tsx`), da
   callable e da transação (`index.ts`, `cycle-count-input.ts`,
   `operations.ts`), das regras de caixa, FIFO, parados e cobrança, dos
   runbooks (`separacao-com-caixas.md`, `recebimento-com-caixas.md`,
   `fifo-por-data.md`, `mapa-do-armazem-enderecamento-dirigido.md`,
   `wms-abertura-correcoes.md`, `plano-de-implantacao.md`) e do
   `tools/acerto-btg-2026-10/README.md`.
2. **Sete frentes em paralelo** (a tela em sequência; a callable e a
   transação; caixas × razão; o fluxo da recontagem; eventos, memória, FIFO
   e dinheiro; testes e ensaio; permissões e dados), mais uma leitura
   dedicada à pergunta da abertura, cada uma devolvendo achados com arquivo,
   linha e trecho. Na primeira passada, quatro frentes caíram no limite de
   gasto da conta e foram refeitas depois da liberação; as outras voltaram do
   cache. Sete achados da leitura direta entraram na mesma esteira.
3. **Consolidação** dos achados das frentes em 33 únicos (F01 a F33), sem
   descartar nenhum.
4. **Verificação adversarial**: cada um dos 33 passou por um refutador (que
   leu o código citado e o entorno para provar o contrário) e por um juiz
   (testes e docs, relevância para a recontagem e severidade). Resultado: 33
   confirmados, nenhum refutado, nenhum em dúvida; as precisões dos
   revisores (o custo que fica no campo depois do sucesso, o preço do
   catálogo que não chega a quem não vê valor, o evento `info` da contagem
   que só confirma, as naturezas das divergências do acerto, o painel antigo
   fechado nos dois ambientes, o `axe` que já roda em dois estados) estão
   incorporadas ao texto.
5. **Crítico de completude**, que apontou as seis lacunas da seção 4.9;
   quatro receberam uma rodada própria de leitura, com 20 achados (G01 a
   G20) verificados do mesmo jeito: todos confirmados. No total, 120
   leituras independentes, 53 achados confirmados e nenhum refutado.

As frentes conferiram também as seções 2, 3 e 5 deste documento contra o
código. Linhas citadas valem para os commits acima; a numeração muda com o
próximo PR.
