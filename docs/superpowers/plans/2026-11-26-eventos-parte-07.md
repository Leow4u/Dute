# Eventos · parte 7: a confirmação, os ganchos do pedido e a agenda da Armazenagem

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a edição enviada é confirmada pela coordenação com o "separar até"
(a aprovação da solicitação na mesma transação), anda com o pedido sem
ninguém digitar (packing concluído → `separado`, com os volumes e o `foi`;
entrega → `no_evento`; recusa e cancelamento do pedido → `cancelado`), e
aparece na agenda `/eventos` da Armazenagem e no "Precisa de você" do Início.
O preço fica para a parte 10; a ficha, para a parte 8.

**Architecture:** `domain/eventos/confirmacao.ts` tem duas faces. A transação
própria `confirmEventEditionTransaction` serve a edição sem pedido (recibo
`op_evento_confirm_…`). Os ganchos servem a edição com pedido, dentro das
transações de `operations.ts`: `lerEdicaoDoPedido` antes da primeira escrita
e `confirmarEdicaoNaAprovacao`, `cancelarEdicaoPeloPedido`,
`separarEdicaoNoPacking` e `entregarEdicaoNaExpedicao` depois, só quando a
solicitação, o pedido ou a tarefa apontam `event_edition_id` (parte 6). Com
pedido, confirmar é `decideCustomerRequestTransaction` com `approve` e a
opção `eventEdition`; cancelar pela coordenação é a recusa (`reject`) ou
`cancelWarehouseOrderTransaction`: um ato, um recibo (o do pedido), os
eventos dos dois. No app, a agenda lê `client_event_editions` ao vivo por
`useLeitura` (como Pedidos lê `orders`), um grupo por status, com as regras
puras de `lib/eventos/` da parte 4, e o diálogo "Confirmar" chama o wrapper
`confirmarEdicao`.

**Tech Stack:** TypeScript, zod (`genkit`), firebase-admin, `node --test`
com o emulador; React, wouter, react-query, vitest, axe-core no app.

**Spec:** `docs/superpowers/specs/2026-11-26-eventos-design.md`, seções "A
confirmação, o 'separar até' e o preço" (sem o preço), "Os status e quem move
cada um" (`confirmado`, `separado`, `no_evento`, `cancelado` pela
coordenação), "As telas › Armazenagem" (a agenda e o "Precisa de você"), "A
edição, campo a campo" (`pedido`, `separar_ate`, `itens[].foi`), "As
callables" (`confirmEventEdition`). Índice: `docs/superpowers/plans/2026-11-26-eventos.md`.
Prancha: `docs/mockups/EventosWmsLista.dc.html` (os textos da agenda) e
`EventosFluxo.dc.html`.

## Global Constraints

As do índice. Nesta parte, ainda: o preço não entra (`ConfirmarEdicaoSchema`
é `.strict()` e recusa `fechado_cents`; a parte 10 entra pelos `deps`); o
"separar até" nasce na confirmação e a coordenação o muda depois pelo
`patch` de `saveEventEdition` até `separado` (parte 2: `separar_ate` em
`ConteudoDaEdicaoSchema` e em `camposDoPatchPermitidos`): esta parte só o
consome (T2, caso 16) e não redefine o schema nem mexe em `edicao.ts`; a
ficha `/eventos/edicao` não existe e a agenda não liga para ela: o link
entra na parte 8, que dá a `LinhaDaAgenda` o `href: hrefDaFicha(id)`
(`/eventos/edicao?id=<id>`), troca a ação de cada linha fora de "Para
confirmar" pelo link com o rótulo do grupo e do papel
(`rotuloDaFichaNaAgenda`, a regra da prancha: "Abrir" em Próximos,
inclusive no rascunho do cliente, cuja ficha fica só com os dados e
"Anexar"; "Registrar" em Em andamento só para quem opera,
`WMS_OPERATOR_ROLES`; "Fechar edição" em Para fechar só para a
coordenação, owner, admin e interno; "Abrir" para os outros papéis e no
grupo "Fechados"), põe "Abrir" ao lado de "Confirmar", tira da agenda o
"Ver pedido" e o `orderId` da `LinhaDaAgenda` (o "Ver pedido" fica na
ficha) e muda `lib/eventos/agenda.ts`, `pages/eventos-view.tsx`,
`pages/eventos.tsx` e os testes deles; o "Evento" de Pedidos (a ação para
`/eventos/edicao?id=` na linha da solicitação, em Para aprovar, e na do
pedido, em Para separar e Para entregar, quando têm `event_edition_id`, em
`pages/customer-requests.tsx` e `pages/pedidos.tsx`) também é da parte 8; o
"Novo evento" da prancha fica para depois (decisão 9); o gancho nunca
grava fora da transação que o chama e nunca muda o pedido sem
`event_edition_id`: `customer-request`, `pick-progress`, `order-cancel`,
`order-delivery`, `envio.integration` (com os casos 2, 9 e 10 da parte 6
ajustados à leitura e aos ganchos, T2) e a régua `billing-callables`
continuam verdes.

## Review Focus

1. A aprovação em Pedidos › Para aprovar de uma solicitação com
   `event_edition_id` grava o `separar_ate` padrão (a véspera da entrega no
   local) e confirma a edição; repetida com a mesma chave, não grava de novo
   (T1, caso 6).
2. O packing concluído pela bancada (`completeOrderSeparation`, dois
   volumes) e pelo avanço genérico (volume único) escrevem a mesma edição:
   `volumes[]` sem caixa, posição nem valor, e `foi` por SKU somando os
   `package_items` (T2, casos 9 e 10).
3. A entrega com `entrega_no_local` já registrado à mão não mexe no `feito`:
   grava só `pedido.entregue_em`, `entregue_por` e `comprovante` (T2, caso 12).
4. O cancelamento da edição `separado` pela coordenação devolve o separado à
   EXPEDICAO (é `cancelWarehouseOrderTransaction` que roda) e a edição fica
   `cancelado` na mesma transação; sem motivo, "Informe o motivo" antes de
   qualquer escrita (T2, caso 14).
5. A agenda mostra todos os clientes (a linha diz o cliente) e o "Confirmar"
   só para owner, admin e interno; o `wms` vê a fila sem a ação (T4).

## O que a parte 6 deixou para esta parte (30/11/2026)

A revisão da parte 6 achou defeitos que entraram corrigidos nela e cinco
pontos que esta parte herda. As peças novas estão no índice, em "Funções do
domínio", na parte 6. O que segue vale por cima do texto das tarefas.

1. A parte 6 recusa a aprovação sem `options.eventEdition`. Em
   `decideCustomerRequestTransaction` (`operations.ts`), o `approve` da
   solicitação com `event_edition_id` e sem a opção recusa
   `failed-precondition` "O pedido de um evento se aprova na confirmação da
   edição.". Pedidos, a tela antiga e o PATCH /pedidos/{id} da API caem
   nela, porque nenhum passa a opção. A Task 1 troca essa recusa pelo
   gancho: a aprovação em Pedidos confirma a edição, com o "separar até"
   padrão (caso 6). Ela também completa o tipo, que hoje é
   `DecideCustomerRequestOptions = { eventEdition?: { edition_id: string } }`,
   com `expected_edicao`, `separar_ate` e o `DepsDaConfirmacao`. A recusa da
   opção de outra edição ("O pedido não é desta edição.") continua, com a
   mesma frase. Em `envio.integration.test.ts`, os casos 2 e 10 já passam
   `{ eventEdition: { edition_id } }`, e o caso 13 muda para o gancho: a
   aprovação sem a opção confirma a edição, e a de outra edição, feita antes
   dela, continua recusando. O caso 15 também passa a opção, na aprovação
   que entra no meio do cancelamento: com o gancho, a edição fica
   `confirmado`, e não mais `enviado`.
2. O ramo `enviado` de `cancelEventEditionTransaction` (`edicao-gravacao.ts`)
   confere a solicitação na transação. Ele lê
   `customer_requests/{pedido.request_id}` e recusa "A edição mudou em outra
   aba", sem gravar nada, enquanto ela existe e não está `cancelled` nem
   `rejected`. A rota idempotente e o cancelamento pela coordenação desta
   parte (T2) preservam essa guarda. Preservam também a releitura da
   solicitação no `catch` do decide, em `cancelarEdicaoComSolicitacao`, que
   dá a frase do estado de agora na corrida. Os casos 14 a 17 de
   `envio.integration.test.ts` são a régua dessas corridas (o 15 muda como
   diz o item 1).
3. A sincronização de `mudarEdicao` regrava hoje o `title`, a
   `description`, o `destination` e o `due_at` em `customer_requests` e
   `client_request_status`, pela `camposDaSolicitacao` (`edicao.ts`). Com
   `pedido.order_id` na edição, ela passa a regravar também
   `orders/{order_id}.destination` e
   `client_order_tracking/{order_id}.destination`. Os dois são lidos antes
   da primeira escrita e só se regravam quando diferem, com o `null` que a
   aprovação grava (`request.destination ?? null`). O romaneio e a etiqueta
   do volume leem `orders.destination`. O teste muda o `onde` depois da
   confirmação e confere os quatro documentos.
4. Na homologação, as edições enviadas com itens antes da parte 6 ficaram
   sem pedido (`pedido` null): o envio de então não criava a solicitação. A
   confirmação recusa a edição com itens e sem `pedido.request_id`, com
   `failed-precondition` "Esta edição foi enviada antes do pedido: cancele
   e envie de novo.", em vez de confirmá-la sem pedido pela transação
   própria. A edição só com coleta, sem itens, continua confirmando por ela
   (caso 5). O cancelamento da parte 6 já cancela a edição sem pedido. O
   teste envia a edição com itens sem `deps`, como a callable antes da
   parte 6: a confirmação recusa com a frase, e a edição continua `enviado`.
5. A edição enviada cuja solicitação foi recusada (em Pedidos) ou cancelada
   (em Portal › Pedidos) antes do gancho continua `enviado`, com
   `pedido.request_id`. A confirmação recusa com a frase do estado (a
   solicitação recusada ou cancelada, e o caminho: cancelar a edição), e não
   com o "Status divergente: esperado open, encontrado …" do decide. O
   cancelamento da parte 6 a cancela, e a rota dele fica nesta parte: com a
   solicitação já `cancelled` ou `rejected`, `cancelEventEditionTransaction`.
   Hoje, os casos 9 e 12 de `envio.integration.test.ts` provam essa rota.
   Com os ganchos desta parte, a recusa em Pedidos e o cancelamento em
   Portal › Pedidos já cancelam a edição, e esses casos passam pela rota
   idempotente. O teste do estado antigo semeia a solicitação `rejected` ou
   `cancelled` direto no documento, com a edição `enviado`.

## Conferido contra o código e corrigido antes da execução (30/11/2026)

O rascunho abaixo foi escrito antes das partes 2 a 6. A sessão da parte 7 o
conferiu contra a `main` no `9274b286` (a parte 6, PR 657), em cinco frentes,
com um revisor cético por frente e uma passada de completude. Das 68
divergências, 67 foram confirmadas, e 38 delas quebrariam a execução. A
passada de completude achou mais 17 faltas. O que segue vale por cima do
texto das tarefas, das Global Constraints, do Review Focus, da seção "O que
a parte 6 deixou para esta parte" e do "Pronto quando". Onde a conferência
deu duas saídas, a escolha está em "As decisões". O que difere da prancha
vai ao PR como pergunta.

**Os comandos**

1. Tudo roda no worktree `C:\DEV\Dute\.claude\worktrees\eventos-parte-04-teste`,
   na branch `claude/eventos-parte-07`. Troque todo `cd C:\DEV\Dute` (T1 a T6
   e o "Pronto quando") por esse caminho, com `\functions\wms` ou
   `\artifacts\app` quando for o caso. O `npm --prefix functions/wms …` roda
   na raiz do worktree. O `C:\DEV\Dute` é a `main` no `212c786d`, sem as
   partes 6 e 7, e tem um `.env.local`: nada se edita nem se roda lá. Não
   crie `.env.local` no worktree, porque a liberação desligada no vitest
   depende disso.
2. O emulador pede o Java 21, que está só no `JAVA_HOME`. O `java` do PATH é
   o 1.8. Antes de todo `firebase emulators:exec` e de todo
   `test:integration`, no mesmo comando, rode
   `$env:PATH = "$env:JAVA_HOME\bin;$env:PATH"`. Se aparecer "port taken", é
   o emulador de outra sessão: não mate o processo dela. Use um
   `firebase.json` só de emuladores no scratchpad, com outras portas, e
   `--config`.
3. Mais de um arquivo de integração vai num único
   `node --test --test-concurrency=1 …` dentro do `emulators:exec`. Cada
   arquivo apaga o banco inteiro no `beforeEach` (ou no `before`), e em
   paralelo um apaga os dados do outro. Os comandos são estes:
   - passos 2 e 4 do T1 e passo 2 do T2: `lib/domain/eventos/confirmacao.integration.test.js` e
     `lib/domain/eventos/envio.integration.test.js`;
   - passo 4 do T1, além desses dois: `lib/customer-request.integration.test.js`,
     `lib/domain/pick-progress.integration.test.js`,
     `lib/domain/operations.integration.test.js`,
     `lib/domain/order-cancel.integration.test.js`,
     `lib/domain/short-pick.integration.test.js` e
     `lib/api/module.integration.test.js`, as suítes que passam pela decisão;
   - passos 2 e 4 do T3: `lib/callables-papeis.integration.test.js` e, no 4,
     também `lib/callables-auth.integration.test.js`.

   O que vale é a linha `ℹ pass`/`ℹ fail`. No Windows, o "Timed out" do
   desligamento, depois de "Script exited successfully", não é falha. No
   `test:integration` inteiro, três casos oscilam nesta máquina:
   `inbound-cancel`, "duas últimas guardas" em `operations` e "duas pessoas
   concluem" em `pick-progress`. Confirme a falha rodando o arquivo sozinho.
4. O `npm run build:test` emite o JS mesmo com erro de tipo, porque o
   `tsconfig.test.json` não tem `noEmitOnError`. A saída dele não pode ter
   `error TS`. Antes de cada commit das Functions, rode `npm run typecheck`
   em `functions\wms`. No app, no lugar de todo `corepack pnpm run typecheck`,
   rode `npx tsc --build` na raiz do worktree e
   `npx tsc -p tsconfig.json --noEmit` em `artifacts\app`. O `typecheck` da
   raiz chama `pnpm`, que não está no PATH, e o `corepack pnpm` trava aqui.
   O `npx tsc --build` também gera o `dist` de `lib/dominio`, que o app lê.
   Por isso, rode-o depois de mudar `lib/dominio/src/eventos.ts`.
5. Os commits levam, depois do título, um segundo `-m` com o
   `Co-Authored-By` do lembrete de atribuição da sessão.

**As decisões**

6. O subtítulo da prancha fica: "As edições dos clientes, da mais próxima à
   mais distante, e o que a Armazenagem faz antes de cada uma.". Ele está
   na prancha aprovada, e as partes 4 e 5 puseram os subtítulos das
   pranchas do portal (`pages/client/eventos.tsx:56`).
7. Os grupos da agenda ficam sem a frase de legenda. Cada um é um
   `QueueGroup` com `title`, `count` (o número de linhas) e `empty`, sem
   `hint`, sem `rolarContagem` e sem `carregando`. É como "Para aprovar" em
   Pedidos (`pages/pedidos.tsx:880-882`) e como os grupos do Receber, que
   tiraram a dica por ser legenda (`pages/receber.test.tsx:46`).
   `legendaDoGrupo` sai do plano: de `agenda.ts`, do teste e da view. O
   `QueueGroup` junta `hint` e `count` num texto só, "1 edição enviada pelo
   cliente · 1" (`queue-list.tsx:310-323`), e a prancha só tem a frase. O PR
   pergunta ao Leonardo se ele quer a frase de volta, ao lado do número.
8. A busca da prancha entra. Ao lado do `Segmented` "Situação", fica o
   `<Input type="search" placeholder="Evento, cliente ou local" aria-label="Buscar evento, cliente ou local">`,
   como na prancha (`EventosWmsLista.dc.html:102-110`) e no portal
   (`pages/client/eventos.tsx:228-229`). `filtrarLinhas(linhas, busca)`, em
   `agenda.ts` e pura, fica com as linhas cujo evento, cliente ou local
   contém o texto, sem acento. Ela usa o `semAcento` de
   `lib/eventos/lista.ts` (38), que passa a ser exportado. A busca vale em
   todos os grupos à vista e não muda a contagem do `Segmented`. O grupo que
   ela esvazia mostra "Nenhuma edição encontrada.".
9. O "Separar até" da linha enviada é a proposta. Em `enviado`,
   `prazoDaLinha` devolve "Separar até " + `diaCurto` de
   `separarAteDoCronograma`: a véspera da entrega no local ou, sem ela, a
   do evento. É o mesmo valor que o diálogo propõe. Sem proposta, devolve
   null. A prancha mostra o prazo na linha enviada
   (`EventosWmsLista.dc.html:118`). Na DEMO-Banco Cerrado de `src/test/eventos-demo-cerrado.ts`
   (entrega em 28/01), sai "Separar até Qua 27/01".
10. O resumo do rascunho não diz a edição de origem. A view só tem o id da
    origem (`origem_edicao_id`). Para mostrar "a partir de 2026", a linha
    pediria mais um parâmetro, e a parte 10 já usa o quarto de
    `linhaDaAgenda` para o preço. O rascunho fica "Edição 2027 · 18 itens ·
    ainda sem envio" e, sem o label, "18 itens · ainda sem envio". O PR
    leva a diferença da prancha como pergunta.
11. O Início conta a edição enviada uma vez só, em "evento para confirmar".
    `HomeRequest` ganha `event_edition_id?: string | null`, que a rota
    `/api/customer-requests` já devolve (`pages/customer-requests.tsx:74`), e
    `triage` deixa de fora a solicitação com o campo. Sem isso, a mesma
    edição apareceria duas vezes: "1 solicitação para aprovar" e "1 evento
    para confirmar". O menu contaria 2 no Início. Pedidos › Para aprovar
    continua listando a solicitação, e aprovar lá confirma a edição.
12. A API fica fora dos Eventos, como manda a spec (159-160). O PATCH
    /pedidos/{id} (`functions/wms/src/api/module.ts`, 156-167) recusa o
    `approve` da solicitação com `event_edition_id`, com
    `failed-precondition` "O pedido de um evento se aprova na confirmação da
    edição.". A recusa vem no `guardedDb`, depois do `target` que lê a
    solicitação e antes da decisão. A chave legada age com o papel `wms`, e
    confirmar é só da coordenação (decisão 7 da spec). O `reject` pela API
    segue e, com o gancho do T2, cancela a edição. A guarda entra no T1,
    junto da troca da recusa pelo gancho.
13. A confirmação da edição cuja solicitação já foi decidida (item 5 da
    seção da parte 6) recusa com uma destas frases: "O pedido desta edição
    foi recusado: cancele a edição." (`rejected`) e "O pedido desta edição
    foi cancelado pelo cliente: cancele a edição." (`cancelled`). Na
    callable de decisão da equipe, as ações são `approve`, `reject` e
    `close` (`index.ts:473-479`). Só o cliente cancela, mas a recusa vem
    também da porta do cancelamento e da API. Por isso a frase não diz "em
    Pedidos".
14. `vesperaDe(data: string): string` e
    `separarAteDoCronograma(momentos: readonly MomentoPrevisto[]): string | null`
    (a véspera da entrega no local; sem ela, a do evento; sem as duas, null)
    moram em `lib/dominio/src/eventos.ts`, como o `labelPadrao` (198). A
    cópia literal fica em `functions/wms/src/domain/eventos/dominio.ts`, e
    os casos ficam em `lib/dominio/src/eventos.casos.json`. Os casos são a
    véspera de 2027-01-28 e de 2027-03-01 e o padrão com a entrega no local,
    só com o evento e sem nenhum dos dois. Eles rodam no `dominio.test.ts`
    das Functions (`test:unit`) e em `artifacts/app/src/lib/eventos.test.ts`.
    `confirmacao.ts` mantém `separarAtePadrao(view)` como embrulho, sobre os
    previstos do cronograma, porque a parte 13 consome o nome. `agenda.ts`
    importa as duas de `@workspace/dominio`.
15. O rótulo do `separar_ate` na raiz: `confirmacao.ts` exporta
    `ROTULOS_DA_CONFIRMACAO: Record<string, string> = { separar_ate: "o separar até" }`,
    sem mexer em `edicao.ts`, e a linha da callable passa o mapa (T3). A
    data fora de AAAA-MM-DD recusa "O separar até inválido", e não "O campo
    separar_ate inválido".
16. O motivo do "Cancelar pedido" de um pedido de evento vai à edição, em
    `cancelamento_motivo`, como diz a spec (437, "com o motivo"). O cliente
    o lê, porque a regra abre a edição inteira a ele, e a parte 11 mostra o
    motivo. Já o portal, em Pedidos, mostra só "Cancelado pela Dutelog". O PR
    pergunta ao Leonardo.
17. `setOrderDelivery` com o retorno pela Dutelog, a pergunta que a parte 6
    deixou: o código não muda nesta parte. Como a aprovação agora cria o
    pedido de evento, o PR pergunta de novo se esse pedido recusa o retorno
    pela Dutelog, já que o retorno do evento vem pela edição (parte 9).
18. O Início se refaz quando a solicitação muda.
    `COLLECTION_QUERY_KEYS.customer_requests` (`realtime-sync.tsx:202-207`)
    ganha `["eventos"]`, e a página invalida `["eventos"]` no sucesso do
    `confirmarEdicao`, porque a edição sem pedido não muda solicitação. O
    título da trava de `realtime-sync.test.ts` (136-145) e o índice passam a
    dizer que o Início lê as edições enviadas pelo react-query, a cada 60 s
    e quando a solicitação muda, sem assinar `client_event_editions`.

**T1**

19. Os Files do T1 ganham mais arquivos, todos no `git add` do passo 5:
    - `functions/wms/src/domain/eventos/envio.integration.test.ts`: os
      casos 2, 10, 13 e 15 e a parte do cabeçalho (14-29) sobre a aprovação;
    - `functions/wms/src/domain/eventos/edicao-gravacao.ts`, que exporta
      `idDeDocumento` (109);
    - `lib/dominio/src/eventos.ts`, `lib/dominio/src/eventos.casos.json`,
      `functions/wms/src/domain/eventos/dominio.ts`,
      `functions/wms/src/domain/eventos/dominio.test.ts` e
      `artifacts/app/src/lib/eventos.test.ts` (decisão 14);
    - `functions/wms/src/api/module.ts`,
      `functions/wms/src/api/module.integration.test.ts` e
      `docs/api-cobertura.md` (10 e 39), que registra a exceção (decisão 12).
20. As linhas de hoje em `operations.ts`:
    - `decideCustomerRequestTransaction`: 5674–6811;
    - o hash: 5691–5694;
    - o recibo: 5703–5715 (`releasesRequest` na 5707);
    - a solicitação lida: 5719–5723;
    - o "Status divergente": 5724–5730;
    - as recusas da parte 6: 5755–5773;
    - o `customerCode`: 5775;
    - a primeira escrita: 6161–6162;
    - o `events`: 6164;
    - `if (input.action === "approve" && kind.outbound)`: 6165, com
      `orderId` e `orderNumber` em 6166–6167;
    - o `Object.assign(created, …)` da retirada: 6338–6345;
    - o `created`, que vai também ao payload do evento da decisão (6722) e
      ao `created_entities` (6757);
    - o `transaction.update(requestRef, …)`: 6749–6767;
    - o resultado: 6793–6799;
    - o recibo: 6800–6808.

    Nos Consumes: `OperationalActor` 138, `OperationalEventSummary` 401,
    `createEvent` 582 e `decideCustomerRequestTransaction` 5674.
21. A leitura da edição na decisão: suba
    `const customerCode = text(request.customer_code) || LEGACY_CUSTOMER_CODE;`
    da 5775 para logo depois da 5723. Chame ali
    `const edicaoDoEvento = await lerEdicaoDoPedido(transaction, db, request.event_edition_id, customerCode);`,
    antes do "Status divergente" e da primeira escrita. As recusas da parte 6
    (5755–5773) saem. Logo depois da leitura vêm as recusas, só com
    `input.action === "approve"`, todas `failed-precondition`, nesta ordem:
    1. com `options.eventEdition` e `edicaoDoEvento?.id !== options.eventEdition.edition_id`:
       "O pedido não é desta edição.";
    2. com `edicaoDoEvento` e `view.status !== "enviado"`: "A edição não
       está enviada.";
    3. com `edicaoDoEvento` e a solicitação `rejected` ou `cancelled`: as
       frases da decisão 13.

    As recusas ficam depois do recibo, para a repetição com a mesma chave
    devolvê-lo. E ficam antes do "Status divergente", que diria "esperado
    open, encontrado …". O caminho sem edição não muda.
22. O hash da decisão: com `options.eventEdition`, o `inputHash` (5691–5694)
    leva também
    `event_edition: { edition_id, expected_edicao: expected_edicao ?? null, separar_ate: separar_ate ?? null }`.
    O `aoConfirmar` nunca entra nele, e sem a opção o hash fica como hoje. A
    mesma chave com outro "separar até" recusa `already-exists` "A chave de
    idempotência já foi usada com outro conteúdo.", como na rota própria.
23. O gancho da aprovação: antes da 6165, declare
    `let edicaoConfirmada: { id: string; status: "confirmado"; separar_ate: string | null } | undefined;`.
    Dentro do `if` da aprovação de retirada, logo depois do
    `Object.assign(created, …)` (6338–6345), chame
    `confirmarEdicaoNaAprovacao(transaction, db, edicaoDoEvento, { request_id: requestId, order_id: orderId, order_number: orderNumber }, options.eventEdition ?? {}, actor, occurredAt)`.
    Ponha os eventos em `events` e preencha `edicaoConfirmada`. O resultado
    é
    `{ ok: true, id: requestId, status: nextStatus, ...created, ...(edicaoConfirmada ? { event_edition: edicaoConfirmada } : {}), events }`,
    montado antes do recibo, para a repetição o devolver. O
    `event_edition` não entra no `created`, que vai ao payload do evento e
    ao `created_entities`.
24. O roteador de `confirmEventEditionTransaction`:
    1. Antes da leitura, roda
       `if (!idDeDocumento(input.id)) throw new HttpsError("not-found", "Edição não encontrada.")`:
       o id com barra daria um erro comum do SDK, e a callable devolveria
       `internal`.
    2. Lê a edição fora da transação e recusa `not-found` quando ela não
       existe.
    3. Escolhe a rota. Com `pedido.request_id`, vai à rota com pedido; sem
       ele, à rota própria. O roteador não confere status: a repetição
       precisa chegar ao recibo.

    Na rota própria, a transação segue esta ordem:
    1. o recibo `op_evento_confirm_…`, com o `customer` da leitura de rota;
    2. a releitura por
       `lerEdicaoDoCliente(transaction, db, input.id, view.customer_code)`;
    3. as recusas, nesta ordem, todas `failed-precondition`:
       - `status !== "enviado"`: "A edição não está enviada.";
       - a releitura tem `pedido.request_id`, porque a edição ganhou pedido
         depois da leitura de rota: "A edição mudou em outra aba";
       - `view.itens.length > 0` sem `pedido.request_id`: "Esta edição foi
         enviada antes do pedido: cancele e envie de novo." (item 4 da
         seção da parte 6);
       - o `expected_edicao` diferente: "A edição mudou em outra aba";
    4. as escritas, o evento e o recibo;
    5. o `deps.aoConfirmar`, quando veio.

    O recibo guarda
    `{ id, status: "confirmado", separar_ate, order_id: null, order_number: null }`,
    sem a edição: o índice proíbe a edição no recibo, que tem o contato no
    local. Depois da transação, as duas rotas releem
    `client_event_editions/{id}` e devolvem `edition: viewDaEdicao(…)`. A
    repetição também relê, como faz o envio (`edicao-gravacao.ts:613-620`).

    Na rota com pedido, depois da decisão:
    - o `separar_ate` sai de `resultado.event_edition?.separar_ate ?? null`;
    - o `order_id` e o `order_number` saem do próprio resultado.
25. Os carimbos dos ganchos e da transação própria:
    - `confirmada_em`, `cancelada_em` e `updated_at` são
      `FieldValue.serverTimestamp()`, como o `carimbar` de
      `edicao-gravacao.ts` (117-119);
    - `pedido.separado_em`, `pedido.entregue_em`, `pedido.cancelado_em`,
      `feito.inicio` e `feito.registrado_em` são o `occurredAt`, em ISO.

    Com `updated_at` em texto, a coleção misturaria texto e Timestamp, e o
    `orderBy("updated_at", "desc")` da agenda e do portal poria as edições
    tocadas pelo gancho na frente, seja qual for a data. Os casos 1, 8, 9 e
    11 conferem `typeof edicao.updated_at?.toDate === "function"`.
26. O teste novo (`confirmacao.integration.test.ts`):
    - Os atores são declarados sem a anotação `OperationalActor`, como em
      `envio.integration.test.ts:37-38`. `saveEventEditionTransaction` e
      `sendEventEditionTransaction` pedem `customer_code: string`:
      `const coordenacao = { uid: "coord-1", email: "coord@dutelog.com.br", name: "Mariana Lopes", role: "interno", customer_code: "Dutelog" };`,
      `const guilherme = { uid: "wms-1", email: "guilherme@dutelog.com.br", name: "Guilherme Dantas", role: "wms", customer_code: "Dutelog" };`,
      `const cliente = { uid: "client-1", email: "compras@btg.com.br", name: "Compras BTG", role: "cliente", customer_code: BTG };`
      e `const coordenacaoNaBtg = { ...coordenacao, customer_code: BTG };`.
      Toda chamada de edição leva o cliente da edição na entrada, como a
      callable faz: `{ ...entradaDoSalvar(…), customer_code: BTG }` e
      `{ ...entradaDe(CancelarEdicaoSchema, …), customer_code: BTG }`, com o
      `coordenacaoNaBtg` como ator. Nunca use
      `customer_code: ator.customer_code` com a `coordenacao`.
    - Do `envio.integration.test.ts`, copie o `criar` (56-58, com o
      `entradaDoSalvar`), o `momento` (86), o `enviar` (125-129, com
      `cliente` no lugar de `cristiane`) e o `recusa` (74-80).
    - O `beforeEach` é o de `pick-progress.integration.test.ts:47-75`, com o
      saldo maior: `balance("bal-polo", POLO, "Camiseta polo G", "A-01", 20)`
      e `balance("bal-bone", BONE, "Boné", "A-02", 12)`. Com 8 e 4, o
      segundo envio de um mesmo caso recusaria por saldo, porque o envio
      reserva e gravar `rejected` direto não solta a reserva. Não semeie o
      `client_inventory`: sem a projeção, o envio passa e o tamanho fica o
      do item.
    - A edição nasce por
      `criar({ idempotency_key: "demo-cerrado-confirma-0001", name: "B2B Conference DEMO-Banco Cerrado", patch: { onde: { local: "Hotel Unique" }, cronograma: [momento("entrega_no_local", "2027-01-28", "08:00"), momento("evento", "2027-01-28", "10:00", { ate: "18:00" }), momento("retorno_ao_estoque", "2027-01-30", "09:00")], itens: [{ sku_code: "BTG-POLO-G", client_item_code: "BTG-POLO-G", product_name: "Camiseta polo G", size: "G", quantity: 5 }, { sku_code: "BTG-BONE", client_item_code: "BTG-BONE", product_name: "Boné", quantity: 4 }] } })`,
      com o código do item igual ao dos saldos.
27. Os casos do T1 mudam assim:
    - Caso 3: a tentativa com o `expected_edicao` velho vem antes da
      confirmação, e a solicitação continua `open`. A repetição com a mesma
      chave vem depois da confirmação. A mesma chave com outro `separar_ate`
      recusa `already-exists` (item 22).
    - Caso 4: recusam "A edição não está enviada." o rascunho com itens, pela
      rota própria, e a edição do caso 1, já confirmada, com outra chave,
      pela rota com pedido. "O pedido não é desta edição." sai na
      `decideCustomerRequestTransaction` com a opção de outra edição.
    - Caso 5: a edição leva `coleta: { quantidade: 300 }` e
      `cronograma: [momento("coleta_no_cliente", "2027-01-27", "07:00"), momento("evento", "2027-01-28", "09:00")]`,
      sem `entrega_no_local`, e o `separar_ate` esperado é "2027-01-27".

    E entram três casos novos (os nomes não colidem com os 8 a 18 da T2):
    - "4b. a edição com itens enviada antes da parte 6, sem pedido, recusa
      'Esta edição foi enviada antes do pedido: cancele e envie de novo.'":
      ela é enviada por
      `sendEventEditionTransaction(db, { id, expected_edicao: 1, idempotency_key, customer_code: BTG }, cliente)`,
      sem o quarto argumento. Depois da recusa, ela continua `enviado`, com
      `edicao` 2, sem `op_evento_confirm_`, sem `evento.edicao_confirmada` e
      sem `customer_requests`.
    - "4c. a solicitação recusada ou cancelada antes do gancho: a
      confirmação diz o estado e o caminho": a edição é enviada com o
      pedido, e o teste grava `status: "rejected"` direto em
      `customer_requests/<id>`. Numa segunda edição, grava `"cancelled"`. A
      confirmação recusa cada uma com a frase dela (decisão 13). A edição
      continua `enviado`, sem `orders/ord_<id>` e sem
      `evento.edicao_confirmada`.
    - "4d. o separar até fora de AAAA-MM-DD recusa 'O separar até
      inválido'": é um caso puro. Com
      `entradaDe(ConfirmarEdicaoSchema, { id: "ced_0123456789abcdef", expected_edicao: 1, separar_ate: "28/01/2027", idempotency_key: "confirmar-0001" }, ROTULOS_DA_CONFIRMACAO)`,
      a recusa é `invalid-argument` "O separar até inválido".
28. Em `envio.integration.test.ts`, os casos 2, 10, 13 e 15 já quebram com
    o T1 e mudam no T1:
    - Caso 2: o título fica. A edição nasce por `criar` e é enviada antes
      da aprovação, porque a solicitação com `event_edition_id` sem
      documento recusaria "Edição não encontrada.". O manoel aprova a
      solicitação dela com `{ eventEdition: { edition_id: id } }` (chave
      "aprova-evento-2"). A comum, com a mesma opção, recusa "O pedido não é
      desta edição." (chave "aprova-comum-2b"), e sem a opção aprova (chave
      "aprova-comum-2"). As asserções de hoje ficam, com `id` no lugar de
      `EDICAO`.
    - Caso 10, "10. a aprovação em Pedidos confirma a edição, e a cliente
      não a cancela": o manoel aprova sem a opção, e a edição fica
      `confirmado`. A cristiane recebe `failed-precondition` "Só a
      coordenação cancela uma edição confirmada.", e a edição continua
      `confirmado`. O trecho do manoel (444-448) sai, porque o caso 14 da T2
      cobre esse cancelamento.
    - Caso 13, "13. a aprovação em Pedidos e na tela antiga confirma a edição
      com o separar até padrão; a opção de outra edição recusa antes e nada
      grava":
      1. A opção `{ eventEdition: { edition_id: "ced_outra" } }` recusa "O
         pedido não é desta edição.". A solicitação continua `open`, sem
         `orders/ord_<requestId>`, com a reserva de 1200 e a edição em
         `enviado`.
      2. O manoel aprova sem a opção (chave "aprova-envio-0013"), o que cria
         `orders/ord_<requestId>` com `event_edition_id`.
      3. A edição fica `confirmado`, com `separar_ate` "2027-01-27",
         `pedido.order_id` `ord_<requestId>` e `pedido.order_number`, e há um
         `evento.edicao_confirmada`.
      4. A cristiane recebe "Só a coordenação cancela uma edição
         confirmada.".
    - Caso 15: só a linha 587 muda, para
      `assert.equal(edicao.status, "confirmado")`.

    O cabeçalho (14-29) passa a dizer que a aprovação em Pedidos e na tela
    antiga confirma a edição, e que a API recusa (decisão 12). No passo 2 do
    T1, o esperado é FAIL também nos casos 10, 13 e 15 novos. O caso 2 novo
    passa antes e depois.
29. A guarda da API (decisão 12) ganha um caso em
    `api/module.integration.test.ts`. O caso aprova pelo PATCH uma
    solicitação com `event_edition_id` e espera a recusa. A solicitação
    continua `open`. Hoje o caso passa pela recusa da decisão; depois da
    troca pelo gancho, só a guarda o mantém verde. Escreva o caso antes de
    tirar a recusa da decisão.
30. No passo 4 do T1, rode também
    `node --test lib/domain/eventos/dominio.test.js` (depois do
    `build:test`) e, em `artifacts\app`,
    `npx vitest run src/lib/eventos.test.ts`, depois do `npx tsc --build`
    na raiz.

**T2**

31. As linhas de hoje:
    - a decisão: 5674–6811, com o `transaction.update(requestRef, …)` em
      6749–6767;
    - `cancelWarehouseOrderTransaction`: 6825–7363, com o pedido em
      6848–6852, o `customerCode` na 6863, a primeira escrita na 7009, o
      `CANCELADO` em 7205–7213 e o `events` na 7256;
    - `advanceWarehouseTaskTransaction`: 7432–9808, com o `customerCode`
      na 7489, o `orderRow` em 7576–7587, a primeira escrita na 8328, o
      `events` na 8190, o packing em 9156–9378 (`sealCode` na 9173,
      `packages` em 9220–9244 e `package_items` em 9296–9309), o
      `proofReference` na 9427 e o `ENTREGUE` em 9583–9589;
    - `envio.ts`: `cancelarEdicaoComSolicitacao` em 175–216;
    - `edicao-gravacao.ts`: `mudarEdicao` em 473–586 e
      `cancelEventEditionTransaction` em 701–830;
    - `pick-progress.integration.test.ts`: `separar` na 113, `concluir` na
      130, `avancar` em 134–140 e `fecharVolume` em 898–900.
32. Na Architecture, o trecho "só quando a solicitação, o pedido ou a
    tarefa apontam `event_edition_id`" passa a "só quando a solicitação ou o
    pedido apontam `event_edition_id`". No avanço, a edição vem de
    `orderRow?.data.event_edition_id`, porque as tarefas não levam o campo.
33. Os ganchos ficam assim:
    - Na decisão, antes da 6749, com `releasesRequest` e `edicaoDoEvento`:
      `const cancelada = cancelarEdicaoPeloPedido(transaction, db, edicaoDoEvento, input.reason ?? null, actor, occurredAt); if (cancelada) events.push(cancelada);`.
    - No cancelamento do pedido, a leitura vem logo depois da 6863, antes
      do `Promise.all` da 6868. O pedido já cancelado devolve o recibo antes,
      sem ler nem tocar a edição. O gancho vem depois do `const events`
      (7256) e antes do `events.push` do `order.cancelled`. A leitura não
      cabe onde o plano dizia (6794–6798), porque usaria o `customerCode`
      antes da declaração (TS2448).
    - No avanço, a leitura vem logo depois do `orderRow` (7587), antes da
      primeira escrita (8328).
34. O `pedido.volumes_total` é o `packageCount` da mesma transação, o
    `package_count` da remessa, e o payload `edicao_separada.volumes` usa o
    mesmo número. `volumes[]` continua com um item por `packages`. Pelo
    avanço genérico, a pessoa digita o número de volumes
    (`task-detail.tsx:937-940`), e o packing grava um `packages` só.
35. A frase de `separarEdicaoNoPacking` e de `entregarEdicaoNaExpedicao`
    concorda com "edição" e vem de um mapa local em `confirmacao.ts`:
    `{ rascunho: "em rascunho", enviado: "enviada", confirmado: "confirmada", separado: "separada", no_evento: "no evento", retornado: "retornada", fechado: "fechada", cancelado: "cancelada" }`.
    Fica "A edição do evento está cancelada e não recebe o pedido.". O
    `ROTULO_DO_STATUS` é masculino e com maiúscula ("Cancelado").
36. `cancelarEdicaoComSolicitacao` roteia pela edição lida, nesta ordem:
    1. A edição que não existe (`edicaoParaCancelar` devolve null) vai a
       `cancelEventEditionTransaction`.
    2. A edição em `cancelado` com `pedido.cancelado_em` devolve
       `{ id, resultado: "cancelada" }` sem gravar.
    3. A coordenação sem motivo em `enviado`, `confirmado` ou `separado`
       recusa `invalid-argument` "Informe o motivo". O rascunho continua
       sendo excluído sem motivo, como manda a spec.
    4. Em `enviado` com `pedido.request_id`, o caminho depende da
       solicitação:
       - `open`: a decisão (`cancel` da cliente, `reject` da coordenação,
         chave `evento-cancel:<id>`), que devolve
         `{ id, resultado: "cancelada" }` quando grava. No `catch` de hoje
         (200-210), o que não relança segue para
         `cancelEventEditionTransaction`, como hoje (215), e essa transação
         recusa "A edição já foi cancelada." (811) quando o gancho da outra
         decisão já a cancelou.
       - `cancelled`, `rejected` ou sem o documento (null):
         `cancelEventEditionTransaction`.
       - outro status: `solicitacaoJaDecidida(actor, status)`, sem decidir.
    5. Em `confirmado` ou `separado` com `pedido.order_id`, a cliente recusa
       "Só a coordenação cancela uma edição confirmada.". O motivo da
       coordenação com menos de 3 letras recusa `invalid-argument` "Informe
       o motivo do cancelamento.", a frase de `interpretarCancelamento`
       (`order-cancel.ts:58`). Passando nisso, a coordenação chama
       `cancelWarehouseOrderTransaction(db, { order_id, reason: motivo.replace(/\s+/g, " "), idempotency_key: \`evento:cancel:${input.idempotency_key}\` }, actor)`
       e devolve `{ id, resultado: "cancelada" }`. Não chame
       `interpretarCancelamento` inteiro: com a chave de 187 a 200
       caracteres, `evento:cancel:<chave>` passa do máximo de 200.
    6. O resto vai a `cancelEventEditionTransaction`, com a frase de cada
       status: o rascunho, a enviada ou confirmada sem pedido, `no_evento`,
       `retornado`, `fechado` e a cancelada sem pedido.

    A primeira transação da porta é `edicaoParaCancelar`, só de leitura. A
    segunda é a decisão ou o `cancelWarehouseOrderTransaction`. Nenhuma
    leitura nova por `runTransaction` entra antes delas, porque os casos 15,
    16 e 21 de `envio.integration` contam as transações
    (`dbComGancho({ antesDa: 2 })`). O caso 17 continua igual. O JSDoc de
    `cancelarEdicaoComSolicitacao` (153-174) e o comentário de
    `DecideCustomerRequestOptions` (`operations.ts:253-256`) passam a
    descrever o que entrou, no commit da T2.
37. O ramo `confirmado` e `separado` de `cancelEventEditionTransaction`
    (806-807) recusa, nesta ordem:
    - a cliente: "Só a coordenação cancela uma edição confirmada.";
    - a coordenação sem motivo: `invalid-argument` "Informe o motivo";
    - a edição lida com `pedido.order_id` ou `pedido.request_id`: "A edição
      mudou em outra aba", sem gravar. O pedido se cancela por
      `cancelWarehouseOrderTransaction`, pela porta.

    Passando nas recusas, grava como o ramo `enviado`, sem
    `pedido.cancelado_em`, e o evento leva `status_anterior: status`.
38. O item 3 da seção da parte 6 entra no T2. Nos Files fica
    `edicao-gravacao.ts` (`mudarEdicao`, 473–586). Em `mudarEdicao`, com
    `acompanha` e `pedido.order_id`, o mesmo `getAll` (497-499) lê também
    `orders/{order_id}` e `client_order_tracking/{order_id}`. Depois da
    escrita da edição, cada um que existe e cujo
    `(get("destination") ?? null) !== campos.destination` grava
    `{ destination: campos.destination, updated_at: FieldValue.serverTimestamp() }`.
    O null fica null, sem `FieldValue.delete()`, como a aprovação grava. O
    comentário da 534 muda.
39. Os casos da T2 mudam assim:
    - Casos 9 e 10: copie também o `fecharVolume` (898-900), com
      `closeOrderVolume` importado de `../pick-progress.js`. A tarefa é
      `pick_${orderId}`, com o `order_id` do resultado da confirmação. As
      linhas saem de `pick_lines` por `pick_task_id`, achadas pelo
      `sku_code`, como o `linhaDe` em `pedidoAprovado` (78-103).
      - Caso 9: `separar(pickTaskId, linhaPolo)`,
        `fecharVolume(pickTaskId, "v1", 2.3)`, `separar(pickTaskId, linhaBone)`
        e `concluir(pickTaskId)`, com o lacre L-0101. O esperado é
        `volumes_total` 2, `volumes` [{ numero: 1, unidades: 5, peso_kg: 2.3,
        itens: [a polo, 5] }, { numero: 2, unidades: 4, peso_kg: null,
        itens: [o boné, 4] }], `foi` POLO 5 e BONE 4 e o evento
        `{ volumes: 2, pecas: 9 }`.
      - Caso 10: a cadeia de `operations.integration.test.ts:264-310`.
        Primeiro, `avancar(`picking:${pickTaskId}`, "planned")` e
        `avancar(`picking:${pickTaskId}`, "in_progress", { picking_lines })`,
        com `{ pick_line_id, qty_picked: qty_to_pick, status: "confirmed" }`
        de cada `pick_lines`. Depois,
        `avancar(`packing:pack_${orderId}`, "ready")` e
        `avancar(`packing:pack_${orderId}`, "in_progress", { seal_code: "L-0101", package_count: 1, packing_lines })`,
        com `{ order_item_id, qty_packed: picked_qty, status: "confirmed" }`
        de cada `order_items`. O esperado é um volume: `numero` 1, `unidades`
        9 e `peso_kg` null. Uma variante com `package_count: 3` dá
        `volumes_total` 3 e um volume em `volumes` (item 34).

      O segundo argumento do `avancar` é sempre o status de agora, não o de
      destino.
    - Casos 11 e 12: depois da conclusão, use
      `const shipmentId = String(concluido.shipment_id);`. Depois,
      `avancar(`shipping:${shipmentId}`, "ready_to_dispatch", { carrier: "Dutelog", driver_name: "Rafael", vehicle_plate: "DUTE-001" })`
      e
      `avancar(`shipping:${shipmentId}`, "dispatched", { proof_reference: "Recebido por Ana", delivery_notes: "Recebido no local." })`:
      a saída recusa sem transportador, motorista e placa, e a entrega
      recusa sem a observação. O `pedido.comprovante` é "Recebido por Ana", e
      o `pedido.entregue_por` é o ator do segundo `avancar`.
    - Caso 12, "12. a entrega com entrega_no_local já registrado à mão leva
      a edição ao evento sem mudar o feito": dentro do caso, depois do
      packing e antes da saída, leia a edição e troque no array `cronograma`
      o momento `entrega_no_local` por
      `{ ...momento, feito: { inicio: "2027-01-28T10:45:00.000Z", fim: null, observacao: "Registrado à mão", origem: "registro", registrado_por: { uid: "coord-1", name: "Mariana Lopes", role: "interno" }, registrado_em: "2027-01-28T10:46:00.000Z", corrigido_em: null } }`.
      Grave o array inteiro (`update({ cronograma })`): o Firestore não
      atualiza item de array por caminho, e o `before` da suíte roda antes
      do `beforeEach` que apaga o banco. Depois da entrega, o `feito` é o
      mesmo, e a edição está `no_evento`, com `pedido.entregue_em`,
      `entregue_por` e `comprovante`, `edicao + 1` e um
      `evento.edicao_no_evento`. O Review Focus 3 passa a dizer "não mexe no
      `feito`: grava o status `no_evento` e o pedido".
    - Caso 14: depois do que o plano pede, uma segunda edição é confirmada,
      separada e concluída (L-0101). Depois,
      `cancelarEdicaoComSolicitacao` pela `coordenacaoNaBtg`, com motivo,
      deixa:
      - o pedido `CANCELADO`;
      - na EXPEDICAO, POLO 5 e BONE 4;
      - uma `putaway_tasks` por posição (A-01 e A-02);
      - a edição `cancelado`, com `pedido.cancelado_em`;
      - um `evento.edicao_cancelada` com `status_anterior: "separado"`.

      O motivo "ok" recusa "Informe o motivo do cancelamento." sem gravar
      nada. O Review Focus 4 passa a citar os casos 13 e 14.
    - Caso 15: é trava, e passa antes e depois. A ordem é esta:
      1. Confirme a edição.
      2. Grave direto nela `status: "cancelado"` e `pedido.cancelado_em`.
      3. Rode `concluir`, que recusa "A edição do evento está cancelada e
         não recebe o pedido." sem nascer `packages`.
      4. Guarde o `edicao` e a contagem de `evento.edicao_cancelada`.
      5. Cancele o pedido por `cancelWarehouseOrderTransaction`.

      O esperado é o pedido `CANCELADO`, com o mesmo `edicao` e sem
      `evento.edicao_cancelada` novo. A metade do pedido comum continua.
    - Caso novo "17. depois da confirmação, a coordenação muda o onde, e a
      solicitação, o portal, o pedido e o acompanhamento ficam com o destino
      novo": `saveEventEditionTransaction` pela `coordenacaoNaBtg`, com
      `onde: { local: "Expo Center Norte", endereco: "R. José Bernardo Pinto, 333" }`,
      deixa os quatro documentos com "Expo Center Norte · R. José Bernardo
      Pinto, 333". Um patch só do contato no local não regrava `orders` nem
      `client_order_tracking`, e o `updated_at` deles não muda.
    - Caso novo "18. a coordenação cancela a edição confirmada sem pedido,
      com o motivo; a cliente não": a edição só com coleta do caso 5,
      confirmada pela rota própria, é cancelada pela coordenação com motivo.
      Fica `cancelado`, com `status_anterior: "confirmado"` e o recibo
      `op_evento_cancel_`. A cliente recebe "Só a coordenação cancela uma
      edição confirmada.".
40. Em `envio.integration.test.ts`, o 9 e o 21 mudam na T2, e o 22 é novo:
    - Caso 9: como o plano diz.
    - Caso 21: as linhas 759-760 passam a esperar a edição já `cancelado`
      pela decisão da cristiane, com `cancelada_por.uid` dela,
      `cancelamento_motivo` null e um `evento.edicao_cancelada`. O comentário
      da 762 diz que a chamada da 763 resolve "cancelada" pela rota
      idempotente, sem segundo evento e sem mudar o `edicao`.
    - Caso 22, novo e trava da rota: a solicitação é gravada `rejected`
      direto
      (`db.doc(`customer_requests/${requestId}`).update({ status: "rejected" })`),
      com a edição `enviado`. A cristiane cancela por
      `cancelEventEditionTransaction`, com o recibo `op_evento_cancel_` e um
      `evento.edicao_cancelada`. O caso passa antes e depois da T2.

    O caso 12 passa sem mudar, pela rota idempotente, e o 17 continua indo a
    `cancelEventEditionTransaction`. O cabeçalho (14-29) passa a dizer que a
    recusa e o cancelamento da solicitação cancelam a edição na mesma
    transação. Nas Global Constraints e no item 2 da seção da parte 6, a
    lista de `envio.integration` passa a ser: os casos 2, 10, 13 e 15 no T1,
    o 9 e o 21 na T2, e o 22 novo.
41. No passo 2 da T2, o esperado é FAIL nos casos 8 a 14 e de 16 a 18 de
    `confirmacao.integration` e no 9 e no 21 de `envio.integration`. O 15 e o
    22 são travas. No passo 4, "os outros, iguais" vale para todos os casos
    de `envio.integration` menos o 2, o 10, o 13 e o 15 (T1), o 9 e o 21 e o
    22 novo.
42. O índice ficou em dia no mesmo commit desta seção. Ele registra o
    `PATCH` da API, os recibos, `ROTULOS_DA_CONFIRMACAO`, a regra de
    `lib/dominio`, o realtime e a `LinhaDaAgenda`. No fim da T6, confira que
    o índice diz o que entrou, mude o que a execução mudou e ponha
    `docs/superpowers/plans/2026-11-26-eventos.md` no `git add`.

**T3**

43. No passo 1, mude também o describe de `eventos.test.ts:109`:
    - O título passa a "as oito chamadas são as oito callables da lista".
    - No objeto `chamadas` (111-119) entra
      `confirmEventEdition: () => confirmarEdicao({ id: EDICAO, expected_edicao: 3, separar_ate: null, idempotency_key: "confirmar-0001" }),`,
      antes de `archiveClientEvent`, porque a linha 126 confere que a última
      chamada é o arquivamento.
    - A linha 121 passa a `expect(CALLABLES_DOS_EVENTOS).toHaveLength(8);`.
    - `confirmarEdicao` entra no import de `./eventos`.
44. Ainda no passo 1, escreva as duas travas que o passo 2 espera ver
    falhar:
    - a linha `confirmEventEdition: { passam: COORDENACAO, recusa: SO_COORDENACAO },`
      na `MATRIZ`, entre `completeOrderSeparation` (121) e
      `confirmInboundBoxDestination` (122), com o comentário
      `// Eventos, parte 7: só a coordenação confirma a edição.`;
    - `"confirmEventEdition"` ao fim de `CALLABLES_DOS_EVENTOS`
      (`lib/wms/eventos.ts:38-46`).

    No passo 2, falham estes casos:
    - em `eventos.test.ts`, o `it` novo e o describe das oito chamadas;
    - em `platform-lists.test.ts`, os casos de 338 e de 348;
    - em `callables-papeis`, o caso de 353 e o da linha nova (368).

    O passo 3 fica com a callable, os tipos e o wrapper.
45. Os comandos do T3:
    - App, nos passos 2 e 4: `npx vitest run src/lib/wms/eventos.test.ts src/lib/platform-lists.test.ts`
      em `artifacts\app`.
    - Functions: os do item 3.
    - Typecheck, no passo 4, em três comandos:
      - `npm run typecheck` em `functions\wms`, que cobre o `index.ts`. No
        emulador, a callable para em `assertEventosLiberado`, e o corpo dela
        não roda;
      - `npx tsc --build` na raiz;
      - `npx tsc -p tsconfig.json --noEmit` em `artifacts\app`.
    - No passo 4, confira também que a linha chama a função:
      `Select-String -Path src\index.ts -Pattern 'confirmEventEditionTransaction\(db'`
      em `functions\wms`.
46. O wrapper segue os sete de `lib/wms/eventos.ts`, não o corpo de
    `mover-caixa.ts`:
    `export function confirmarEdicao(entrada: ConfirmarEdicao): Promise<ResultadoDaConfirmacao> { return chamarEventos("confirmEventEdition", entrada); }`,
    depois de `anexarFoto` (90), com um JSDoc de uma linha. O `chamarEventos`
    (49-57) já faz o `firebaseApp`, o `functionsDoApp`, o
    `semCamposVazios`, que mantém o `null`, e o `erroDaCallable`. No
    Consumes, ele fica no lugar de "como em `lib/wms/mover-caixa.ts`".
47. A callable entra depois de `attachEventPhoto` (`index.ts:7386-7392`) e
    antes de `const CancelShipmentNoticeSchema` (7394). Ela leva um JSDoc de
    uma linha, sem o texto `onCall(`, porque a conferência do invoker
    reprova:
    `return confirmEventEditionTransaction(db, entradaDe(ConfirmarEdicaoSchema, request.data ?? {}, ROTULOS_DA_CONFIRMACAO), profile);`.
    O import entra logo depois do de `./domain/eventos/envio.js` (194):
    `import { ConfirmarEdicaoSchema, ROTULOS_DA_CONFIRMACAO, confirmEventEditionTransaction } from "./domain/eventos/confirmacao.js";`.
    Nos Consumes, as linhas são `getProfile` 1434, `requireOperationsCoordinator`
    1539–1546, `COORDENACAO` 46, `SO_COORDENACAO` 57 e a `MATRIZ` de 80 a
    296.

**T4**

48. Nos Consumes:
    - `ROTULO_DO_MOMENTO` sai, e entra `ROTULO_CURTO_DO_MOMENTO`
      (`lib/eventos/rotulos.ts`, parte 4: "Montagem", "Evento",
      "Desmontagem"). O do domínio daria "Desmontagem e coleta".
    - `FalhaNaLeitura` sai, e entram `FalhaAoVivo` e `FaixaAoVivo`
      (`components/ui/erro-na-leitura`), `novaTentativaDe` e `NovaTentativa`
      (`lib/operacao/leitura.ts`).
    - O `QueueGroup` não usa `hint` nem `carregando` (decisão 7).
    - Entram ainda `vesperaDe` e `separarAteDoCronograma`
      (`@workspace/dominio`, decisão 14), `hojeIso` (`lib/operacao/fila.ts:78`)
      e o `semAcento` exportado de `lib/eventos/lista.ts` (decisão 8).

    Nos Files entram `lib/eventos/lista.ts` e
    `src/lib/cloud-api-indices.test.ts`.
49. `LinhaDaAgenda` ganha os campos que podem faltar: `label: string | null`
    e `local: string | null` (`view.label` e `view.onde.local`, que a
    leitura dá null). A linha mostra "<cliente> · <local>" com local e só o
    cliente sem ele. `HomeEventEdition` (T5) também tem
    `label: string | null`.
50. As regras puras de `agenda.ts`:
    - `resumoDaLinha(view)`: o número é
      `view.pedido?.order_number ?? view.pedido?.request_number ?? null`.
      Na enviada, o `order_number` é null, e o número está no
      `request_number`. Sem número, o pedaço sai. O rascunho segue a decisão
      10.
    - `prazoDaLinha(view, hoje: string)` e
      `linhaDaAgenda(view, nomeDoCliente, hoje: string)` recebem `hoje` em
      AAAA-MM-DD, como o `cartoesDaLista` da parte 4, e a página passa
      `hojeIso()`. "Hoje" é `momento.previsto.data === hoje`. Nunca use
      `toISOString().slice(0, 10)`. Em `enviado`, o prazo é o da decisão 9.
    - `diaCurto` conta o dia da semana em UTC, como
      `lib/campo/os-no-campo.ts:20-26`
      (`new Date(`${data}T12:00:00Z`).getUTCDay()`), com a inicial
      maiúscula e sem ponto. `new Date("2027-01-26")` cai na segunda,
      25/01, em São Paulo.
    - `vesperaDe` sai de `agenda.ts` e vem de `@workspace/dominio`.
    - `legendaDoGrupo` sai (decisão 7).
    - Entra `filtrarLinhas` (decisão 8).
51. Os props finais de `EventosView` seguem a `ListaDeEventosView` do
    portal (`pages/client/eventos.tsx:204`):
    `EventosView({ estado, leitura, filtro, onFiltro, contagens, busca, onBusca, grupos, podeConfirmar, confirmacao, onConfirmar })`,
    com estes tipos:
    - `estado: "carregando" | "erro" | "pronto"`;
    - `leitura: NovaTentativa`, de
      `novaTentativaDe([para_confirmar, …as leituras da seção do filtro])`.
      A seção Próximos lê `proximos` e `rascunhos`;
    - `contagens: Record<FiltroDaAgenda, number | null | "falhou">`. Próximos
      conta `para_confirmar`, `proximos` e `rascunhos`, como o "3" da
      prancha, e cada outro filtro conta as linhas do seu grupo. A contagem é
      null antes de ler e `"falhou"` na leitura que falhou sem nada lido;
    - `grupos: Record<GrupoDaAgenda, { linhas: LinhaDaAgenda[] }>`.

    Os estados aparecem assim:
    - "carregando":
      `<CarregandoNaRegiao rotulo="Carregando as edições…" continuaARota onTentar={leitura.tentar} />`
      sob o cabeçalho, sem "Nenhuma…" antes de ler;
    - "erro", quando alguma leitura tem `erro` e `itens === null`:
      `<FalhaAoVivo leitura={leitura} mensagem="Não foi possível carregar as edições." />`;
    - "pronto": `<FaixaAoVivo leitura={leitura} />` e os grupos.

    Os vazios são estes:
    - "Nenhuma edição enviada pelo cliente.";
    - "Nenhuma edição confirmada ou em rascunho.";
    - "Nenhuma edição no evento.";
    - "Nenhuma edição retornada.";
    - "Nenhuma edição fechada ou cancelada.";
    - com busca, "Nenhuma edição encontrada.".

    A linha com `orderId` tem "Ver pedido", também em Em andamento e em
    Para fechar.
52. O diálogo ganha a prop `rotulo?: string`, com o padrão "Confirmar". A
    página passa `rotulo={tentativa.repete(pedido) ? "Tentar de novo" : undefined}`,
    com `pedido = { id, expected_edicao, separar_ate }`, o mesmo objeto do
    envio. O diálogo é
    `<Dialog open ocupado={estado === "andamento"} onOpenChange={(aberto) => { if (!aberto) onFechar(); }}>`,
    com `<DialogCancelar>Voltar</DialogCancelar>`.
53. Os testes de T4:
    - `confirmar-edicao-dialogo.test.tsx` roda em jsdom
      (`// @vitest-environment jsdom`, `createRoot` e `act`), no molde de
      `pages/client/evento-itens-dialogo.test.tsx`. O portal do Radix não
      monta no `renderToStaticMarkup`, e o diálogo sairia vazio. O teste lê
      `document.querySelector('[role="dialog"]')` e passa a lista dos
      textos e o `axe` no `outerHTML`. A lista leva "Fechar" (o texto do X,
      `dialog.tsx:273`), as camadas "Confirmando…" e "Conferir" do
      `BotaoDeAcao` e "Tentar de novo" com o `rotulo`. Com
      `estado: "andamento"`, Escape, o X e o "Voltar" não chamam `onFechar`,
      como `dialogo-em-acao.test.tsx:116-125`. A assinatura não muda além do
      `rotulo`, porque as partes 10 e 13 a consomem.
    - `eventos-view.test.tsx` (SSR) monta as linhas por `linhaDaAgenda`, com
      as edições feitas pelos ajudantes de `src/test/eventos-demo-cerrado.ts`. A
      lista dos textos é o que a regra produz. Os períodos contam a
      montagem: "11 e 12/03/2027" e "13 a 16/05/2027", e não os da prancha.
      As opções do `Segmented` com contagem saem como "Próximos ·", "Em
      andamento ·", "Para fechar ·" e "Fechados ·", com o número à parte
      (`/^\d+$/`). As frases de legenda dos grupos não entram. O
      `aria-label="Buscar evento, cliente ou local"` entra no HTML. O dado
      novo fora de `*.test.ts(x)` usa o código "BTG"
      (`customer-literals.test.ts`).
    - O caso de carregando confere o `data-carregando-na-regiao` e a falta
      de "Nenhuma edição enviada pelo cliente.". O rótulo se confere em
      jsdom com relógio falso, aos 300 ms, como
      `pages/client/eventos.test.tsx:127-158`. A falha com
      `falta: "servidor"` mostra "Não foi possível carregar as edições." e
      "Tentar de novo", e a falta de conexão mostra "Sem conexão.".
    - Em `eventos.test.tsx`, o mock de `@/lib/operacao/leitura` guarda o
      original
      (`async (original) => ({ ...(await original<object>()), useLeitura: … })`)
      e devolve `{ itens, erro, tentando, tentar, falta, lidaEm }`, como
      `estoque-contagem-prateleira.test.tsx:40-46`. O `code` das `options`
      de `useActiveCustomer` é o `customer_code` do dado. A página roda
      dentro de um `QueryClientProvider`. Mais três casos:
      - o resultado incerto (erro sem código, ou `unavailable`) dá o toast
        "Sem confirmação do servidor" e o botão "Tentar de novo", e o
        segundo toque leva a mesma `idempotency_key`;
      - no sucesso, o toast é "Edição confirmada.", e `["eventos"]` é
        invalidada;
      - a busca filtra as linhas.
    - `agenda.test.ts` segue os itens 49 e 50:
      - a linha enviada com `request_number: "PED-0007"` e
        `order_number: null` dá "PED-0007 · 100 itens · 2.000 peças · coleta
        no cliente 2.190";
      - a enviada da DEMO-Banco Cerrado dá o prazo "Separar até Qua 27/01", e sem
        proposta o prazo é null;
      - o caso puro com `separar_ate` "2027-01-26" é de uma edição
        `confirmado`;
      - o rascunho tem e não tem label;
      - o local é null;
      - entram os casos de `filtrarLinhas`;
      - `vesperaDe`, `legendaDoGrupo` e a trava dos índices saem.
    - A trava dos índices fica em `src/lib/cloud-api-indices.test.ts`, ao
      lado do caso do portal (169-174). O `it` "Armazenagem › Eventos: a
      agenda de todos os clientes, ao vivo, tem índice" chama
      `consultaDaAgenda(db, grupo)` para cada um dos `GRUPOS_DA_AGENDA`, com
      `const db = {} as Parameters<typeof consultaDaAgenda>[0]` e os mocks
      do arquivo. Ele confere que todas são de `client_event_editions` e
      que `indiceQueFalta` dá vazio. As consultas da agenda escritas à mão
      (183-185) saem. O arquivo entra no passo 4 e no `git add`.

**T5**

54. As linhas de hoje:
    - `home-inbox.ts`: `buildHomeInbox` em 104-120, `triage` em 163-174. O
      item novo entra logo depois do `triage` e antes do
      `const alerts` (176);
    - `inicio-do-wms.ts`: `ICONE_DO_ITEM` em 12-21;
    - `use-inicio-do-wms.ts`: as leituras em 59-95 e o retorno em 119-148.
55. `edicoesEnviadas` (em `agenda.ts`) lê por `lerDocsDoServidor`, de
    `"../cloud-api"`. Ela começa com
    `if (!firestore) throw new Error("Firebase não configurado.")`, com o
    `firestore` de `"../firebase"`, e lê como `lib/comercial/inicio.ts:74`.
    Sem rede, o `getDocs` direto responde com o cache, vazio na primeira
    visita: o Início diria que não há evento para confirmar. Em
    `agenda.inicio.test.ts`, use as três simulações de
    `lib/comercial/inicio.sem-rede.test.ts:12-27`:
    `vi.mock("../firebase", () => ({ firebaseAuth: null, firestore: {} }))`,
    `vi.mock("../functions-api", () => ({ callFunctionsApi: vi.fn(async () => null) }))`
    e `firebase/firestore` com o original e `getDocs: lerDocs`. O teste
    ganha o caso sem rede: com `navigator.onLine` falso e
    `{ docs: [], metadata: { fromCache: true } }`, a promessa rejeita com
    `SemConexao` e nunca devolve `[]`. No hook, a leitura fica fora de
    `leiturasDaApi` e entra em `falhas` ("eventos"). O "como as anotações"
    sai do plano.
56. A decisão 11 entra na T5. `HomeRequest` ganha
    `event_edition_id?: string | null`, `triage` deixa de fora a solicitação
    com o campo, e `home-inbox.test.ts` ganha esse caso.
57. A decisão 18 entra na T5. Os Files ganham `src/lib/realtime-sync.tsx` e
    `src/lib/realtime-sync.test.ts`, e o título da trava (136-145) muda.
58. O teste do hook é novo:
    `artifacts/app/src/lib/use-inicio-do-wms.eventos.test.tsx`, em jsdom,
    com `QueryClientProvider` e o `fetch` simulado devolvendo
    `{ items: [] }`. Ele simula `./liberacao` com o original e
    `EVENTOS_LIBERADO: true`, e `./eventos/agenda` com o original e
    `edicoesEnviadas: vi.fn()`. Os casos são estes:
    - o admin com uma edição enviada tem o item `event-editions`;
    - com a leitura recusada, `falhas` contém "eventos", e `semConexao` não
      muda;
    - o `wms` não chama `edicoesEnviadas`.

    O teste falha no passo 2 e entra no comando e no `git add`. Não ligue
    `EVENTOS_LIBERADO` em `entrada-leituras.test.tsx`, porque a linha 141
    dele exige que a entrada do interno não leia nada.

**T6**

59. Não ponha `["/eventos", "Eventos"]` no `it.each` do "grupo ativo"
    (`modules.test.ts:277-315`). Ele usa o menu sem a liberação, e
    `getActiveModule` devolveria "Início". O grupo ativo se confere no `it`
    novo do menu, com a liberação:
    `expect(getActiveModule(getNavigationForProfileRole("admin", null, false, false, true), "/eventos").label).toBe("Eventos");`.
60. `navigationForAmbiente` ganha `eventos: boolean = EVENTOS_LIBERADO` como
    décimo parâmetro, depois de `omie` (`modules.ts:1125`). O filtro
    `(module.liberacao !== "eventos" || eventos) &&` entra junto dos de
    1135-1138. `getNavigationForProfileRole` tem o quinto parâmetro
    `eventos: boolean = EVENTOS_LIBERADO`. A chamada da 1167 vira
    `navigationForAmbiente("wms", role, operation, comercial, OPERACAO_LIBERADO, FINANCEIRO_LIBERADO, AGENTE_LIBERADO, RH_LIBERADO, OMIE_LIBERADA, eventos)`.
    `EVENTOS_LIBERADO` entra no import de `./liberacao` (68). O `financeiro`
    continua só no `VOLTA_AO_FINANCEIRO` (1171), e as chamadas de 1196,
    1222, 1253 e 1293 não mudam.
61. As linhas de hoje:
    - `modules.ts`: `AppModule.liberacao` na 216. O módulo `eventos`
      entra entre o fim de `inventory` (378) e o começo de `billing` (379).
      `navigationForAmbiente` está em 1116–1154, `getNavigationForProfileRole`
      em 1161–1174, o comentário de `MobileNavigation` em 1313–1319,
      `MOBILE_BAR_PRIORITY` em 1325–1334, o laço em 1351–1354 e
      `ROUTE_PROFILE_ROLES` em 1036–1051.
    - `App.tsx`: o `telaSobDemanda` dos Eventos entra logo depois de
      `EstoqueMapaMover` (82). `protectedRoute` está em 329–340. A rota
      entra logo depois de `/pedidos/romaneio` (390), com o precedente
      `MEMORIA_LIBERADA` na 411, e o `EVENTOS_LIBERADO` já importado (176).
    - `modules.test.ts`: `ROUTE_ACCESS` em 35–183, o "grupo ativo" em
      277–315 e a barra do celular em 458–499.
    - `wms-v3.test.ts`: o array exato em 20–35.
    - `wms-v3.ts`: a lista em 11–39.

**Pronto quando**

62. O "Pronto quando" fica assim:
    - No emulador, pelos testes do domínio: a edição enviada é confirmada
      por `confirmEventEditionTransaction` com o "separar até" (T1, casos 1
      a 6). A bancada separa com dois volumes, e a edição fica `separado`,
      com os volumes e o `foi`. A entrega a deixa `no_evento`, com o
      `feito` da entrega. A recusa e o cancelamento a deixam `cancelado`,
      com o motivo.
    - Com o wrapper simulado (T4), a agenda chama `confirmarEdicao` com o
      corpo certo e mostra a recusa no diálogo.
    - O Início da coordenação mostra "1 evento para confirmar", e o menu,
      "Eventos 1".
    - O `wms` vê a agenda sem o "Confirmar".
    - Os comandos do item 4, o `test:unit` e o `test:integration` passam.

    O PR pergunta ao Leonardo, como escolhas a conferir:
    - o OK do celular: Eventos em "Mais", com a barra do operador igual;
    - a frase de legenda dos grupos (decisão 7);
    - o "a partir de 2026" do rascunho (decisão 10);
    - o motivo do "Cancelar pedido" na edição (decisão 16);
    - o retorno pela Dutelog no pedido de evento (decisão 17).

    O texto e as fotos da agenda contra a prancha `EventosWmsLista` vão
    junto, como nas partes 4 e 5.

---

### Task 1: `confirmacao.ts`: confirmar com o "separar até", a aprovação na mesma transação

**Files:**
- Create: `functions/wms/src/domain/eventos/confirmacao.ts`
- Modify: `functions/wms/src/domain/operations.ts` (`decideCustomerRequestTransaction`, 5645–6760: a leitura da edição depois da solicitação, 5689–5693; o gancho depois do `Object.assign(created, …)`, 6209–6216; o resultado e o recibo, 6740–6758)
- Test: `functions/wms/src/domain/eventos/confirmacao.integration.test.ts` (`test:integration`, depois de `lib/domain/eventos/envio.integration.test.js`)
- Modify: `functions/wms/package.json`

**Interfaces:**
- Consumes: `podeTransitar`, `ROTULO_DO_STATUS` (`./dominio.js`, parte 1); `EDICOES_COLLECTION`, `OPERATIONS_COLLECTION`, `actorRef(actor: OperationalActor): ActorRef` e `type ActorRef = { uid: string; name: string | null; role: string }` (`./edicao-gravacao.js`), `viewDaEdicao`, `EdicaoView`, `entradaDe`, `createEventoEvent`, `saveEventEditionTransaction`, `sendEventEditionTransaction` (parte 2); `criarSolicitacaoDaEdicao(db, actor)` (`./envio.js`, parte 6) e `event_edition_id` em `customer_requests` e `orders`; `createEvent`, `OperationalActor`, `OperationalEventSummary`, `decideCustomerRequestTransaction` (`../operations.js`, 138, 391, 572, 5645).
- Produces:
  - `ConfirmarEdicaoSchema` (`.strict()`): `id` 1..120, `expected_edicao` int ≥ 1, `separar_ate` `^\d{4}-\d{2}-\d{2}$` nullish, `idempotency_key` 8..200; `type ConfirmarEdicao`.
  - `vesperaDe(data: string): string` (AAAA-MM-DD menos um dia, em UTC civil); `separarAtePadrao(view: EdicaoView): string | null` = a véspera da `data` prevista de `entrega_no_local`; sem ela, a de `evento`; sem as duas, null.
  - `type EdicaoDoPedido = { ref: DocumentReference; id: string; view: EdicaoView }`; `lerEdicaoDoPedido(transaction: Transaction, db: Firestore, editionId: unknown, customerCode: string): Promise<EdicaoDoPedido | null>` — null sem id; `not-found` "Edição não encontrada." com id que não existe; `failed-precondition` "O pedido não é desta edição." com outro `customer_code`. Chamado antes da primeira escrita da transação.
  - `type DepsDaConfirmacao = { aoConfirmar?: (transaction: Transaction, db: Firestore, edicao: EdicaoDoPedido, actor: OperationalActor, occurredAt: string) => OperationalEventSummary | null }` — a costura da parte 10 (o preço como escrita a mais na mesma transação), nas duas rotas: a callable `confirmEventEdition` roda `prepararProposta` com `bucketDosEventos()` antes da transação e passa em `deps` o `aoConfirmar` que grava o preço (`gravarPreco`); a assinatura de `confirmEventEditionTransaction` não muda (nada de `bucket` no quarto parâmetro) e `DecideCustomerRequestOptions` não ganha `preco`.
  - `confirmarEdicaoNaAprovacao(transaction, db, edicao: EdicaoDoPedido, pedido: { request_id: string; order_id: string; order_number: string }, opcoes: { separar_ate?: string | null; expected_edicao?: number } & DepsDaConfirmacao, actor, occurredAt: string): { eventos: OperationalEventSummary[]; separar_ate: string | null }` — exige `view.status === "enviado"` (`failed-precondition` "A edição não está enviada."), `view.pedido?.request_id === pedido.request_id` ("O pedido não é desta edição.") e, quando dado, `expected_edicao === view.edicao` ("A edição mudou em outra aba"); grava `status: "confirmado"`, `confirmada_em`, `pedido.order_id`, `pedido.order_number`, `separar_ate` (o dado ou `separarAtePadrao(view)`), `edicao + 1`, `updated_*`; `createEventoEvent(evento.edicao_confirmada { edition_id, order_id, separar_ate })`; depois, `aoConfirmar` quando veio.
  - `confirmEventEditionTransaction(db, input: ConfirmarEdicao, actor, deps: DepsDaConfirmacao = {}): Promise<{ id: string; status: "confirmado"; separar_ate: string | null; order_id: string | null; order_number: string | null; edition: EdicaoView }>` — lê a edição fora da transação só para rotear (`not-found` "Edição não encontrada."). Sem `pedido.request_id`: a transação própria, recibo `op_evento_confirm_<digest({ customer, nonce: idempotency_key })>` (kind `evento.confirm`; mesma chave e mesmo `input_hash` → o mesmo resultado; outro hash → `already-exists` "A chave de idempotência já foi usada com outro conteúdo."), as exigências do gancho, `separar_ate` sempre gravado (a agenda ordena por ele) e, depois das escritas, `deps.aoConfirmar` quando veio, como no gancho. Com `pedido.request_id`: `decideCustomerRequestTransaction(db, { request_id, action: "approve", expected_status: "open", idempotency_key: \`evento:confirm:${input.idempotency_key}\` }, actor, { eventEdition: { edition_id: input.id, expected_edicao: input.expected_edicao, separar_ate: input.separar_ate ?? null, aoConfirmar: deps.aoConfirmar } })`, devolvendo `event_edition` do resultado dela com o `order_id` e o `order_number` de `created`.
  - Em `operations.ts`: `export type DecideCustomerRequestOptions = { eventEdition?: { edition_id: string; expected_edicao?: number; separar_ate?: string | null } & DepsDaConfirmacao }`, quarto parâmetro de `decideCustomerRequestTransaction` (padrão `{}`). Depois da leitura da solicitação, `const edicaoDoEvento = await lerEdicaoDoPedido(transaction, db, request.event_edition_id, customerCode);` e, com `options.eventEdition` e `edicaoDoEvento?.id !== options.eventEdition.edition_id`, `failed-precondition` "O pedido não é desta edição.". Na aprovação de retirada com `edicaoDoEvento`, logo depois do `Object.assign(created, …)`: `confirmarEdicaoNaAprovacao(…, { request_id: requestId, order_id: orderId, order_number: orderNumber }, options.eventEdition ?? {}, actor, occurredAt)`, os eventos em `events`, e `event_edition: { id, status: "confirmado", separar_ate }` no resultado só quando houve.

- [ ] **Step 1: Write the failing tests**

`confirmacao.integration.test.ts` (node:test, emulador), com o `beforeEach`,
os atores (`coordenacao` interno, `guilherme` wms, `cliente` da BTG) e o
estoque (`warehouse_positions` A-01 e A-02, `stock_balances` de `BTG-POLO-G`
8 e `BTG-BONE` 4, `customers`) de `pick-progress.integration.test.ts`
(20–106), mais a edição: `saveEventEditionTransaction` com o nome "B2B
Conference DEMO-Banco Cerrado", `onde.local` "Hotel Unique", o cronograma
`entrega_no_local` 2027-01-28 08:00, `evento` 2027-01-28 10:00 (`ate` 18:00)
e `retorno_ao_estoque` 2027-01-30 09:00, os itens POLO 5 e BONE 4; o envio
por `sendEventEditionTransaction(db, …, cliente, { criarSolicitacao: criarSolicitacaoDaEdicao(db, cliente) })`.
Casos:

```ts
it("1. confirmar a enviada com pedido: confirmado, order_id, order_number e o separar até dado; a solicitação aprovada; o pedido com event_edition_id; um evento evento.edicao_confirmada", ...)
it("2. sem separar_ate, a véspera da entrega no local: entrega 2027-01-28 → 2027-01-27", ...)
it("3. a mesma chave devolve o mesmo resultado sem segundo pedido; expected_edicao velho recusa 'A edição mudou em outra aba' e a solicitação continua open", ...)
it("4. fora de enviado recusa 'A edição não está enviada.'; a solicitação de outra edição recusa 'O pedido não é desta edição.'", ...)
it("5. sem itens do estoque (só coleta): confirmada na transação própria, com o recibo op_evento_confirm_ e o separar_ate da véspera do evento", ...)
it("6. a aprovação feita em Pedidos (decideCustomerRequestTransaction sem opção) confirma a edição com o separar até padrão; repetida, não grava de novo", ...)
it("7. a solicitação sem event_edition_id aprova como sempre: sem edição, sem evento evento.*", ...)
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd C:\DEV\Dute\functions\wms; npm run build:test; firebase emulators:exec --project demo-dute-operations --only firestore,storage,auth "node --test lib/domain/eventos/confirmacao.integration.test.js"`
Expected: FAIL (módulo não existe).

- [ ] **Step 3: Implement `confirmacao.ts`, the option and the hook in `decideCustomerRequestTransaction`, and register the test**

A leitura da edição fica entre a leitura da solicitação e a primeira
escrita (o Firestore recusa ler depois de escrever); o `digest` e o recibo,
inline como `count-rounds.ts` (354, 435–446); `actorRef` e `ActorRef`
importados de `./edicao-gravacao.js` (parte 2), sem cópia local.

- [ ] **Step 4: Run tests to verify they pass**

Run: o comando do passo 2 e, no mesmo `emulators:exec`,
`node --test lib/customer-request.integration.test.js lib/domain/pick-progress.integration.test.js`.
Expected: PASS nos casos 1 a 7; a decisão sem edição continua igual.

- [ ] **Step 5: Commit**

```bash
git add functions/wms/src/domain/eventos/confirmacao.ts functions/wms/src/domain/eventos/confirmacao.integration.test.ts functions/wms/src/domain/operations.ts functions/wms/package.json
git commit -m "feat(wms): a confirmação da edição do evento, com o separar até e a aprovação do pedido"
```

### Task 2: os ganchos do pedido: recusa, packing concluído, entrega e cancelamento

**Files:**
- Modify: `functions/wms/src/domain/eventos/confirmacao.ts`
- Modify: `functions/wms/src/domain/operations.ts` (`decideCustomerRequestTransaction`: a recusa e o cancelamento antes do `transaction.update(requestRef, …)` da decisão, 6696–6712; `advanceWarehouseTaskTransaction`, 7378–9754: a leitura depois do `orderRow`, 7522–7533, o packing concluído junto dos `packages` e `package_items`, 9168–9262, a entrega depois do `orders` `ENTREGUE`, 9529–9535; `cancelWarehouseOrderTransaction`, 6771–7310: a leitura depois do pedido, 6794–6798, o gancho antes do `status: "CANCELADO"`, 7151–7159)
- Modify: `functions/wms/src/domain/eventos/envio.ts` (`cancelarEdicaoComSolicitacao`, parte 6: a rota idempotente e a da coordenação) e `functions/wms/src/domain/eventos/edicao-gravacao.ts` (`cancelEventEditionTransaction`, parte 2: `confirmado` e `separado` sem pedido)
- Test: `functions/wms/src/domain/eventos/confirmacao.integration.test.ts` (casos 8 a 16); `functions/wms/src/domain/eventos/envio.integration.test.ts` (parte 6: os casos 2 e 10 mudam pela leitura e pelo gancho da aprovação de T1, e o 9, pelo gancho da decisão desta tarefa)

**Interfaces:**
- Consumes: T1; `cancelWarehouseOrderTransaction`, `advanceWarehouseTaskTransaction` (`../operations.js`); `completeOrderSeparation` (`../pick-progress.js`, 1152); `cancelarEdicaoComSolicitacao(db, input, actor)` (`./envio.js`, parte 6: hoje decide `cancel` ou `reject` numa transação e cancela a edição noutra); em `envio.integration.test.ts` (parte 6), a edição dos casos 3 a 10 (`saveEventEditionTransaction` e o envio por `sendEventEditionTransaction` com `criarSolicitacaoDaEdicao(db, cristiane)`), que o caso 2 passa a usar; `cancelEventEditionTransaction`, `CancelarEdicao` (parte 2); no caso 16, `saveEventEditionTransaction` com `patch: { separar_ate }` como a parte 2 o deixa (`separar_ate` em `ConteudoDaEdicaoSchema`; `camposDoPatchPermitidos` o dá a owner, admin e interno em `confirmado` e `separado`; `problemaDoPatch` o recusa em `rascunho` e `enviado` com "O separar até nasce na confirmação"), sem redefinir o schema; `LOCAL_DO_CANCELADO`.
- Produces:
  - `cancelarEdicaoPeloPedido(transaction, db, edicao: EdicaoDoPedido, motivo: string | null, actor, occurredAt): OperationalEventSummary | null` — já `cancelado` ou `fechado`: null, nada grava; `podeTransitar(status, "cancelado")` falso: `failed-precondition` "Os itens já saíram: registre o retorno e feche a edição."; senão `status: "cancelado"`, `cancelada_em`, `cancelada_por` (`actorRef`), `cancelamento_motivo`, `pedido.cancelado_em: occurredAt`, `edicao + 1`; evento `edicao_cancelada { edition_id, status_anterior }`.
  - `type VolumeDaEdicao = { numero: number; unidades: number; peso_kg: number | null; itens: Array<{ client_item_code: string | null; product_name: string; size: string | null; quantidade: number }> }`; `volumesDaEdicao(view: EdicaoView, packages: Array<{ id: string; volume_number: number; packed_units: number; weight_kg?: number | null }>, packageItems: Array<{ package_id: string; sku_code: string; client_item_code?: string | null; product_name: string; qty_packed: number }>): { volumes: VolumeDaEdicao[]; foiPorSku: Map<string, number> }` — puro; `size` vem do item da edição com o mesmo `sku_code`; os volumes na ordem do número.
  - `separarEdicaoNoPacking(transaction, db, edicao, dados: { order_id: string; lacre: string | null; volumes: VolumeDaEdicao[]; foiPorSku: Map<string, number> }, actor, occurredAt): OperationalEventSummary` — `podeTransitar(status, "separado")` ou `failed-precondition` "A edição do evento está <ROTULO_DO_STATUS> e não recebe o pedido."; grava `status: "separado"`, `pedido.separado_em`, `pedido.lacre`, `pedido.volumes_total`, `pedido.volumes`, `itens[].foi` (0 no SKU sem volume), `edicao + 1`; evento `edicao_separada { edition_id, order_id, volumes, pecas }`.
  - `entregarEdicaoNaExpedicao(transaction, db, edicao, dados: { order_id: string; comprovante: string | null }, actor, occurredAt): OperationalEventSummary` — `podeTransitar(status, "no_evento")` (de `separado` e de `confirmado`) ou a mesma recusa; grava `status: "no_evento"`, `pedido.entregue_em: occurredAt`, `pedido.entregue_por` (`actorRef`), `pedido.comprovante` e, só quando o momento `entrega_no_local` tem `feito` null, `feito: { inicio: occurredAt, fim: null, observacao: null, origem: "pedido", registrado_por, registrado_em, corrigido_em: null }`; evento `edicao_no_evento { edition_id, order_id, entregue_em }`.
  - Em `operations.ts`: na decisão, com `releasesRequest` (`reject` e `cancel`) e `edicaoDoEvento`, `cancelarEdicaoPeloPedido(…, input.reason ?? null, …)` antes do `transaction.update(requestRef, …)`; no avanço, `const edicaoDoEvento = await lerEdicaoDoPedido(transaction, db, orderRow?.data.event_edition_id, customerCode)` logo depois do `orderRow`, os dados de `volumesDaEdicao` recolhidos nos laços que criam `packages` (9168) e `package_items` (9245), `separarEdicaoNoPacking(…, { order_id: orderId, lacre: sealCode || null, …volumesDaEdicao(…) }, …)` em `packing` → `completed` e `entregarEdicaoNaExpedicao(…, { order_id: orderId, comprovante: proofReference || null }, …)` em `shipping` → `delivered`, depois do `ENTREGUE`; os eventos em `events`. No cancelamento, `lerEdicaoDoPedido(transaction, db, order.event_edition_id, customerCode)` depois do pedido lido e `cancelarEdicaoPeloPedido(…, input.reason, …)` antes do `status: "CANCELADO"`.
  - Em `envio.ts`, `cancelarEdicaoComSolicitacao` passa a rotear pela edição lida. Primeiro, a rota idempotente: a edição já em `cancelado` com `pedido.cancelado_em` gravado devolve `{ id, resultado: "cancelada" }` sem gravar nada (a repetição de um cancelamento com pedido e o cancelamento que o gancho já fez, pelo portal ou por Pedidos, caem aqui, porque o recibo deles é o da decisão ou o do pedido, não um `op_evento_cancel_`; sem pedido, a edição cancelada segue para `cancelEventEditionTransaction`, que devolve o próprio recibo). Depois, a coordenação (owner, admin, interno) precisa de `motivo` (`invalid-argument` "Informe o motivo", antes de qualquer escrita); em `enviado` com a solicitação `open`, a decisão (`cancel` do cliente, `reject` da coordenação) é o ato inteiro, porque o gancho de T2 cancela a edição dentro dela, e `cancelEventEditionTransaction` só roda quando a solicitação já estava `cancelled` ou `rejected`; em `confirmado` ou `separado` com `pedido.order_id`, só a coordenação (o cliente recebe `failed-precondition` "Só a coordenação cancela uma edição confirmada.", sem gravar), por `cancelWarehouseOrderTransaction(db, { order_id, reason: motivo, idempotency_key: \`evento:cancel:${idempotency_key}\` }, actor)` (o gancho grava a edição), devolvendo `{ id, resultado: "cancelada" }`; sem pedido, `cancelEventEditionTransaction`, que passa a aceitar `confirmado` e `separado` para a coordenação (o cliente continua recusado: "Só a coordenação cancela uma edição confirmada."). Em `envio.integration.test.ts`, os casos 7 e 8 continuam verdes (a edição acaba igual; se algum afirmar o recibo `op_evento_cancel_` no caminho da solicitação `open`, troque pelo recibo da decisão) e os casos 2, 9 e 10 mudam (passo 1).

- [ ] **Step 1: Write the failing tests**

```ts
it("8. a recusa em Pedidos cancela a edição enviada com o motivo; evento edicao_cancelada { status_anterior: 'enviado' }", ...)
it("9. o packing concluído pela bancada (completeOrderSeparation, dois volumes, L-0101) deixa a edição separada: separado_em, lacre, volumes_total 2, volumes[] com numero, unidades e itens (código, nome, tamanho, quantidade), foi por item (POLO 5, BONE 4); evento edicao_separada { volumes: 2, pecas: 9 }", ...)
it("10. o packing concluído pelo avanço genérico (volume único) escreve a mesma edição, com um volume", ...)
it("11. a entrega (dispatched e delivered) deixa a edição no evento: entregue_em, entregue_por, comprovante e o feito de entrega_no_local com origem pedido; evento edicao_no_evento", ...)
it("12. a entrega com entrega_no_local já registrado à mão não muda o feito; grava só o pedido", ...)
it("13. o cancelamento do pedido pela coordenação (cancelWarehouseOrderTransaction) cancela a edição separada com o motivo, e o separado volta à EXPEDICAO", ...)
it("14. cancelarEdicaoComSolicitacao pela coordenação em confirmado cancela o pedido e a edição numa transação; sem motivo recusa 'Informe o motivo' sem gravar; a mesma chave devolve o mesmo pela rota idempotente, sem gravar de novo", ...)
it("15. o cancelamento do pedido cuja edição já está cancelada não grava de novo; o pedido sem event_edition_id separa, entrega e cancela como sempre, sem evento evento.*", ...)
it("16. a coordenação muda o separar até em confirmado e em separado; o cliente não: o patch de saveEventEditionTransaction com separar_ate, depois da confirmação e depois do packing, grava a data na raiz da edição; o do cliente em confirmado recusa 'A edição não aceita mudança neste status' e a data fica", ...)
```

Para o caso 12 grave o `feito` do momento direto no documento, no `before`
do caso (o registro à mão é da parte 8). Separar e concluir como em
`pick-progress.integration.test.ts` (`separar`, `concluir`, `avancar`,
113–140); a entrega com `shipping:ship_<orderId>` de `ready_to_dispatch` a
`dispatched` e `delivered`, com `operation: { proof_reference: "Recebido por Ana" }`.

Em `envio.integration.test.ts` (parte 6), três casos passam a esperar o que
a leitura e os ganchos fazem (o 2 mantém o título):

```ts
it("2. a aprovação copia o id ao pedido e ao acompanhamento; o pedido comum fica sem o campo", ...)
// a edição nasce antes da aprovação, como nos casos 3 a 10: saveEventEditionTransaction e sendEventEditionTransaction com criarSolicitacaoDaEdicao(db, cristiane)
// (a solicitação com event_edition_id sem documento recusaria "Edição não encontrada."); approve pelo manoel da solicitação do envio e da comum:
// orders/{order_id}.event_edition_id e client_order_tracking/{order_id}.event_edition_id === o id da edição; no pedido comum, "event_edition_id" in data === false nos dois
it("9. o cancelamento em Portal › Pedidos já cancela a edição, e cancelarEdicaoComSolicitacao resolve 'cancelada' sem gravar", ...)
// depois do decideCustomerRequestTransaction de cancel (como cancelCustomerOrder): a edição "cancelado", com pedido.cancelado_em (o gancho);
// a chamada seguinte resolve "cancelada" pela rota idempotente: o contador edicao não muda e não nasce segundo evento.edicao_cancelada
it("10. a aprovação em Pedidos confirma a edição, e a cliente não a cancela", ...)
// approve pelo manoel: a edição "confirmado" (o gancho de T1); a cristiane recebe failed-precondition "Só a coordenação cancela uma edição confirmada."
// e a edição continua "confirmado"
```

- [ ] **Step 2: Run tests to verify they fail**

Run: o `emulators:exec` do T1, com `lib/domain/eventos/envio.integration.test.js` no mesmo `node --test`. Expected: FAIL nos casos 8 a 16 (no 16, sem o gancho do packing a edição não chega a `separado`) e no 9 de `envio.integration` (sem o gancho da decisão, a edição continua `enviado` depois do cancelamento pelo portal); os casos 2 e 10 novos de `envio.integration` já passam, porque dependem só de T1.

- [ ] **Step 3: Implement the hooks, the three call sites, the idempotent route and the coordination route**

- [ ] **Step 4: Run the integration list once**

Run: `cd C:\DEV\Dute; npm --prefix functions/wms run test:integration`
Expected: PASS, inclusive `order-cancel`, `order-delivery`, `pick-progress`,
`customer-request`, `billing-callables`, `envio.integration` (com os casos
2, 9 e 10 mudados no passo 1, pela leitura e pelos ganchos desta parte; os
outros, iguais) e `edicao.integration` (o caso 10 da parte 2 continua: o
cliente não cancela a confirmada).

- [ ] **Step 5: Commit**

```bash
git add functions/wms/src/domain/eventos/confirmacao.ts functions/wms/src/domain/eventos/confirmacao.integration.test.ts functions/wms/src/domain/eventos/envio.ts functions/wms/src/domain/eventos/envio.integration.test.ts functions/wms/src/domain/eventos/edicao-gravacao.ts functions/wms/src/domain/operations.ts
git commit -m "feat(wms): a edição do evento anda com o pedido: separada, no evento e cancelada pelos ganchos"
```

### Task 3: a callable `confirmEventEdition`, a matriz e o wrapper

**Files:**
- Modify: `functions/wms/src/index.ts` (uma linha no bloco `// Eventos`, depois das sete callables das partes 2 e 3, logo após `attachEventPhoto`; o bloco começa depois de `archiveClientEventTemplate`, 7246–7253)
- Modify: `functions/wms/src/callables-papeis.integration.test.ts` (uma linha na `MATRIZ`, 82–315)
- Modify: `artifacts/app/src/lib/wms/eventos.ts` (`CALLABLES_DOS_EVENTOS` e o wrapper), `artifacts/app/src/lib/eventos/tipos.ts` (os tipos)
- Test: `artifacts/app/src/lib/wms/eventos.test.ts` (um `it` novo)

**Interfaces:**
- Consumes: `getProfile` (1383), `requireOperationsCoordinator` (1488–1495), `PROJECT_ID`, `assertEventosLiberado` (parte 1), `entradaDe` (parte 2), T1; `COORDENACAO` e `SO_COORDENACAO` da matriz (46, 56); `functionsDoApp`, `firebaseApp`, `semCamposVazios`, `erroDaCallable` como em `lib/wms/mover-caixa.ts`.
- Produces: `export const confirmEventEdition = onCall(async (request) => { const profile = await getProfile(request); requireOperationsCoordinator(profile); assertEventosLiberado(PROJECT_ID); return confirmEventEditionTransaction(db, entradaDe(ConfirmarEdicaoSchema, request.data ?? {}), profile); });` e, na `MATRIZ`, `confirmEventEdition: { passam: COORDENACAO, recusa: SO_COORDENACAO }`.
- Produces (app): `CALLABLES_DOS_EVENTOS` ganha `"confirmEventEdition"`; `type ConfirmarEdicao = { id: string; expected_edicao: number; separar_ate?: string | null; idempotency_key: string }`; `type ResultadoDaConfirmacao = { id: string; status: "confirmado"; separar_ate: string | null; order_id: string | null; order_number: string | null; edition: EdicaoView }`; `confirmarEdicao(entrada: ConfirmarEdicao): Promise<ResultadoDaConfirmacao>`.

- [ ] **Step 1: Write the failing test**

Em `eventos.test.ts`: `confirmarEdicao({ id: "ced_1", expected_edicao: 3, separar_ate: null, idempotency_key: "k-1" })` chama `httpsCallable(…, "confirmEventEdition")` com `separar_ate: null` mantido (o null é de propósito: `separar_ate` está na lista dos `null` aceitos, nas Global Constraints do índice) e nenhuma chave `undefined`; o `HttpsError` vira `erroDaCallable`; `CALLABLES_DOS_EVENTOS` contém `confirmEventEdition`. A linha da matriz e o `it` de `platform-lists.test.ts` da parte 2 (toda callable da lista numa linha do `index.ts` com `assertEventosLiberado(PROJECT_ID)`) cobrem o servidor.

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd C:\DEV\Dute\artifacts\app; npx vitest run src/lib/wms/eventos.test.ts src/lib/platform-lists.test.ts` e
`cd C:\DEV\Dute\functions\wms; npm run build:test; firebase emulators:exec --project demo-dute-operations --only firestore,storage,auth "node --test lib/callables-papeis.integration.test.js"`
Expected: FAIL (a lista tem o nome e o `index.ts` não tem a callable; a matriz tem a linha sem callable).

- [ ] **Step 3: Implement the callable, the matrix line, the types and the wrapper**

- [ ] **Step 4: Run tests to verify they pass**

Run: os do passo 2, mais `node --test lib/callables-auth.integration.test.js` no mesmo `emulators:exec` (a callable entra sozinha na descoberta) e `cd C:\DEV\Dute; corepack pnpm run typecheck`. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add functions/wms/src/index.ts functions/wms/src/callables-papeis.integration.test.ts artifacts/app/src/lib/wms/eventos.ts artifacts/app/src/lib/wms/eventos.test.ts artifacts/app/src/lib/eventos/tipos.ts
git commit -m "feat(wms): a callable confirmEventEdition, da coordenação, e o wrapper do app"
```

### Task 4: a agenda `/eventos` (v3), de todos os clientes

**Files:**
- Create: `artifacts/app/src/lib/eventos/agenda.ts`, `artifacts/app/src/features/eventos/confirmar-edicao-dialogo.tsx`, `artifacts/app/src/pages/eventos.tsx`, `artifacts/app/src/pages/eventos-view.tsx`
- Test: `artifacts/app/src/lib/eventos/agenda.test.ts`, `artifacts/app/src/features/eventos/confirmar-edicao-dialogo.test.tsx`, `artifacts/app/src/pages/eventos-view.test.tsx`, `artifacts/app/src/pages/eventos.test.tsx`

**Interfaces:**
- Consumes: `useLeitura(chave, consulta, mapear)` (`lib/operacao/leitura.ts`, 408–418; precedente `pages/pedidos.tsx`, 292–298); `QueueGroup` (`title`, `hint`, `count`, `empty`, `carregando`), `QueueRow` (`icon`, `tone`, `title`, `badge`, `meta`, `detail`, `age`, `actions`), `LinhaDaFila` (`components/ui/queue-list.tsx`); `Segmented`, `PageHeader` (`title`, `description`), `BotaoDeAcao`/`EstadoDaAcao`, `Dialog*`, `Input`, `Label`, `Button`, `CarregandoNaRegiao`, `FalhaNaLeitura`; `useToast`, `useTentativaDaEscrita`, `avisoDoErroDaEscrita`, `desfechoDoErro`; `useActiveCustomer().options` (`{ code, name }`), `useAppUser`; `confirmarEdicao` (T3); `EdicaoView`, `StatusDaEdicao` (`lib/eventos/tipos.ts`, parte 2); da parte 4, `edicaoDaLeitura` (`lib/eventos/leitura.ts`), `periodoDaEdicao`, `formatarDia`, `formatarInstante` (`lib/eventos/cronograma.ts`) e `resumoDosItens` (`lib/eventos/itens.ts`); `ROTULO_DO_STATUS`, `ROTULO_DO_MOMENTO` (`@workspace/dominio`, parte 1); `textosDaTela`, `textosForaDaLista`, `violacoesDeAcessibilidade`, `botaoPeloRotulo` (`src/test/`); os índices da parte 1 (`status` asc + `separar_ate` asc; `status` asc + `updated_at` desc).
- Produces (`lib/eventos/agenda.ts`):
  - `GRUPOS_DA_AGENDA = ["para_confirmar", "proximos", "rascunhos", "em_andamento", "para_fechar", "fechados"] as const`, `type GrupoDaAgenda`; `type FiltroDaAgenda = "proximos" | "em_andamento" | "para_fechar" | "fechados"`.
  - `consultaDaAgenda(db: Firestore, grupo: GrupoDaAgenda): Query<DocumentData>` — `para_confirmar`: `where("status", "==", "enviado"), orderBy("updated_at", "desc")`; `proximos`: `where("status", "in", ["confirmado", "separado"]), orderBy("separar_ate", "asc")`; `rascunhos`, `em_andamento` e `para_fechar`: `status ==` `rascunho`, `no_evento` e `retornado`, `updated_at desc`; `fechados`: `where("status", "in", ["fechado", "cancelado"]), orderBy("updated_at", "desc"), limit(50)`.
  - `momentosDaLinha(view: EdicaoView): string` — "Montagem 28/01 10:00 · Desmontagem 29/01 20:00" (os previstos que houver, por `formatarDia`; sem os dois, "Evento 28/01 10:00"; o previsto com `MomentoView.previsto.hora` null mostra só o dia, "Montagem 28/01 · Desmontagem 29/01 20:00" e "Evento 28/01": a hora só é obrigatória na entrega no local, no envio e nas mudanças depois dele, decisão 12 da spec); em `no_evento`, "Evento começou 25/11 08:00" (`formatarInstante` do `feito.inicio` de `evento`, ou do de `entrega_no_local`); em `retornado`, "Retornou 19/11 10:20" (`retorno.chegou_em`).
  - `resumoDaLinha(view): string` — "PED-0007 · 100 itens · 2.000 peças · coleta no cliente 2.190" (o `pedido.order_number` quando há, `resumoDosItens(itens)`, a coleta só com `coleta.quantidade > 0`); em `rascunho`, "Edição 2027 a partir de 2026 · 18 itens · ainda sem envio" (sem `origem_edicao_id`, "Edição 2027 · 18 itens · ainda sem envio"); em `no_evento`, "9 itens · 22 peças · 4 fotos"; em `retornado`, "7 itens · voltaram 7" (a soma de `itens[].voltou`).
  - `diaCurto(data: string): string` → "Ter 26/01" (o dia da semana pt-BR abreviado, sem o ponto, inicial maiúscula); `vesperaDe(data: string): string` (a conta do servidor); `prazoDaLinha(view, hoje: Date): string | null` — `confirmado`/`separado`: "Separar até Ter 26/01"; `no_evento`: "Desmontagem hoje 18:00" quando a `data` prevista de `desmontagem` é `hoje`, senão "Desmontagem 29/01 20:00" (com o `previsto.hora` null, só o dia: "Desmontagem hoje" e "Desmontagem 29/01"); os outros, null (o que falta em `retornado` entra na parte 10, com o preço).
  - `legendaDoGrupo(grupo: GrupoDaAgenda, n: number): string` — "1 edição enviada pelo cliente" / "N edições enviadas pelo cliente"; "1 edição confirmada ou em rascunho" / "N edições confirmadas ou em rascunho"; "1 edição no evento" / "N edições no evento"; "1 edição retornada" / "N edições retornadas"; "1 edição fechada ou cancelada" / "N edições fechadas ou canceladas".
  - `CONFIRMA_EDICAO_ROLES = ["owner", "admin", "interno"] as const`; `podeConfirmar(role: string | null | undefined): boolean`.
  - `type LinhaDaAgenda = { id: string; evento: string; label: string; cliente: string; local: string; datas: string; momentos: string; status: StatusDaEdicao; selo: string; resumo: string; prazo: string | null; pedidoId: string | null; orderId: string | null; expectedEdicao: number; separarAtePadrao: string | null }`; `linhaDaAgenda(view: EdicaoView, nomeDoCliente: string, hoje: Date): LinhaDaAgenda` — `datas` é `periodoDaEdicao(cronograma) ?? ""`; `selo` é `ROTULO_DO_STATUS[status]`, menos em `rascunho`: "Rascunho do cliente"; `cliente` é o nome do cadastro, ou o `customer_code`; `label` é `view.label` (a linha da agenda não o mostra, como na prancha; o diálogo da adoção da parte 13 o lê); `pedidoId` é `view.pedido?.request_id ?? null` (a solicitação é a raiz do pedido: a parte 13 só adota na linha enviada sem ela) e `orderId` é `view.pedido?.order_id ?? null` (o pedido aprovado, o do "Ver pedido").
  - `type HomeEventEdition = { id: string; event_name: string; label: string; customer_code: string; status: StatusDaEdicao }`; `edicoesEnviadas(): Promise<HomeEventEdition[]>` — `getDocs(consultaDaAgenda(firestore, "para_confirmar"))`, cada documento por `edicaoDaLeitura(doc.id, doc.data())` (o que volta `null` sai) e a view em `{ id, event_name, label, customer_code, status }`, para o Início (T5); as partes 9 e 10 leem os status delas na mesma forma.
- Produces (`features/eventos/confirmar-edicao-dialogo.tsx`): `ConfirmarEdicaoDialogo({ linha, separarAte, onSepararAte, estado, erro, onConfirmar, onFechar }: { linha: LinhaDaAgenda; separarAte: string; onSepararAte: (valor: string) => void; estado: EstadoDaAcao; erro: string | null; onConfirmar: () => void; onFechar: () => void })` — "Confirmar a edição", "<evento> · <cliente>", "Separar até" (`<input type="date">`, começa em `separarAtePadrao`), "Confirmar" (`BotaoDeAcao`, andamento "Confirmando…") e "Voltar"; não fecha em `andamento`; a recusa do servidor fica nele (a parte 10 põe o preço e o rótulo "Confirmar e fechar preço" aqui).
- Produces (`pages/eventos-view.tsx`): `EventosView({ filtro, onFiltro, contagens, grupos, podeConfirmar, confirmacao, onConfirmar })`, com `grupos: Record<GrupoDaAgenda, { linhas: LinhaDaAgenda[]; carregando: boolean; erro: boolean; tentar: () => void }>` e `confirmacao: Parameters<typeof ConfirmarEdicaoDialogo>[0] | null`. Sempre "Para confirmar" e, pelo filtro, "Próximos" (as confirmadas e separadas, e os rascunhos como linha só de leitura), "Em andamento", "Para fechar" ou "Fechados". A linha: o evento, "<cliente> · <local>", as datas e os momentos, o selo, o resumo e o prazo; a ação de "Para confirmar" é "Confirmar" (só com `podeConfirmar`); as outras linhas com `orderId` têm "Ver pedido" (`/pedidos`); o rascunho não tem ação (o link de cada linha para a ficha entra na parte 8).
- Produces (`pages/eventos.tsx`): `export default function PaginaEventos()` — seis `useLeitura` (chave `eventos:<grupo>`, `consultaDaAgenda`, `edicaoDaLeitura`), as linhas por `linhaDaAgenda` com `useActiveCustomer().options`, o filtro em estado (padrão `proximos`), o diálogo com `useTentativaDaEscrita` (a chave repete depois de um resultado incerto, `desfechoDoErro`), `confirmarEdicao({ id, expected_edicao, separar_ate, idempotency_key })` sem campo vazio, o toast "Edição confirmada." no sucesso (a linha sai de "Para confirmar" pela leitura ao vivo) e `avisoDoErroDaEscrita` no resto.

- [ ] **Step 1: Write the failing tests**

`agenda.test.ts` (vitest, puro): `momentosDaLinha` e `resumoDaLinha` nos
cinco status da prancha; o previsto sem hora, `previsto.hora` null, mostra
só o dia (em cópias do dado, que continua com a hora em todos os
momentos): `momentosDaLinha` com a montagem sem hora →
"Montagem 28/01 · Desmontagem 29/01 20:00" e, só com o evento, sem hora →
"Evento 28/01"; `prazoDaLinha` em `no_evento` com a desmontagem de 29/01
sem hora → "Desmontagem hoje" com `hoje` em 29/01 e "Desmontagem 29/01" na
véspera;
`prazoDaLinha` com `separar_ate` "2027-01-26" →
"Separar até Ter 26/01" e "2027-03-08" → "Separar até Seg 08/03";
`vesperaDe("2027-01-28")` → "2027-01-27" e `vesperaDe("2027-03-01")` →
"2027-02-28"; `legendaDoGrupo` no singular e no plural; `podeConfirmar` para
os sete papéis do WMS; `linhaDaAgenda` na linha enviada com solicitação
(`pedidoId` é o `request_id`, `orderId` null, `label` "2027", o
`view.label`) e sem ela, só com coleta (os dois null), e na confirmada
(`orderId` é o `order_id`); e a trava dos
índices: lê `firestore.indexes.json` e
exige em `client_event_editions` os índices `status ASCENDING, separar_ate ASCENDING`
e `status ASCENDING, updated_at DESCENDING`, os que `consultaDaAgenda` pede
(a leitura é direta, fora de `cloud-api.ts`: `CONSULTAS_DAS_TELAS` não a vê).

`confirmar-edicao-dialogo.test.tsx` e `eventos-view.test.tsx`
(`renderToStaticMarkup` em `<Router ssrPath="/eventos">`, no molde de
`estoque-mapa-mover-view.test.tsx`, com as camadas do `BotaoDeAcao`
"Confirmando…" e "Conferir"), as cinco linhas da prancha como `LinhaDaAgenda`:

```ts
it("a agenda cheia: só rótulos, dados e ações, e passa no axe", async () => {
  expect(foraDaLista(html, [
    "Eventos", "As edições dos clientes, da mais próxima à mais distante, e o que a Armazenagem faz antes de cada uma.",
    "Próximos", "Em andamento", "Para fechar", "Fechados", /^\d+$/,
    "Para confirmar", "1 edição enviada pelo cliente",
    "B2B Conference DEMO-Banco Cerrado", "BTG Pactual · Hotel Unique", "28 e 29/01/2027", "Montagem 28/01 10:00 · Desmontagem 29/01 20:00", "Enviado",
    "PED-0007 · 100 itens · 2.000 peças · coleta no cliente 2.190", "Separar até Ter 26/01", "Confirmar",
    "2 edições confirmadas ou em rascunho",
    "Convenção regional", "DEMO-Banco Aurora · Centro de convenções Rebouças", "12/03/2027", "Montagem 11/03 14:00", "Confirmado", "PED-0009 · 14 itens · 38 peças", "Separar até Seg 08/03", "Ver pedido",
    "Feira de Investimentos", "BTG Pactual · Expo Center Norte", "14 a 16/05/2027", "Montagem 13/05 08:00", "Rascunho do cliente", "Edição 2027 a partir de 2026 · 18 itens · ainda sem envio",
  ])).toEqual([]);
  expect(await violacoesDeAcessibilidade(html)).toEqual([]);
});
it("Em andamento e Para fechar: as linhas da prancha", ...)
// "1 edição no evento", "Workshop de líderes", "BTG Pactual · Grand Hyatt", "24 e 25/11/2026", "Evento começou 25/11 08:00", "No evento", "9 itens · 22 peças · 4 fotos", "Desmontagem hoje 18:00";
// "1 edição retornada", "Encontro de parceiros", "BTG Pactual · Hotel Tivoli", "18/11/2026", "Retornou 19/11 10:20", "Retornado", "7 itens · voltaram 7"
it("sem podeConfirmar (o wms) a linha enviada não tem Confirmar; o rascunho não tem ação", ...)
it("o diálogo: Confirmar a edição, Separar até com a véspera, Confirmar e Voltar; a recusa do servidor fica nele; em andamento não fecha", ...)
it("vazios, carregando e falha: 'Nenhuma edição enviada pelo cliente.', 'Carregando as edições…', 'Não foi possível carregar as edições.' e 'Tentar de novo'", ...)
```

`eventos.test.tsx` (jsdom, no molde de `estoque-mapa-mover.test.tsx`):
`vi.mock("@/lib/operacao/leitura")` devolvendo as edições por chave,
`vi.mock("@/lib/wms/eventos")` com `confirmarEdicao`, `useActiveCustomer`
com `options: [{ code: "BTG Pactual", name: "BTG Pactual" }]`, `useAppUser`
com o papel em `chamadas.papel.atual`. Casos: o "Confirmar" da linha abre o
diálogo com "Separar até" em "2027-01-27"; "Confirmar" chama
`confirmarEdicao` com `{ id: "ced_1", expected_edicao: 3, separar_ate: "2027-01-27", idempotency_key: expect.any(String) }`
e nenhuma chave `undefined`; a recusa "A edição não está enviada." fica no
diálogo e o botão volta a "Confirmar"; depois de um resultado incerto a
segunda tentativa leva a mesma chave; o papel `wms` não vê "Confirmar".

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd C:\DEV\Dute\artifacts\app; npx vitest run src/lib/eventos/agenda.test.ts src/features/eventos/confirmar-edicao-dialogo.test.tsx src/pages/eventos-view.test.tsx src/pages/eventos.test.tsx`
Expected: FAIL (módulos não existem).

- [ ] **Step 3: Implement `agenda.ts`, the dialog, the view and the page**

A cor dos selos pela escala da v3 (`theme-colors.test.ts` trava cor fixa);
a tela não lê o cliente ativo: a agenda mostra todos, como Pedidos.

- [ ] **Step 4: Run tests to verify they pass**

Run: o comando do passo 2, mais `npx vitest run src/lib/theme-colors.test.ts src/lib/carregando/trava.test.ts src/lib/customer-literals.test.ts` e `cd C:\DEV\Dute; corepack pnpm run typecheck`.
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add artifacts/app/src/lib/eventos/agenda.ts artifacts/app/src/lib/eventos/agenda.test.ts artifacts/app/src/features/eventos/confirmar-edicao-dialogo.tsx artifacts/app/src/features/eventos/confirmar-edicao-dialogo.test.tsx artifacts/app/src/pages/eventos.tsx artifacts/app/src/pages/eventos-view.tsx artifacts/app/src/pages/eventos-view.test.tsx artifacts/app/src/pages/eventos.test.tsx
git commit -m "feat(app): a agenda dos eventos da Armazenagem, de todos os clientes, com o Confirmar"
```

### Task 5: "Evento para confirmar" no Início da Armazenagem

**Files:**
- Modify: `artifacts/app/src/lib/home-inbox.ts` (o parâmetro de `buildHomeInbox`, 100–118; o item depois de `triage`, 158–168)
- Modify: `artifacts/app/src/lib/inicio-do-wms.ts` (`ICONE_DO_ITEM`, 11–20)
- Modify: `artifacts/app/src/lib/use-inicio-do-wms.ts` (a leitura ao lado das outras, 57–90; `falhas`, `reler`, `carregando`, `relendo`, `falhaSoNaReleitura`, 109–147)
- Test: `artifacts/app/src/lib/home-inbox.test.ts`, `artifacts/app/src/pages/home-view.test.tsx` (o ícone, 141–145), `artifacts/app/src/lib/eventos/agenda.inicio.test.ts` (novo: `edicoesEnviadas` com o `getDocs` simulado)

**Interfaces:**
- Consumes: `plural`, `listPreview`, `canAccessModule` (`home-inbox.ts`); `EVENTOS_LIBERADO` (parte 1); `HomeEventEdition` (com `status`), `edicoesEnviadas` (cada documento por `edicaoDaLeitura`, da parte 4), `CONFIRMA_EDICAO_ROLES` (T4); `useLeituraComFalha`, `relerDoZero`; o molde do `getDocs` simulado em `lib/comercial/inicio.sem-rede.test.ts` (`vi.mock("../firebase")` e `vi.mock("firebase/firestore")` com o original).
- Produces: `buildHomeInbox({ …, eventEditions?: HomeEventEdition[] })` acrescenta, depois de `triage`, só quando `role` está em `CONFIRMA_EDICAO_ROLES` e só com as edições de `status === "enviado"` (quando há alguma), `{ id: "event-editions", tone: "attention", title: "1 evento para confirmar" | "N eventos para confirmar", detail: listPreview(["<nome> · <cliente>", …], 2), href: "/eventos", actionLabel: "Confirmar" }`; `ICONE_DO_ITEM["event-editions"] = CalendarDays`; em `useInicioDoWms`, `seesEventos = ligado && EVENTOS_LIBERADO && canAccessModule(role, [...CONFIRMA_EDICAO_ROLES])` e `useQuery({ queryKey: ["eventos", "para-confirmar"], queryFn: edicoesEnviadas, enabled: seesEventos, refetchInterval: 60_000, refetchOnWindowFocus: false })`; a leitura entra em `carregando`, `relendo`, `falhaSoNaReleitura`, `reler` (a chave) e `falhas` ("eventos"), e fica fora de `leiturasDaApi` (lê o Firestore direto, como as anotações). As partes 9 e 10 só concatenam as leituras delas (`edicoesNoEvento`, `edicoesRetornadas`) à mesma `eventEditions`; o filtro por `status` deste item já as deixa de fora.

- [ ] **Step 1: Write the failing tests**

```ts
it("a edição enviada vira 'Evento para confirmar' para a coordenação, leva a /eventos e não aparece para o wms; a de outro status não conta", () => {
  const edicao = { id: "ced_1", event_name: "B2B Conference DEMO-Banco Cerrado", label: "2027", customer_code: "BTG Pactual", status: "enviado" as const };
  expect(buildHomeInbox({ role: "admin", eventEditions: [edicao] }).items).toContainEqual({ id: "event-editions", tone: "attention", title: "1 evento para confirmar", detail: "B2B Conference DEMO-Banco Cerrado · BTG Pactual", href: "/eventos", actionLabel: "Confirmar" });
  expect(buildHomeInbox({ role: "admin", eventEditions: [edicao, { ...edicao, id: "ced_2", event_name: "Convenção regional" }] }).items.find((item) => item.id === "event-editions")?.title).toBe("2 eventos para confirmar");
  expect(buildHomeInbox({ role: "wms", eventEditions: [edicao] }).items.map((item) => item.id)).not.toContain("event-editions");
  expect(buildHomeInbox({ role: "admin", eventEditions: [{ ...edicao, status: "no_evento" as const }] }).items.map((item) => item.id)).not.toContain("event-editions");
});
```

Em `home-view.test.tsx`: `itensDoInicioDoWms([{ ...ITENS[0], id: "event-editions" }])[0].icon.displayName` é `"CalendarDays"`.

Em `agenda.inicio.test.ts` (vitest), `vi.mock("../firebase", () => ({ firestore: {} }))`
e `vi.mock("firebase/firestore", …)` com o original, `collection`, `query`,
`where`, `orderBy` e `limit` neutros e `getDocs: lerDocs` (um `vi.fn()` de
`vi.hoisted`), como em `lib/comercial/inicio.sem-rede.test.ts`:

```ts
it("edicoesEnviadas lê cada documento pela edicaoDaLeitura: o Início recebe o status, e o documento sem status sai", async () => {
  lerDocs.mockResolvedValue({
    docs: [
      { id: "ced_1", data: () => ({ customer_code: "BTG Pactual", event_id: "cev_1", event_name: "B2B Conference DEMO-Banco Cerrado", label: "2027", status: "enviado", edicao: 3, updated_at: Timestamp.fromDate(new Date("2026-11-20T12:00:00Z")) }) },
      { id: "ced_x", data: () => ({ customer_code: "BTG Pactual", event_name: "Sem status", label: "2027" }) },
    ],
    metadata: { fromCache: false },
  });
  expect(await edicoesEnviadas()).toEqual([{ id: "ced_1", event_name: "B2B Conference DEMO-Banco Cerrado", label: "2027", customer_code: "BTG Pactual", status: "enviado" }]);
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd C:\DEV\Dute\artifacts\app; npx vitest run src/lib/home-inbox.test.ts src/pages/home-view.test.tsx src/lib/eventos/agenda.inicio.test.ts`
Expected: FAIL em `home-inbox.test.ts` e `home-view.test.tsx` (o item e o
ícone não existem); `agenda.inicio.test.ts` já passa com T4 e fica como a
trava de que o Início recebe o `status` (sem ele, o filtro do item tiraria
as enviadas do Início, e só os testes com dados simulados passariam).

- [ ] **Step 3: Implement the item, the icon and the reading**

- [ ] **Step 4: Run tests to verify they pass**

Run: o comando do passo 2, mais `npx vitest run src/pages/home.test.tsx src/pages/home.carregando.test.tsx`. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add artifacts/app/src/lib/home-inbox.ts artifacts/app/src/lib/home-inbox.test.ts artifacts/app/src/lib/inicio-do-wms.ts artifacts/app/src/lib/use-inicio-do-wms.ts artifacts/app/src/pages/home-view.test.tsx artifacts/app/src/lib/eventos/agenda.inicio.test.ts
git commit -m "feat(app): o evento para confirmar no Precisa de você da Armazenagem"
```

### Task 6: `TELAS_DO_WMS_NA_V3`, o menu, a rota e o título

**Files:**
- Modify: `artifacts/app/src/lib/wms-v3.ts` (a lista, 11–39) e `artifacts/app/src/lib/wms-v3.test.ts` (o array exato, 20–37)
- Modify: `artifacts/app/src/lib/modules.ts` (`AppModule.liberacao`, 216; o módulo `eventos` entre `inventory` e `billing`, ~380; `navigationForAmbiente`, 1113–1142; `getNavigationForProfileRole`, 1157–1172; a barra do celular: o `eventos` fica fora de `MOBILE_BAR_PRIORITY`, 1322–1331, e o laço de `getMobileNavigation` que completa a barra, 1348–1351, o pula (`FORA_DA_BARRA_DO_CELULAR`), com o comentário de `MobileNavigation`, 1310–1316: no celular, Eventos vai para "Mais" e a barra do operador não muda)
- Modify: `artifacts/app/src/App.tsx` (o `telaSobDemanda`, ~82; a rota depois de `/pedidos/romaneio`, 384)
- Test: `artifacts/app/src/lib/modules.test.ts` (`ROUTE_ACCESS`, 35–90; o `it.each` do menu, 279–311; um `it` novo do menu e outro no `describe("barra inferior do celular")`, 454–495), `artifacts/app/src/lib/document-title.test.ts`, `artifacts/app/src/lib/resumo-do-modulo.test.ts`

**Interfaces:**
- Consumes: `telaDoWmsNaV3`, `EVENTOS_LIBERADO` (parte 1), `appModule`, `navRoute`, `WMS_ROLES` (119), `CalendarDays` (já importado em `modules.ts`), `protectedRoute` (323–333) e o precedente `MEMORIA_LIBERADA ? [protectedRoute(…)] : []` (405); `contadoresDoMenu`; `MOBILE_BAR_PRIORITY` e `getMobileNavigation` (1322–1364; `modules.test.ts` já importa `getMobileNavigation`); a página de T4.
- Produces: `"/eventos"` ao fim de `TELAS_DO_WMS_NA_V3` ("Eventos, parte 7: a agenda da Armazenagem, tela nova já na v3"); `AppModule.liberacao` ganha `"eventos"`; `appModule({ id: "eventos", label: "Eventos", audience: "internal", icon: CalendarDays, roles: WMS_ROLES, liberacao: "eventos", routes: [navRoute({ id: "eventos-agenda", label: "Eventos", href: "/eventos", icon: CalendarDays, roles: WMS_ROLES })] })`; `navigationForAmbiente(…, eventos: boolean = EVENTOS_LIBERADO)` com `(module.liberacao !== "eventos" || eventos)`, e `getNavigationForProfileRole(role, operation, comercial, financeiro, eventos: boolean = EVENTOS_LIBERADO)`; `getRouteProfileRoles("/eventos")` é `WMS_ROLES` (vem de `APP_MODULES`, com ou sem liberação, 1033–1046); a rota `...(EVENTOS_LIBERADO ? [protectedRoute("/eventos", Eventos)] : [])`; o título "Dutelog | Eventos" sai de `rulesFromModules` sem regra extra; no celular, `FORA_DA_BARRA_DO_CELULAR = ["eventos"]`, que o laço de `getMobileNavigation` que completa a barra pula (o `eventos` não entra em `MOBILE_BAR_PRIORITY`): Eventos fica em "Mais" e a barra de quem tem menos de quatro destinos fixos continua completando com o próximo módulo do menu (a do `wms` segue "Pedidos", "Estoque", "Agent Dute", "Documentos").

- [ ] **Step 1: Write the failing tests**

Em `wms-v3.test.ts`, `"/eventos"` ao fim do array exato. Em `modules.test.ts`:
`["/eventos", ["owner", "admin", "interno", "wms", "suporte"]]` em
`ROUTE_ACCESS`; `["/eventos", "Eventos"]` no `it.each` do menu; e:

```ts
it("Eventos entra no menu do WMS entre Estoque e Faturamento só com a liberação (eventos, parte 7)", () => {
  const com = getNavigationForProfileRole("admin", null, false, false, true).map((module) => module.label);
  expect(com.slice(com.indexOf("Estoque"), com.indexOf("Estoque") + 3)).toEqual(["Estoque", "Eventos", "Faturamento"]);
  expect(getNavigationForProfileRole("admin", null, false, false, false).map((module) => module.label)).not.toContain("Eventos");
  expect(getNavigationForProfileRole("wms", null, false, false, true).map((module) => module.label)).toContain("Eventos");
});
// no describe("barra inferior do celular"):
it("com a liberação, Eventos fica em Mais no celular e a barra do operador não muda (eventos, parte 7)", () => {
  const wms = getMobileNavigation(getNavigationForProfileRole("wms", null, false, false, true));
  expect(wms.bar.map((module) => module.label)).toEqual(["Pedidos", "Estoque", "Agent Dute", "Documentos"]);
  expect(wms.more.flatMap(({ module, routes }) => routes.map((route) => `${module.label} · ${route.label}`))).toEqual(["Estoque · Receber", "Estoque · Contagem", "Estoque · Mapa", "Estoque · Posições", "Eventos · Eventos"]);
  expect(getMobileNavigation(getNavigationForProfileRole("owner", null, false, false, true)).bar.map((module) => module.label)).toEqual(["Início", "Pedidos", "Estoque", "Agent Dute"]);
});
```

Em `document-title.test.ts`: `documentTitleForPath("/eventos")` é
`"Dutelog | Eventos"`. Em `resumo-do-modulo.test.ts`:
`contadoresDoMenu([{ tone: "attention", title: "1 evento para confirmar", href: "/eventos" }], getNavigationForProfileRole("admin", null, false, false, true), "home")`
dá `home: { n: 1, alerta: false }` e `eventos: { n: 1, alerta: false }`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd C:\DEV\Dute\artifacts\app; npx vitest run src/lib/wms-v3.test.ts src/lib/modules.test.ts src/lib/document-title.test.ts src/lib/resumo-do-modulo.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement the list, the module, the parameter and the route**

Os testes do menu e da barra do celular que não passam `eventos` continuam
iguais: o padrão é a liberação do build, desligada no vitest (sem
`VITE_FIREBASE_PROJECT_ID`). Com a liberação, o `it` novo da barra prova o
mesmo. Ficar fora de `MOBILE_BAR_PRIORITY` não basta: o laço que completa a
barra pegaria o primeiro módulo do menu fora dela (na barra de quatro
lugares do `wms`, o Eventos, antes de Documentos), e por isso o laço pula os
de `FORA_DA_BARRA_DO_CELULAR`; no shell v3 da Armazenagem, com três lugares,
a prioridade já enche a barra de todo papel do WMS. Assim a parte 12, que
tira a liberação, não mexe no teste da barra.

- [ ] **Step 4: Run tests to verify they pass**

Run: o comando do passo 2, mais `npx vitest run src/components/layout src/pages/home.test.tsx` e `cd C:\DEV\Dute; corepack pnpm run typecheck`.
Expected: PASS; `telaDoWmsNaV3("/eventos")` é verdadeiro e o layout do WMS
abre a agenda no `.v3`.

- [ ] **Step 5: Commit**

```bash
git add artifacts/app/src/lib/wms-v3.ts artifacts/app/src/lib/wms-v3.test.ts artifacts/app/src/lib/modules.ts artifacts/app/src/lib/modules.test.ts artifacts/app/src/App.tsx artifacts/app/src/lib/document-title.test.ts artifacts/app/src/lib/resumo-do-modulo.test.ts
git commit -m "feat(app): Eventos no menu e na v3 da Armazenagem, com a liberação"
```

### Pronto quando

No emulador, pelos testes: a edição da DEMO-Banco Cerrado enviada é confirmada pela
agenda com o "separar até" (a solicitação aprovada na mesma transação), a
bancada separa com dois volumes e a edição fica `separado` com os volumes e
o `foi`, a entrega a deixa `no_evento` com o `feito` da entrega, e a recusa
e o cancelamento a deixam `cancelado` com o motivo; o Início da coordenação
mostra "1 evento para confirmar" e o menu "Eventos 1"; o `wms` vê a agenda
sem o "Confirmar"; `corepack pnpm run typecheck`,
`npm --prefix functions/wms run test:unit` e `test:integration` verdes; o PR
registra em `docs/superpowers/plans/2026-11-26-eventos.md` o que mudou de
nome, se mudou, e pede ao Leonardo, como escolha a conferir, o OK do
celular: Eventos em "Mais", com a barra do operador igual.

## Executado, revisto e corrigido (01/12/2026)

A execução fez seis commits, um por tarefa (`9355ec74` a `a6488a62`). Uma
revisão independente olhou o resultado por cinco lentes e achou 17 pontos.
Os verificadores de cada lente confirmaram 12, acharam 2 plausíveis e
refutaram 3, e o crítico de completude achou mais um. As correções vieram
em oito commits, de `3779327f` a `e98c2d57`:
- cinco correções de código, cada uma com o teste que falhava antes;
- um commit só de testes, que travam guardas sem prova;
- os documentos.

Uma verificação independente conferiu cada achado e não achou regressão.
Esta seção vale por cima do texto acima, e os nomes novos estão no índice.

**O que a execução mudou do plano.**
- T1:
  - as recusas da decisão (item 21) ficaram na função pura
    `problemaDaAprovacao`, em `confirmacao.ts`;
  - `vesperaDe` conta o calendário sem `Date`, porque o `lib/dominio` não
    usa `Date`. O texto que não é um dia volta como veio;
  - o PATCH /pedidos/{id} da API só aceita `approve` e `close`. Por isso o
    "`reject` pela API segue" da decisão 12 não tem caminho.
- T2:
  - `EdicaoDoPedido` ganhou `data`, o documento como está gravado. Os
    ganchos regravam `itens` e `cronograma` a partir dele;
  - `separarEdicaoNoPacking` recebe `volumes_total` em `dados`;
  - os ramos `enviado`, `confirmado` e `separado` de
    `cancelEventEditionTransaction` viraram um só, com as recusas na ordem do
    item 37;
  - o motivo mínimo da porta é `MOTIVO_MINIMO_DO_PEDIDO = 3`;
  - o caso 15 de `confirmacao` não é trava pura, porque o passo do
    `concluir` depende do gancho do packing.
- T4:
  - a linha no evento sem o começo do evento registrado diz "Entregue no
    local 24/11 07:10", e não "Evento começou" com a hora da entrega. Até a
    parte 8, que registra os momentos, toda edição no evento aparece assim;
  - as linhas são uma grade própria (`LinhaDaAgendaView`), com as cinco
    colunas da prancha, e não o `QueueRow`;
  - o `Segmented` e a busca ficam no `PageHeader`, à vista também enquanto a
    tela lê e na falha;
  - os dados de teste estão em `src/test/eventos-agenda.ts`;
  - os selos seguem a escala da v3. A prancha não tem as cores de separado,
    fechado e cancelado.
- T5: `home-inbox.ts` confere o papel por `podeConfirmar(role)`, de
  `agenda.ts`.
- T6: entrou uma trava a mais em `modules.test.ts`: a rota `/eventos` só
  entra no `App.tsx` dentro de `...(EVENTOS_LIBERADO ? [...] : [])`. A parte
  12, que tira a liberação, precisa tirar essa trava junto.

**As correções da revisão.**
- **O mesmo item em duas linhas** (L1-1 e L3-1, o único achado important).
  O servidor aceitava o mesmo `sku_code` em duas linhas da edição, e o
  gancho do packing gravava em cada uma o total do SKU. O `foi` saía
  dobrado, e a parte 9 o usa como teto do retorno por linha. Agora:
  - o array `itens` de `ConteudoDaEdicaoSchema` recusa a segunda linha do
    mesmo SKU com "O item <nome> se repete." (`invalid-argument`);
  - `problemaParaEnviar` recusa a edição já gravada com a duplicata
    (`failed-precondition`);
  - `nomeDoItem` saiu de `envio.ts` e é exportada de `edicao.ts`.

  Testes: o caso 19 e os unitários de `edicao.test.ts`.
- **O motivo da recusa em Pedidos** (L2-2). O gancho grava o
  `cancelamento_motivo` cortado em `LIMITES.motivo` (500). A solicitação
  continua com o motivo inteiro, como antes (caso 20).
- **As guardas sem prova** (L3-2, L5-5 e L3-3). Três casos travam as guardas
  de `confirmacao.ts` (176 e 218) e de `edicao-gravacao.ts` (790):
  - o caso 21, a edição de outro cliente;
  - o caso 22, a solicitação que não é a da edição;
  - o caso 23, o cancelamento direto da edição confirmada com pedido.

  Sem cada guarda, só o caso dela falha.
- **Os volumes da edição** (C-1 e L5-1):
  - `ItemDoPacote` ganhou `line_number`, que o packing já calcula;
  - `volumesDaEdicao` junta o mesmo SKU em cada volume, somando o
    `qty_packed`, e ordena pela menor linha do pedido, como o romaneio do
    WMS;
  - o unitário novo `confirmacao.test.ts`, no `test:unit`, prova a soma, a
    ordem e o SKU sem volume;
  - o caso 24 prova a polo de duas prateleiras num volume só e o `foi` 0 do
    item zerado por "Separar menos".
- **O app** (L4-3, L4-5 e L4-2):
  - a edição cancelada não mostra "Ver pedido", porque o pedido cancelado não
    aparece em /pedidos;
  - a linha retornada diz "voltou 1" quando volta uma peça;
  - o detalhe do Início diz "B2B Conference DEMO-Banco Cerrado (BTG) · Convenção
    regional (DEMO-Banco Aurora)".
- **O hash da confirmação com pedido** (L5-2, um defeito que só aparece
  quando o preço entrar). Na rota com pedido, o hash da decisão cobre só
  `edition_id`, `expected_edicao` e `separar_ate`. O índice e o plano da
  parte 10 registram que a parte 10 precisa fazer o hash cobrir o preço,
  com um `conteudo?` em `eventEdition`, e o caso de teste da mesma chave com
  outro preço.

**Conferido.**
- O "Pronto quando", pelos testes:
  - a confirmação com o "separar até" e a solicitação aprovada na mesma
    transação: T1, casos 1 a 6;
  - a bancada com dois volumes, e a edição `separado` com os volumes e o
    `foi`: T2, caso 9, e o caso 24;
  - a entrega, que deixa a edição `no_evento` com o `feito` da entrega:
    casos 11 e 12;
  - a recusa e o cancelamento, que deixam a edição `cancelado` com o motivo:
    casos 8, 13 e 14;
  - "1 evento para confirmar" e "Eventos 1": `home-inbox.test.ts`,
    `use-inicio-do-wms.eventos.test.tsx` e `resumo-do-modulo.test.ts`;
  - o `wms` vê a agenda sem o "Confirmar": `eventos-view.test.tsx` e
    `eventos.test.tsx`.
- As suítes, depois das correções:
  - o `test:unit` de `functions/wms`: 861 de 861;
  - o `test:integration` inteiro: 1.070 de 1.070, em 19 minutos. Na corrida
    da verificação deu 1.069 de 1.070. Caiu "duas últimas guardas", um dos
    casos que oscilam nesta máquina, que passou sozinho (51 de 51);
  - os typechecks das Functions e do app;
  - no app, os arquivos da parte e os vizinhos, em quatro grupos: 150, 45,
    396 e 24 testes, todos verdes.
- Não rodaram aqui a suíte inteira do vitest nem o build do vite. A suíte
  inteira falha nesta máquina por tempo e por fuso, e o CI a roda.

**Perguntas do PR ao Leonardo.**
1. O celular: Eventos vai para "Mais", e a barra do operador não muda.
2. A frase de legenda dos grupos saiu (decisão 7).
3. O "a partir de 2026" do rascunho saiu (decisão 10).
4. O motivo do "Cancelar pedido" vai à edição, e o cliente o lê (decisão
   16).
5. O retorno pela Dutelog no pedido de evento (decisão 17).
6. A linha no evento diz "Entregue no local <instante>" até a parte 8.
7. As cores dos selos de separado, fechado e cancelado.
8. Em `separado` e `no_evento`, o resumo da linha conta as peças pedidas, e
   não as que foram (`foi`). O cartão do portal faz o mesmo, e a escolha
   vale para os dois.
9. "Fechados" lê as 50 edições mais recentes, e a contagem para em 50.
10. O filtro: com Próximos marcado, a prancha mostra também Em andamento e
    Para fechar. A agenda mostra "Para confirmar" e só o grupo do filtro.
11. O subtítulo diz "da mais próxima à mais distante", mas só Próximos segue
    a data (`separar_ate`). Os outros grupos seguem a última mudança.
12. O menu da prancha tem "Eventos 2". O app conta só a edição para
    confirmar; o "Registrar" da parte 8 pode contar.

**As fotos.** As fotos da agenda contra a prancha, em
`docs/mockups/eventos-wms-agenda/`, foram aprovadas pelo Leonardo em
01/12/2026. Antes delas, duas conferências independentes acharam dois
defeitos, corrigidos com teste: a linha sem ação desalinhava as colunas, e o
filtro não cabia no celular (agora quebra em duas linhas).

**Para as próximas partes.**
- Parte 8: a ficha `/eventos/edicao` precisa de uma regra própria em
  `EXTRA_RULES` de `document-title.ts`. Sem ela, o título sai "Dutelog |
  Eventos".
- Parte 9:
  - `edicao.ts` exporta `nomeDoItem` ("nome · tamanho"), e o plano da parte
    9 planeja outro em `retorno.ts`, com `nomeComTamanho`. A parte 9 escolhe
    um;
  - o portal ainda diz "voltaram 1" com uma peça
    (`lib/eventos/itens.ts`), um texto de antes desta parte.
- Parte 10: o plano dela ainda traz `EdicaoDoPedido` sem `data` e "os casos
  1 a 16" de `confirmacao.integration`, que hoje vão de 1 a 24, com 4b, 4c e
  4d.
- Parte 12: tirar a trava da rota em `modules.test.ts` (T6).
- Parte 13:
  - a adoção precisa juntar os itens da solicitação por SKU (o índice já
    diz) e passar o `line_number` a `volumesDaEdicao`;
  - se ela puser a conferência da volta (o pedido da edição) nos ganchos da
    recusa, do cancelamento, do packing e da entrega, o gancho do
    cancelamento devolve null, sem mexer na edição, em vez de recusar;
  - o caso 21 muda se `lerEdicaoDoPedido` passar a devolver null.
- Uma edição gravada com o mesmo item em duas linhas antes desta correção
  só nasce por chamada direta, no `dute-homolog`, e não se espera nenhuma.
  Se existir, ainda dobra o `foi` quando for confirmada. Ela também passa a
  recusar o patch de onde e de cronograma depois do envio.
- O texto acima tem dois pontos velhos que esta seção corrige:
  - na T5, o detalhe do Início ("<nome> · <cliente>");
  - o Review Focus 2, que diz que os casos 9 e 10 provam a soma. Quem prova
    é o `confirmacao.test.ts`, com o caso 24.
