# Eventos · parte 6: o envio com pedido e a ligação edição ↔ pedido

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** "Enviar para a Dutelog" cria o pedido de saída com os itens da
edição, na mesma transação, e os dois passam a se conhecer: a solicitação, o
pedido e as projeções do portal levam `event_edition_id`; a edição leva
`pedido.request_id` e `request_number`; cancelar a edição enviada cancela a
solicitação; o retorno do pedido de evento é só pela edição; e Pedidos › Para
aprovar diz "Evento · nome · label".

**Architecture:** o corpo de `createCustomerRequestTransaction` sai para
`createCustomerRequestInTransaction(transaction, db, pedido, actor)`, e a
função de hoje vira o `runTransaction` em volta dele. `domain/eventos/envio.ts`
monta a solicitação a partir da `EdicaoView` (puro), dá à parte 2 o
`deps.criarSolicitacao` e embrulha o cancelamento (a decisão da solicitação
primeiro, pela `decideCustomerRequestTransaction` de `cancelCustomerOrder`;
depois a transação da edição). Nenhuma callable nova: `sendEventEdition` e
`cancelEventEdition` (parte 2) ganham as dependências, `createCustomerRequest`
recusa o campo vindo do navegador e `receiveOrderReturn` recusa o pedido
ligado a uma edição. No app, só o tipo e o título da linha.

**Tech Stack:** TypeScript, zod (`genkit`), firebase-admin, `node --test` com
o emulador; React e vitest no app.

**Spec:** `docs/superpowers/specs/2026-11-26-eventos-design.md`, seções "O
envio e o pedido", "Os status e quem move cada um" (`enviado`, `cancelado`
pelo cliente), "As callables", "A edição, campo a campo" (o bloco `pedido`),
"O que achei no código e muda o desenho" e "Testes e travas". Índice:
`docs/superpowers/plans/2026-11-26-eventos.md` (restrições e interfaces valem
aqui).

## Global Constraints

As do índice. Nesta parte, ainda: a solicitação da edição só nasce pelo
servidor (`sendEventEdition`); o `event_edition_id` vindo do navegador em
`createCustomerRequest` recusa, e a API REST (`api/module.ts`, `requestSchema`
`.strict()`) já o recusa sozinha. A chamada a `deps.criarSolicitacao` vem
antes de qualquer escrita do envio (o Firestore não lê depois de escrever na
mesma transação). `event_edition_id` só se grava quando existe: nenhum `null`
entra nos pedidos comuns. A confirmação, os ganchos do pedido e o cancelamento
pela coordenação em `confirmado` e `separado` são da parte 7.

## Review Focus

1. Clique duplo em "Enviar": a mesma chave devolve a mesma solicitação (um
   `customer_requests`, uma reserva); outra chave recusa "A edição já foi
   enviada." (T2).
2. Saldo insuficiente no envio: nada grava, a edição continua `rascunho` sem
   `pedido`, e a frase é a de sempre ("Saldo insuficiente para o SKU …") (T2).
3. O cliente cancelou a solicitação em Portal › Pedidos (`cancelCustomerOrder`)
   e depois cancela a edição: sem `already-exists`, a edição cancela e a
   solicitação continua `cancelled` (T3).
4. `receiveOrderReturn` recusa o pedido com `event_edition_id` mesmo com
   `retorno.status: a_receber` (T4).
5. O `event_edition_id` mandado pelo navegador recusa com a frase e nenhuma
   solicitação nasce (T6).

## Conferido contra o código e corrigido antes da execução (30/11/2026)

O rascunho abaixo foi escrito antes das partes 2 a 5. A sessão da parte 6 o
conferiu contra a `main` no `212c786d`, em quatro frentes, com um revisor
cético por frente e uma passada de completude. Foram 35 divergências
confirmadas, 25 que quebrariam a execução, e mais 8 faltas. O que segue vale
por cima do texto das tarefas, do Review Focus e do "Pronto quando".

**Os comandos**

1. Tudo roda no worktree `C:\DEV\Dute\.claude\worktrees\eventos-parte-04-teste`,
   na branch `claude/eventos-parte-06`. Troque todo `cd C:\DEV\Dute` por esse
   caminho, com `\functions\wms` ou `\artifacts\app` quando for o caso. O
   `C:\DEV\Dute` é a `main`, sem as mudanças, e tem um `.env.local`: nada se
   edita nem se roda lá.
2. O emulador pede o Java 21, que está só no `JAVA_HOME`; o `java` do PATH é o
   1.8. Antes de todo `firebase emulators:exec` e de todo `test:integration`,
   no mesmo comando: `$env:PATH = "$env:JAVA_HOME\bin;$env:PATH"`. Se aparecer
   "port taken", é o emulador de outra sessão: não mate o processo dela. Use um
   `firebase.json` só de emuladores no scratchpad, com outras portas, e
   `--config`.
3. Mais de um arquivo de integração vai num único
   `node --test --test-concurrency=1 …` dentro do `emulators:exec`. Cada arquivo
   apaga o banco inteiro no `beforeEach`, e em paralelo um apaga os dados do
   outro. Isso vale para o passo 4 do T1 (envio e operations), do T2 (envio,
   operations, customer-request e edicao), do T3 (envio e edicao) e do T6 (os
   cinco portões). O que vale é a linha `ℹ pass`/`ℹ fail`. No Windows, o "Timed
   out" do desligamento, depois de "Script exited successfully", não é falha.
   No `test:integration` inteiro, três casos oscilam nesta máquina:
   `inbound-cancel`, "duas últimas guardas" em `operations` e "duas pessoas
   concluem" em `pick-progress`. Confirme a falha rodando o arquivo sozinho.
4. O `npm run build:test` emite o JS mesmo com erro de tipo, porque o
   `tsconfig.test.json` não tem `noEmitOnError`. A saída dele não pode ter
   `error TS`. Antes de cada commit das Functions, rode `npm run typecheck` em
   `functions\wms`. No app, o typecheck é `npx tsc --build` na raiz do worktree
   e `npx tsc -p tsconfig.json --noEmit` em `artifacts\app`. O `typecheck` da
   raiz chama `pnpm`, que não está no PATH, e o `corepack pnpm` trava aqui.
5. Os commits levam, depois do título, um segundo `-m` com o `Co-Authored-By`
   do lembrete de atribuição da sessão.

**T1**

6. O `retirada` do teste devolve a entrada, tipada, e não a promessa:
   `const retirada = (chave: string, quantidade: number): CreateOperationalRequestInput => ({ type: "retirada", priority: "normal", title: "Kit boas-vindas", destination: "BTG Faria Lima", customer_code: "BTG Pactual", idempotency_key: chave, items: [{ sku_code: "BTG-000001", client_item_code: "POLO-P", product_name: "Polo Masculino Piquet Preto", quantity: quantidade }] });`.
   O tipo vem por `import type` de `../operations.js`. O `retirada` de
   `operations.integration.test.ts:3254-3267` chama
   `createCustomerRequestTransaction` e devolve a promessa.
7. O `beforeEach`, depois de apagar o banco, semeia três documentos, no molde
   de `operations.integration.test.ts:3272-3295`:
   - `stock_balances/bal-evento` = `{ id: "bal-evento", customer_code: "BTG Pactual", sku_code: "BTG-000001", client_item_code: "POLO-P", product_name: "Polo Masculino Piquet Preto", location_id: "A-01", qty_on_hand: 2000, qty_reserved: 0, qty_available: 2000 }`;
   - `skus/BTG-000001` = `{ id, cod_btg, sku_code, sku_code_key: "BTG-000001", cod_cliente, cod_cliente_key: "POLO-P", estoque_atual: 2000, estoque_reservado: 0, estoque_disponivel: 2000 }`;
   - `products/POLO-P` = `{ id, cod_cliente, cod_cliente_key: "POLO-P", estoque_btg: 2000 }`.

   A reserva acha o saldo por `customer_code` e `sku_code`
   (`operations.ts:816-825`). Sem o cliente, todo pedido recusa por saldo.
8. O caso 2 cria as duas solicitações nele mesmo, porque o `beforeEach` apaga
   as do caso 1:
   - a do evento: `{ ...retirada("evento-2", 5), event_edition_id: "ced_0123456789abcdef" }`;
   - a comum: `retirada("comum-2", 1)`.

   Depois aprova cada uma com
   `decideCustomerRequestTransaction(db, { request_id: String(criada.id), action: "approve", expected_status: "open", idempotency_key: "aprova-evento-2" }, manoel)`;
   na comum, a chave é "aprova-comum-2". Lê `orders/{order_id}` e
   `client_order_tracking/{order_id}` pelo `order_id` do resultado,
   `String(aprovado.order_id)` (`operations.ts:6739-6745`). Depois da revisão,
   a aprovação da do evento passa o quarto argumento
   `{ eventEdition: { edition_id: EDICAO } }`, porque sem ele recusa; o mesmo
   vale para o caso 10 da T3 ("Executado, revisto e corrigido", no fim).
9. O caso 1 confere também a projeção da comum:
   ``assert.equal("event_edition_id" in ((await db.doc(`client_request_status/${comum.id}`).get()).data() ?? {}), false);``.

**T2**

10. `createCustomerRequestInTransaction` fica sem o tipo de retorno anotado.
    O corpo devolve o recibo repetido como `Record<string, unknown>` e o
    `status` "open" como `string`, e a anotação do plano não compila (TS2740 e
    TS2322). A assinatura é
    `createCustomerRequestInTransaction(transaction, db, pedido, actor): Promise<Record<string, unknown>>`,
    com o tipo inferido. O inferido, porém, é a união do recibo repetido
    com o resultado novo, como o índice traz:
    `Promise<Record<string, unknown> | { id: string; request_number: string; status: string; item_count: number; quantity_total: number; reserved_quantity: number; events: OperationalEventSummary[] }>`
    (conferido no `.d.ts` do `tsc` em 30/11/2026). Quem lê converte:
    `criarSolicitacaoDaEdicao` devolve
    `{ request_id: String(criada.id), request_number: String(criada.request_number) }`.
11. O item da solicitação só leva `client_item_code` quando ele existe:
    `{ sku_code: item.sku_code, ...(item.client_item_code ? { client_item_code: item.client_item_code } : {}), product_name: item.product_name, quantity: item.quantity }`,
    sem `size` nem `category`. O `?? undefined` deixa a chave no objeto, e o
    `"client_item_code" in` do unitário daria `true`.
12. No unitário, a `EdicaoView` nasce por `viewDaEdicao` (`./edicao.js`,
    `edicao.ts:660`), que preenche o resto e põe `null` no código ausente:
    `viewDaEdicao("ced_0123456789abcdef", { customer_code: "BTG Pactual", event_name, label, onde, cronograma: [{ id, tipo: "entrega_no_local", previsto: { data: "2027-01-28", hora: "08:30" } }], itens })`.
13. Na integração (casos 3 a 12), a edição nasce pela entrada validada.
    Copie de `edicao.integration.test.ts` o `criar` (38-40), o `gravada`
    (60-62) e o `momento` (81), com o import de `entradaDoSalvar`.
    - Caso 3: `criar({ idempotency_key: "demo-cerrado-envio-0003", name: "B2B Conference DEMO-Banco Cerrado", patch: { onde: { local: "Hotel Unique", endereco: "Av. Brigadeiro Luís Antônio, 4700" }, cronograma: [momento("entrega_no_local", "2027-01-28", "08:30"), momento("evento", "2027-01-28", "09:00", { ate: "18:00" }), momento("retorno_ao_estoque", "2027-01-30", "10:00")], itens: [{ sku_code: "BTG-000001", client_item_code: "POLO-P", product_name: "Polo Masculino Piquet Preto", quantity: 1200 }] } })`.
    - Caso 5: o mesmo, com `quantity: 2500`.
    - Caso 6: `patch: { onde: {...}, coleta: { quantidade: 300 }, cronograma: [momento("coleta_no_cliente", "2027-01-27", "07:00"), momento("evento", "2027-01-28", "09:00")] }`.

    O envio:
    `sendEventEditionTransaction(db, { id, expected_edicao: 1, idempotency_key, customer_code: "BTG Pactual" }, cristiane, { criarSolicitacao: criarSolicitacaoDaEdicao(db, cristiane) })`.
14. Em `index.ts`, a linha de `sendEventEdition` está em 7314 a 7321, com a
    chamada na 7320. Ela passa a ser
    `return sendEventEditionTransaction(db, { ...input, customer_code }, { ...profile, customer_code }, { criarSolicitacao: criarSolicitacaoDaEdicao(db, { ...profile, customer_code }) });`.
    O import entra logo depois do de `./domain/eventos/edicao-gravacao.js`
    (189-194).
15. O comentário do topo de `edicao-gravacao.ts` (35-36) passa a dizer "O
    envio cria a solicitação na mesma transação, pelo deps.criarSolicitacao de
    envio.ts (parte 6)." O arquivo entra nos Files e no `git add` do T2.
16. No emulador, as callables param em `assertEventosLiberado`, porque só o
    `dute-homolog` está liberado, e os testes chamam as funções do domínio.
    No passo 4, confira no fonte que a linha da callable usa a função:
    `Select-String -Path functions\wms\src\index.ts -Pattern 'criarSolicitacaoDaEdicao\(db'`
    no T2 e `'cancelarEdicaoComSolicitacao\(db'` no T3. A callable só roda de
    verdade na homologação.

**T3**

17. O motivo da coordenação é conferido antes da decisão. Em
    `cancelarEdicaoComSolicitacao`, depois de ler a edição, em `enviado` com
    `pedido.request_id`:
    `if (COORDENACAO.includes(actor.role) && !input.motivo) throw new HttpsError("invalid-argument", "Informe o motivo");`.
    É a frase de `edicao-gravacao.ts:717`; exporte o `COORDENACAO` da linha
    47. Sem isso, a coordenação sem motivo recusaria a solicitação, a reserva
    voltaria, e só depois viria o "Informe o motivo", com a edição presa em
    `enviado`. No caso 8, antes da chamada com motivo, o manoel chama sem
    motivo, com outra chave, e recebe a frase. Depois dela:
    - a solicitação continua `open` e sem `decision_reason`;
    - o `qty_reserved` continua 1200;
    - a edição continua `enviado`.
18. O "qualquer outro" status da solicitação recusa sem chamar o decide, e a
    frase depende do papel:
    - o cliente recebe `failed-precondition` "A Dutelog já confirmou esta solicitação. Para mudar, fale com a equipe.";
    - a coordenação recebe `failed-precondition` `Solicitação em ${status} não pode ser rejeitada.`, a frase do reject em `operations.ts:5710`.

    Com `expected_status: "open"`, o decide diria "Status divergente…". O
    caso 10 acrescenta o manoel, com motivo: ele recebe "Solicitação em
    approved não pode ser rejeitada.", e a edição continua `enviado`.
19. `CancelarEdicao` é a saída do zod, com `motivo: string | null`
    obrigatório, e o literal sem `motivo` não compila. No teste, o helper segue
    o molde de `edicao.integration.test.ts:51-54`:
    `async function cancelarComSolicitacao(id: string, chave: string, ator: Ator = cristiane, motivo?: string) { const input = entradaDe(CancelarEdicaoSchema, { id, idempotency_key: chave, ...(motivo ? { motivo } : {}) }); return cancelarEdicaoComSolicitacao(db, { ...input, customer_code: ator.customer_code }, ator); }`.
    O `entradaDe` e o `CancelarEdicaoSchema` vêm de `./edicao.js`, o `manoel`
    de `edicao.integration.test.ts:34`, e `type Ator = typeof cristiane | typeof manoel`.
    As chaves têm 8 caracteres ou mais.
20. Entram mais dois casos, porque todo `cancelEventEdition` passa pela
    função nova, inclusive o "Excluir rascunho" do portal:
    - Caso 11. O rascunho resolve `{ id, resultado: "excluida" }` e some. A
      enviada só com coleta (a do caso 6) resolve "cancelada" sem ler
      `customer_requests`.
    - Caso 12. A solicitação recusada em Pedidos não trava. Antes, a
      coordenação recusa:
      `decideCustomerRequestTransaction(db, { request_id, action: "reject", reason: "Sem saldo", expected_status: "open", idempotency_key: "recusa-12" }, manoel)`.
      Depois, a cristiane cancela a edição ("cancelada"), e a solicitação
      continua `rejected`.
21. A linha de `cancelEventEdition` está em 7324 a 7331, com a chamada na
    7330. O passo 4 roda também `edicao.integration.test.js`, porque o T3 muda
    `cancelEventEditionTransaction`, no mesmo
    `node --test --test-concurrency=1`.

**T5**

22. O teste novo, `pedidos.evento.test.tsx`, copia de
    `pedidos.aprovar.test.tsx`:
    - as linhas 1 a 11: a diretiva `// @vitest-environment jsdom`, que fica na
      primeira linha, e os imports;
    - as linhas 20 a 207: do `type Decisao` ao `afterEach`.

    Acrescenta o import de `requestTitle` de `./customer-requests`. O
    comentário das linhas 13 a 18 é do molde e não vem junto.
23. A solicitação do evento entra pelo `beforeEach`, e não pelo `it`, porque a
    tela lê a lista uma vez:
    `function solicitacaoDoEvento() { return { ...solicitacao("evento", 1200), title: "Evento · B2B Conference DEMO-Banco Cerrado · 2027", description: "Evento B2B Conference DEMO-Banco Cerrado, edição 2027: entrega em Hotel Unique", event_edition_id: "ced_0123456789abcdef", items: [{ sku_code: "BTG-000001", quantity: 1200 }] }; }`.
    A linha 181 vira
    `estado.solicitacoes = [solicitacao("1042", 12), solicitacaoDoEvento()];`,
    e a espera das linhas 194 e 195 procura "Pedido 1042". No passo 2, o FAIL
    esperado é o `linha` lançar "sem a linha Evento · B2B Conference DEMO-Banco Cerrado ·
    2027".
24. Antes do axe, volte ao relógio de verdade:
    `const html = grupo.outerHTML; vi.useRealTimers(); expect(await violacoesDeAcessibilidade(html)).toEqual([]);`.
    O axe resolve por `setTimeout`, e o relógio falso o prende.
25. O portal lê o `title` pelo `orderTitle` e não muda: `lib/orders.ts:87-91`
    na lista de Pedidos e `lib/client-home.ts:93-98` no assistente. O
    `requestTitle` de `pages/client/shared.tsx` não é usado.

**T6**

26. As linhas são estas:
    - o `CreateCustomerRequestSchema` está em `index.ts:437-467`, e o campo
      entra depois de `agent_message_id`, na 466;
    - o `createCustomerRequest` está em 6625-6640, com o `getProfile` na 6626
      e o `safeParse` na 6627.
27. A recusa lê o `request.data` cru, entre a 6626 e a 6627, antes do
    `safeParse`:
    `if (request.data && typeof request.data === "object" && "event_edition_id" in request.data) throw new HttpsError("invalid-argument", "O pedido de um evento nasce pelo envio da edição.");`.
    Assim, `null`, o texto vazio e o longo também dizem a frase. O campo fica
    no schema, porque o índice o cita, só para a recusa.
28. A mesma recusa vale para a `idempotency_key` que começa por `evento:`.
    Sem ela, um pedido comum com a chave "evento:<id>" ganharia o id `creq_` da
    solicitação da edição, e o envio dela recusaria para sempre com "A chave
    de idempotência já foi usada com outro conteúdo.". O teste ganha esse
    caso: `idempotency_key: "evento:ced_0123456789abcdef"`, sem
    `event_edition_id`, recusa com a frase, e `customer_requests` fica com 0.
29. No índice, no passo 5, a linha "Campo novo do pedido" diz que o campo
    está em `CreateCustomerRequestSchema` só para a recusa. Mudam também:
    - em "Funções do domínio", na parte 6, entram `criarSolicitacaoDaEdicao(db, actor)`
      (`envio.ts`; é o `deps.criarSolicitacao` de `sendEventEditionTransaction`,
      que as partes 7, 9 e 10 usam nos testes) e a assinatura real
      `createCustomerRequestInTransaction(transaction, db, pedido, actor): Promise<Record<string, unknown>>`
      (o inferido é a união do item 10, que é a que o índice traz);
    - o id da solicitação passa a ser `creq_` + `digest({ customer, nonce: "evento:<id>" })`;
    - a frase da parte 7 passa a ser "a parte 7 a estende à coordenação em
      `confirmado` e `separado`";
    - a linha da parte 6 na tabela passa a ser "T1 `event_edition_id` no
      tipo, na solicitação e nas projeções; … T6 a recusa do campo em
      `createCustomerRequest`, a régua e `customer-request`".

**O fim**

30. Depois do T6, o PR para a `main` abre só com o pedido do Leonardo. A prova
    é `checagens` e `integracao` do CI verdes no PR, e não a suíte inteira do
    app local, que falha aqui por tempo e por fuso. O merge é à mão, com o CI
    verde e o pedido dele, porque o `--auto` mergeia sem esperar.

---

### Task 1: `event_edition_id` na solicitação, no pedido e nas projeções

**Files:**
- Modify: `functions/wms/src/domain/operations.ts` (`CreateOperationalRequestInput`, linhas 166 a 185; a solicitação e a projeção em `createCustomerRequestTransaction`, linhas 4556 a 4616; o pedido e o acompanhamento na aprovação de `decideCustomerRequestTransaction`, linhas 6183 a 6200 e 6293 a 6307)
- Test: `functions/wms/src/domain/eventos/envio.integration.test.ts` (casos 1 e 2; registre em `test:integration` logo depois de `lib/domain/eventos/edicao.integration.test.js`)

**Interfaces:**
- Consumes: `createCustomerRequestTransaction(db, pedido, actor)`, `decideCustomerRequestTransaction(db, input, actor)`, `CreateOperationalRequestInput`, `OperationalActor` de `domain/operations.ts`; `compact` (já usado ali).
- Produces: `CreateOperationalRequestInput.event_edition_id?: string | null`; o campo `event_edition_id` (string) em `customer_requests/{id}` e `client_request_status/{id}` na criação, e em `orders/{id}` e `client_order_tracking/{id}` na aprovação (`text(request.event_edition_id) || undefined`, dentro do `compact`; no `transaction.create` de `orders`, que não usa `compact`, só a chave quando existe).

- [ ] **Step 1: Write the failing tests**

`envio.integration.test.ts`, no molde de `edicao.integration.test.ts` (parte
2): os atores `cristiane` (cliente da BTG) e `manoel` (interno), o `beforeEach`
que limpa o emulador e semeia o saldo como `operations.integration.test.ts`
faz em "número do pedido e cancelamento pelo cliente" (linhas 3272 a 3295):
`stock_balances/bal-evento` (`sku_code: "BTG-000001"`, `client_item_code:
"POLO-P"`, `product_name: "Polo Masculino Piquet Preto"`, `location_id:
"A-01"`, `qty_on_hand: 2000`), `skus/BTG-000001` e `products/POLO-P`; o helper
`retirada(chave, quantidade)` como o de lá (linhas 3254 a 3267), com esse SKU.

```ts
it("1. a solicitação com event_edition_id leva o id à solicitação e ao portal; a comum não ganha o campo", async () => {
  const criada = await createCustomerRequestTransaction(db, { ...retirada("evento-1", 5), event_edition_id: "ced_0123456789abcdef" }, cristiane);
  assert.equal((await db.doc(`customer_requests/${criada.id}`).get()).get("event_edition_id"), "ced_0123456789abcdef");
  assert.equal((await db.doc(`client_request_status/${criada.id}`).get()).get("event_edition_id"), "ced_0123456789abcdef");
  const comum = await createCustomerRequestTransaction(db, retirada("comum-1", 1), cristiane);
  assert.equal("event_edition_id" in ((await db.doc(`customer_requests/${comum.id}`).get()).data() ?? {}), false);
});
it("2. a aprovação copia o id ao pedido e ao acompanhamento; o pedido comum fica sem o campo", async () => {
  // approve pelo manoel das duas solicitações do caso 1 (expected_status "open"): orders/{order_id}.event_edition_id e
  // client_order_tracking/{order_id}.event_edition_id === "ced_0123456789abcdef"; no pedido comum, "event_edition_id" in data === false nos dois (nem null)
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd C:\DEV\Dute\functions\wms; npm run build:test; firebase emulators:exec --project demo-dute-operations --only firestore,storage,auth "node --test lib/domain/eventos/envio.integration.test.js"`
Expected: FAIL (o campo não chega a nenhum documento: `undefined`).

- [ ] **Step 3: Implement**

O campo no tipo; `event_edition_id: input.event_edition_id ?? undefined` nos
dois `compact` da criação; na aprovação, `const eventEditionId =
text(request.event_edition_id) || undefined;`, só a chave quando existe no
`orders`, e `event_edition_id: eventEditionId` no `updateClientTracking`.
Registre o teste em `test:integration`.

- [ ] **Step 4: Run tests to verify they pass**

Run: o comando do passo 2, mais `node --test lib/domain/operations.integration.test.js`
no mesmo `emulators:exec`. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add functions/wms/src/domain/operations.ts functions/wms/src/domain/eventos/envio.integration.test.ts functions/wms/package.json
git commit -m "feat(wms): a solicitação e o pedido levam o id da edição do evento"
```

### Task 2: o envio cria a solicitação na mesma transação

**Files:**
- Create: `functions/wms/src/domain/eventos/envio.ts`
- Modify: `functions/wms/src/domain/operations.ts` (`createCustomerRequestTransaction`, linhas 4235 a 4260 e o fecho do `runTransaction`: o corpo vira `createCustomerRequestInTransaction`)
- Modify: `functions/wms/src/index.ts` (a linha de `sendEventEdition`, no bloco Eventos depois de `archiveClientEventTemplate`, hoje a linha 7252; o import de `./domain/eventos/envio.js`)
- Test: `functions/wms/src/domain/eventos/envio.test.ts` (`test:unit`, ao fim da lista); `envio.integration.test.ts` (casos 3 a 6)

**Interfaces:**
- Consumes: `sendEventEditionTransaction(db, input, actor, deps)`, `saveEventEditionTransaction`, `lerEdicaoDoCliente`, `EdicaoView` e `viewDaEdicao` (parte 2); `CreateOperationalRequestInput`, `OperationalActor`, `OperationalEventSummary`, `createCustomerRequestTransaction` (`domain/operations.ts`); `Transaction` de `firebase-admin/firestore`.
- Produces:
  - `createCustomerRequestInTransaction(transaction: Transaction, db: Firestore, pedido: CreateOperationalRequestInput, actor: OperationalActor): Promise<{ id: string; request_number: string; status: "open"; item_count: number; quantity_total: number; reserved_quantity: number; events: OperationalEventSummary[] }>` — o corpo de hoje inteiro (o recibo `op_request_…`, a abertura, a reserva, a numeração, a solicitação, a projeção, o evento), exportado; `createCustomerRequestTransaction(db, pedido, actor)` passa a ser `db.runTransaction((transaction) => createCustomerRequestInTransaction(transaction, db, pedido, actor))`.
  - `chaveDaSolicitacaoDaEdicao(editionId: string): string` = `"evento:" + editionId` (a solicitação nasce com o id `creq_` + 32 hex de `digest({ customer, nonce })` de `operations.ts`: repetir o envio devolve a mesma).
  - `solicitacaoDaEdicao(edicao: EdicaoView): CreateOperationalRequestInput` — `type: "retirada"`, `priority: "normal"`, `title` = "Evento · <event_name> · <label>", `description` = "Evento <event_name>, edição <label>: entrega em <onde.local>", `destination: [onde.local, onde.endereco].filter(Boolean).join(" · ")`, `due_at` = `new Date("<previsto.data>T<previsto.hora>:00-03:00").toISOString()` do momento `entrega_no_local` (como `pages/client/envios.tsx` monta o `due_at`; sem o momento, `undefined`), `items`: um por item da edição (`sku_code`, `client_item_code` ou `undefined`, `product_name`, `quantity`), `attachments: []`, `customer_code`, `idempotency_key: chaveDaSolicitacaoDaEdicao(id)`, `event_edition_id: id`. A entrega no local pode estar sem hora no rascunho (`previsto.hora` `null`) e tem hora garantida no envio e depois dele (decisão 12 da spec: nos outros momentos, `previsto.hora` pode ser `null` sempre). O `due_at` é lido no envio, depois da validação (com itens do estoque, `problemaParaEnviar` exige a data e a hora dela antes de `deps.criarSolicitacao`), e não lê a hora de outro momento.
  - `criarSolicitacaoDaEdicao(db: Firestore, actor: OperationalActor): (transaction: Transaction, edicao: EdicaoView) => Promise<{ request_id: string; request_number: string }>` — chama `createCustomerRequestInTransaction(transaction, db, solicitacaoDaEdicao(edicao), actor)` e devolve `{ request_id: id, request_number }`.

- [ ] **Step 1: Write the failing tests**

`envio.test.ts` (node:test, puro), com uma `EdicaoView` da DEMO-Banco Cerrado no próprio
teste (`event_name: "B2B Conference DEMO-Banco Cerrado"`, `label: "2027"`, `onde.local:
"Hotel Unique"`, `onde.endereco: "Av. Brigadeiro Luís Antônio, 4700"`,
`entrega_no_local` previsto `2027-01-28` às `08:30`, dois itens, o segundo sem
`client_item_code`):

```ts
it("a solicitação da edição: retirada, título, descrição, destino, o prazo da entrega no local, os itens e a chave", () => {
  const pedido = solicitacaoDaEdicao(edicao);
  assert.equal(pedido.type, "retirada");
  assert.equal(pedido.title, "Evento · B2B Conference DEMO-Banco Cerrado · 2027");
  assert.equal(pedido.description, "Evento B2B Conference DEMO-Banco Cerrado, edição 2027: entrega em Hotel Unique");
  assert.equal(pedido.destination, "Hotel Unique · Av. Brigadeiro Luís Antônio, 4700");
  assert.equal(pedido.due_at, "2027-01-28T11:30:00.000Z");
  assert.deepEqual(pedido.items[0], { sku_code: "BTG-000001", client_item_code: "POLO-P", product_name: "Polo Masculino Piquet Preto", quantity: 1200 });
  assert.equal("client_item_code" in pedido.items[1], false);
  assert.deepEqual([pedido.idempotency_key, pedido.event_edition_id, pedido.customer_code], ["evento:ced_0123456789abcdef", "ced_0123456789abcdef", "BTG Pactual"]);
});
it("sem endereço, o destino é só o local; a chave da solicitação é evento:<id>", () => { /* destination === "Hotel Unique"; chaveDaSolicitacaoDaEdicao("ced_1") === "evento:ced_1" */ });
```

Em `envio.integration.test.ts`, a edição nasce por `saveEventEditionTransaction`
(`cristiane`, o evento e o `onde` acima, cronograma `entrega_no_local`
2027-01-28 08:30, `evento` 2027-01-28 09:00 até 18:00, `retorno_ao_estoque`
2027-01-30 10:00, um item de 1.200 do `BTG-000001`) e o envio é
`sendEventEditionTransaction(db, { id, expected_edicao, idempotency_key, customer_code }, cristiane, { criarSolicitacao: criarSolicitacaoDaEdicao(db, cristiane) })`:

```ts
it("3. enviar com itens cria a solicitação na mesma transação, e a edição guarda request_id e request_number", ...)
// customer_requests/{request_id}: title, description, destination e due_at iguais aos do unitário, type "retirada", request_number "PED-0001",
// status "open", event_edition_id === id; client_request_status/{request_id}.event_edition_id === id; stock_balances/bal-evento.qty_reserved === 1200;
// a edição: status "enviado", pedido.request_id === request_id, pedido.request_number === "PED-0001"; o evento edicao_enviada com payload.request_id === request_id
it("4. clique duplo: a mesma chave devolve a mesma solicitação sem segunda reserva; outra chave recusa 'A edição já foi enviada.'", ...)
// customer_requests.size === 1 e qty_reserved === 1200 depois das duas chamadas
it("5. saldo insuficiente: recusa com a frase de sempre e nada grava", ...)
// item de 2500: "Saldo insuficiente para o SKU BTG-000001. Disponível: 2000; solicitado: 2500."; a edição continua rascunho, pedido null, sem solicitação, qty_reserved 0
it("6. a edição só com coleta envia sem solicitação", ...)
// itens [], coleta.quantidade 300, cronograma só com evento e coleta_no_cliente: status "enviado", pedido null, sem solicitação, payload.request_id === null
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd C:\DEV\Dute\functions\wms; npm run build:test; node --test lib/domain/eventos/envio.test.js` e o `emulators:exec` do T1.
Expected: FAIL (`./envio.js` não existe; o envio grava `pedido` null).

- [ ] **Step 3: Implement `envio.ts`, the refactor and the callable**

A extração move para dentro de `createCustomerRequestInTransaction` tudo que
hoje antecede o `runTransaction` (`kind`, `input`, os ids, `inputHash`,
`total`, `description`, `eventId`), sem mudar o corpo. A linha de
`sendEventEdition` passa `{ criarSolicitacao: criarSolicitacaoDaEdicao(db, { ...profile, customer_code }) }`
como `deps`. Registre `lib/domain/eventos/envio.test.js` em `test:unit`.

- [ ] **Step 4: Run tests to verify they pass**

Run: os dois comandos do passo 2, mais `node --test lib/domain/operations.integration.test.js lib/customer-request.integration.test.js lib/domain/eventos/edicao.integration.test.js`
no mesmo `emulators:exec` (a extração não muda nada para quem chama).
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add functions/wms/src/domain/eventos/envio.ts functions/wms/src/domain/eventos/envio.test.ts functions/wms/src/domain/eventos/envio.integration.test.ts functions/wms/src/domain/operations.ts functions/wms/src/index.ts functions/wms/package.json
git commit -m "feat(wms): o envio da edição cria a solicitação na mesma transação"
```

### Task 3: o cancelamento pelo cliente cancela a solicitação

**Files:**
- Modify: `functions/wms/src/domain/eventos/envio.ts` (`cancelarEdicaoComSolicitacao`)
- Modify: `functions/wms/src/domain/eventos/edicao-gravacao.ts` (`cancelEventEditionTransaction`, o ramo `enviado`: `pedido.cancelado_em`)
- Modify: `functions/wms/src/index.ts` (a linha de `cancelEventEdition`: chama `cancelarEdicaoComSolicitacao` no lugar de `cancelEventEditionTransaction`)
- Test: `envio.integration.test.ts` (casos 7 a 10)

**Interfaces:**
- Consumes: `cancelEventEditionTransaction(db, input, actor)`, `lerEdicaoDoCliente`, `viewDaEdicao`, o tipo `CancelarEdicao` de `CancelarEdicaoSchema` (parte 2); `decideCustomerRequestTransaction` (`domain/operations.ts`).
- Produces:
  - `cancelarEdicaoComSolicitacao(db: Firestore, input: CancelarEdicao & { customer_code: string }, actor: OperationalActor & { customer_code: string }): Promise<{ id: string; resultado: "excluida" | "cancelada" }>` — lê a edição num `db.runTransaction` só de leitura com `lerEdicaoDoCliente`; em `enviado` com `pedido.request_id`, lê `customer_requests/{request_id}`: `open` → `decideCustomerRequestTransaction(db, { request_id, action: actor.role === "cliente" ? "cancel" : "reject", reason: input.motivo ?? undefined, expected_status: "open", idempotency_key: "evento-cancel:" + input.id }, actor)`; `cancelled` ou `rejected` → segue; qualquer outro → `failed-precondition` "A Dutelog já confirmou esta solicitação. Para mudar, fale com a equipe." (a frase de `decideCustomerRequestTransaction`); por fim `cancelEventEditionTransaction(db, input, actor)`. Fora de `enviado`, ou sem `pedido`, é só a transação da parte 2.
  - `cancelEventEditionTransaction` grava `pedido.cancelado_em` (ISO do instante) no ramo `enviado` quando `pedido` não é null; o resto como na parte 2.

- [ ] **Step 1: Write the failing tests**

```ts
it("7. o cliente cancela a enviada: a solicitação vai a cancelled, a reserva volta, o portal diz cancelled e a edição guarda pedido.cancelado_em", ...)
// cancelarEdicaoComSolicitacao(db, { id, idempotency_key: "cancela-1", customer_code }, cristiane) → "cancelada"; customer_requests.status e
// client_request_status.status "cancelled"; qty_reserved 0; a edição: status "cancelado", typeof pedido.cancelado_em === "string", pedido.request_id mantido
it("8. a coordenação cancela a enviada com motivo: a solicitação é recusada com o motivo", ...)
// manoel, motivo "Cliente adiou o evento": customer_requests.status "rejected", decision_reason "Cliente adiou o evento"
it("9. a solicitação já cancelada em Portal › Pedidos não trava o cancelamento da edição", ...)
// antes, como cancelCustomerOrder: decideCustomerRequestTransaction(db, { request_id, action: "cancel", expected_status: "open", idempotency_key: `cancel:${request_id}` }, cristiane)
// depois: cancelarEdicaoComSolicitacao resolve "cancelada" sem already-exists
it("10. a solicitação já aprovada em Pedidos recusa, e a edição continua enviada", ...)
// approve pelo manoel; a cristiane recebe failed-precondition "A Dutelog já confirmou esta solicitação. Para mudar, fale com a equipe."; status "enviado"
```

- [ ] **Step 2: Run tests to verify they fail**

Run: o `emulators:exec` do T1. Expected: FAIL (a função não existe).

- [ ] **Step 3: Implement**

A decisão da solicitação vem antes da transação da edição, de propósito: se a
segunda falhar, a edição continua `enviado` e a repetição a cancela (a decisão
repetida devolve o recibo); na ordem inversa, o armazém poderia aprovar a
solicitação de uma edição já cancelada.

- [ ] **Step 4: Run tests to verify they pass**

Run: o comando do passo 2. Expected: PASS nos casos 1 a 10.

- [ ] **Step 5: Commit**

```bash
git add functions/wms/src/domain/eventos/envio.ts functions/wms/src/domain/eventos/edicao-gravacao.ts functions/wms/src/domain/eventos/envio.integration.test.ts functions/wms/src/index.ts
git commit -m "feat(wms): cancelar a edição enviada cancela a solicitação"
```

### Task 4: `receiveOrderReturn` recusa o pedido de evento

**Files:**
- Modify: `functions/wms/src/domain/order-return.ts` (`problemaDoRetorno`, linhas 74 a 82)
- Test: `functions/wms/src/domain/order-return.test.ts` (um `assert` novo no primeiro `it`); `functions/wms/src/domain/order-return.integration.test.ts` (um `it` novo)

**Interfaces:**
- Consumes: `problemaDoRetorno(pedido)`, `receiveOrderReturnFlow(db, input, actor, agora)` de `domain/order-return.ts`.
- Produces: `problemaDoRetorno` devolve `"O retorno deste pedido é registrado na edição do evento."` quando `texto(pedido.event_edition_id)` não é vazio, logo depois da checagem do cliente e antes da do `retorno`; `receiveOrderReturnFlow` recusa com `failed-precondition` e a frase, sem criar `returns`.

- [ ] **Step 1: Write the failing tests**

No unitário, no primeiro `it`: `assert.equal(problemaDoRetorno({ customer_code: "BTG Pactual", event_edition_id: "ced_0123456789abcdef", retorno: { status: "a_receber" } }), "O retorno deste pedido é registrado na edição do evento.")`.
Na integração:

```ts
it("o pedido ligado a uma edição do evento não se recebe aqui, mesmo com o retorno a receber", async () => {
  await db.doc("orders/ord_118").update({ event_edition_id: "ced_0123456789abcdef" });
  const recusa = await rejection(receiveOrderReturnFlow(db, { order_id: "ord_118", items: [ITEM] }, wms, AGORA));
  assert.equal(recusa.code, "failed-precondition");
  assert.equal(recusa.message, "O retorno deste pedido é registrado na edição do evento.");
  assert.equal((await db.collection("returns").get()).size, 0);
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd C:\DEV\Dute\functions\wms; npm run build:test; node --test lib/domain/order-return.test.js; firebase emulators:exec --project demo-dute-operations --only firestore,storage,auth "node --test lib/domain/order-return.integration.test.js"`
Expected: FAIL (hoje o retorno a receber passa e a devolução nasce).

- [ ] **Step 3: Implement the check in `problemaDoRetorno`**

- [ ] **Step 4: Run tests to verify they pass**

Run: o comando do passo 2. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add functions/wms/src/domain/order-return.ts functions/wms/src/domain/order-return.test.ts functions/wms/src/domain/order-return.integration.test.ts
git commit -m "feat(wms): o retorno do pedido de evento é só pela edição"
```

### Task 5: a linha "Evento · nome · label" em Pedidos

**Files:**
- Modify: `artifacts/app/src/pages/customer-requests.tsx` (`CustomerRequest`, linhas 45 a 93: `event_edition_id?: string | null`; `requestTitle`, linhas 1178 a 1180)
- Test: `artifacts/app/src/pages/pedidos.evento.test.tsx` (novo; o bloco de `vi.mock`, o `servir`, o `beforeEach` e os helpers `linha` e `grupoParaAprovar` de `pedidos.aprovar.test.tsx`, linhas 27 a 207)

**Interfaces:**
- Consumes: `requestTitle`, `CustomerRequest` de `pages/customer-requests.tsx` (`pedidos.tsx` os importa na linha 132); `textosForaDaLista`, `violacoesDeAcessibilidade` de `src/test`.
- Produces: `requestTitle(request)` = `request.title || request.description || "Solicitação sem descrição"` quando `request.event_edition_id` existe; senão como hoje (`description || title || …`). A linha de "Para aprovar" da solicitação do evento diz o `title` ("Evento · B2B Conference DEMO-Banco Cerrado · 2027"); a lista do portal (`pages/client/shared.tsx`, `requestTitle`) já prefere o `title` e não muda.

- [ ] **Step 1: Write the failing test**

```ts
it("a solicitação do evento diz 'Evento · nome · label' em Para aprovar; a comum continua pela descrição", async () => {
  // estado.solicitacoes = [solicitacao("1042", 12), { ...solicitacao("evento", 1200), title: "Evento · B2B Conference DEMO-Banco Cerrado · 2027",
  //   description: "Evento B2B Conference DEMO-Banco Cerrado, edição 2027: entrega em Hotel Unique", event_edition_id: "ced_0123456789abcdef", items: [{ sku_code: "BTG-000001", quantity: 1200 }] }]
  const grupo = grupoParaAprovar();
  expect(linha("Evento · B2B Conference DEMO-Banco Cerrado · 2027")).toBeTruthy();
  expect(grupo.textContent).not.toContain("entrega em Hotel Unique");
  expect(linha("Pedido 1042")).toBeTruthy();
  expect(textosForaDaLista(grupo.outerHTML, [...PERMITIDOS, "Evento · B2B Conference DEMO-Banco Cerrado · 2027", /^Retirada · BTG Pactual · 1 item · 1\.200 un\.$/])).toEqual([]);
  expect(await violacoesDeAcessibilidade(grupo.outerHTML)).toEqual([]);
});
it("requestTitle prefere o título só na solicitação do evento", () => {
  expect(requestTitle({ id: "a", title: "T", description: "D" })).toBe("D");
  expect(requestTitle({ id: "a", title: "T", description: "D", event_edition_id: "ced_x" })).toBe("T");
});
```

`PERMITIDOS` é a lista do grupo em `pedidos.aprovar.test.tsx` (linha 1344), copiada.

- [ ] **Step 2: Run test to verify it fails**

Run: `cd C:\DEV\Dute\artifacts\app; npx vitest run src/pages/pedidos.evento.test.tsx`
Expected: FAIL (a linha diz a descrição; `event_edition_id` não compila no tipo).

- [ ] **Step 3: Implement the type and `requestTitle`**

- [ ] **Step 4: Run tests to verify they pass**

Run: o comando do passo 2, `npx vitest run src/pages/pedidos.aprovar.test.tsx src/pages/customer-requests.carregamento.test.tsx`
e `cd C:\DEV\Dute; corepack pnpm run typecheck`. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add artifacts/app/src/pages/customer-requests.tsx artifacts/app/src/pages/pedidos.evento.test.tsx
git commit -m "feat(app): a linha do pedido de evento em Pedidos diz o evento"
```

### Task 6: o id não entra pelo navegador; a régua e `customer-request` verdes

**Files:**
- Modify: `functions/wms/src/index.ts` (`CreateCustomerRequestSchema`, linhas 411 a 441: `event_edition_id: z.string().trim().min(1).max(120).optional()`; `createCustomerRequest`, linhas 6578 a 6593: a recusa logo depois do `safeParse`)
- Modify: `docs/superpowers/plans/2026-11-26-eventos.md` (a linha "Campo novo do pedido" das interfaces; a entrada de `envio.ts` no File Structure e as duas funções da parte 6 em "Funções do domínio" já estão lá e só se conferem)
- Test: `functions/wms/src/customer-request.integration.test.ts` (um `it` novo)

**Interfaces:**
- Consumes: `createCustomerRequest` (a callable de verdade, pelo `.run`, como o teste já faz).
- Produces: `createCustomerRequest` recusa `invalid-argument` `"O pedido de um evento nasce pelo envio da edição."` quando `event_edition_id` vem em `request.data`, antes de `requireCustomerScope` e do caminho do Agent Dute; o campo existe no schema para a recusa dizer o campo, nunca para passar.

- [ ] **Step 1: Write the failing test**

```ts
it("o id da edição do evento não entra pelo navegador: recusa com a frase e nada nasce", async () => {
  await assert.rejects(
    pedir({ type: "retirada", idempotency_key: "evento-pelo-navegador", destination: "Hotel Unique", event_edition_id: "ced_0123456789abcdef", items: [item(1)] }),
    (error: unknown) => {
      const erro = error as { code?: string; message?: string };
      assert.deepEqual([erro.code, erro.message], ["invalid-argument", "O pedido de um evento nasce pelo envio da edição."]);
      return true;
    },
  );
  assert.equal((await db.collection("customer_requests").get()).size, 0);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd C:\DEV\Dute\functions\wms; npm run build:test; firebase emulators:exec --project demo-dute-operations --only firestore,storage,auth "node --test lib/customer-request.integration.test.js"`
Expected: FAIL (hoje o campo é descartado pelo `z.object` e a recusa é a de saldo, `failed-precondition`).

- [ ] **Step 3: Implement the field and the refusal**

- [ ] **Step 4: Run the gates that the spec names for this part**

Run: `cd C:\DEV\Dute\functions\wms; npm run build:test; firebase emulators:exec --project demo-dute-operations --only firestore,storage,auth "node --test lib/customer-request.integration.test.js lib/domain/order-return.integration.test.js lib/billing-callables.integration.test.js lib/callables-auth.integration.test.js lib/callables-papeis.integration.test.js"`
Expected: PASS (a régua não muda: o pedido de evento se cobra na expedição
como qualquer pedido de saída; sem callable nova, a matriz fica igual). Depois
`cd C:\DEV\Dute; corepack pnpm run typecheck; npm --prefix functions/wms run test:unit; npm --prefix functions/wms run test:integration`.
Expected: PASS.

- [ ] **Step 5: Update the index and commit**

No índice, o acréscimo é só na linha "Campo novo do pedido", que passa a
citar também `CreateOperationalRequestInput` e
`createCustomerRequestInTransaction`, os dois em `domain/operations.ts`. O
resto já está lá e só se confere, sem duplicar: a entrada
`domain/eventos/envio.ts` (parte 6) do File Structure e, em "Funções do
domínio", as duas da parte 6, `createCustomerRequestInTransaction(transaction, db, pedido, actor)`
(extraída em `domain/operations.ts`) e `cancelarEdicaoComSolicitacao(db, input, actor)`
(`envio.ts`).

```bash
git add functions/wms/src/index.ts functions/wms/src/customer-request.integration.test.ts docs/superpowers/plans/2026-11-26-eventos.md
git commit -m "feat(wms): o id da edição do evento não entra pelo navegador"
```

### Pronto quando

No emulador, pelos testes: a edição da DEMO-Banco Cerrado é enviada e nasce `PED-0001`
ligado a ela, com a reserva, o título e o prazo da entrega no local; o clique
duplo não duplica; o saldo insuficiente não grava nada; o cliente cancela e a
reserva volta; `receiveOrderReturn` recusa o pedido de evento; Pedidos › Para
aprovar diz o evento. `customer-request`, `order-return`, a régua e o CI
inteiro verdes; nenhuma tela nova nesta parte.

## Executado, revisto e corrigido (30/11/2026)

A execução fez seis commits, um por tarefa. Uma revisão independente olhou o
resultado por quatro lentes e achou 18 pontos: 15 confirmados, 1 plausível e
2 do crítico de completude. A correção veio em 10 commits: sete correções de
código, cada uma com o teste que falhava antes, dois testes que passavam por
motivo errado e os planos. Uma verificação independente conferiu cada achado.
Para cada correção das Functions, ela rodou o código sem a correção, e o
teste novo falhou em todas. O texto acima muda nos pontos abaixo. Os nomes
novos estão no índice.

**A aprovação.** A solicitação de um evento só se aprova pela confirmação da
edição. `decideCustomerRequestTransaction` ganhou o quarto parâmetro,
`DecideCustomerRequestOptions` (`{ eventEdition?: { edition_id } }`). Sem a
opção, o approve recusa "O pedido de um evento se aprova na confirmação da
edição.". Com a opção de outra edição, recusa "O pedido não é desta edição.".
Isso vale para Pedidos, para a tela antiga de Solicitações e para o PATCH da
API, e nenhum deles passa a opção. Sem a recusa, a aprovação deixava a edição
em `enviado` para sempre. Até a parte 7, o "Aprovar" da linha "Evento · …"
recusa, e a coordenação só recusa o pedido do evento. O caso 2 e o caso 10
passam `{ eventEdition: { edition_id } }`, e o caso 13 confere a recusa.

**O cancelamento.**
- O ramo `enviado` de `cancelEventEditionTransaction` lê a solicitação na
  transação. Enquanto ela não está cancelada nem recusada, recusa "A edição
  mudou em outra aba". Assim, um envio que entra depois da leitura da porta
  não deixa mais a edição cancelada com a solicitação aberta e a reserva presa
  (caso 14).
- Na porta, quando uma decisão entra entre a leitura e o decide, a pessoa lê a
  frase do estado de agora, e não a técnica do decide (casos 15 e 16).
- Quando a cliente e a coordenação cancelam ao mesmo tempo, quem perde a
  decisão lê "A edição já foi cancelada." e não grava a edição. O autor e o
  motivo da edição ficam os da solicitação (caso 21).
- A solicitação que não existe não trava o cancelamento (caso 17).

**O envio.** O código e o nome dos itens vêm do estoque de agora, de
`client_inventory`, por `tamanhoETipoDosItens`, que agora devolve
`SkuNoEstoque`. Se o código do cliente de um item mudou depois que ele entrou
no evento, o envio recusa: "O item <nome> mudou no estoque depois que entrou
no evento: tire e escolha de novo." (caso 18). Sem isso, o envio regravava no
estoque o código velho do rascunho e, depois de uma zeragem, reservava outro
produto. Se só o nome mudou, o envio passa, e a solicitação leva o nome do
estoque (caso 19).

**A solicitação acompanha a edição.** `camposDaSolicitacao` dá o título, a
descrição, o destino e o prazo. Ela fica em `edicao.ts`, ao lado de
`descricaoDaEdicao`, que `edicao-gravacao.ts` reexporta. Depois do envio, um
patch do onde, do cronograma, do label ou do evento regrava os quatro campos
em `customer_requests` e `client_request_status`, na mesma transação e só
quando mudam (caso 20). O pedido e o acompanhamento ficam para a parte 7.

**O app.**
- Devoluções não lista o pedido de evento, que volta pela edição
  (`retornoAReceber`).
- "Há saldo interno do SKU … sem localização física." vai ao toast, e não ao
  campo Local: `campoDaMensagem` casa a palavra inteira.
- O teste de Pedidos confere que a linha "Evento · …" está dentro do grupo
  Para aprovar.

**Os testes.** O teste do T6 semeia o estoque. Sem a guarda, o pedido
nasceria, e o "nada nasce" passa a provar a recusa.

**Conferido.**
- O "Pronto quando", pelos testes:
  - caso 3: a `PED-0001` ligada à edição, a reserva de 1.200, o título, o
    destino e o prazo;
  - caso 4: o clique duplo;
  - caso 5: o saldo insuficiente;
  - caso 7: a cliente cancela e a reserva volta;
  - os testes de `order-return` e o `pedidos.evento.test.tsx`.
- As suítes, depois das correções:
  - o `test:integration` inteiro de `functions/wms`, 1.039 de 1.039, duas
    vezes;
  - o `test:unit`, 846 de 846;
  - os dois typechecks;
  - os testes do app que tocam Pedidos, o formulário do evento e Devoluções,
    119 de 119.
- Depois da última correção (o caso 21), os testes dos eventos e o
  `customer-request`: 54 de 54.

**Para a parte 7 e para o Leonardo.**
- O plano da parte 7 tem a seção "O que a parte 6 deixou para esta parte".
- A entrega de um pedido de evento ainda aceita "retorno pela Dutelog"
  (`setOrderDelivery`). Recusar ou não é decisão do Leonardo. Como a parte 6
  não cria pedido de evento, nada acontece hoje.
- A regravação da solicitação não tem evento próprio em `events`. Fica o
  `evento.edicao_salva` da edição.
- Uma projeção antiga só com `cod_cliente`, sem `client_item_code`, faria o
  envio recusar sem que o item tenha mudado. Os gravadores de hoje gravam o
  `client_item_code`.
- O "Excluir rascunho" aberto antes do envio e confirmado depois cancela a
  edição enviada e a solicitação dela, e mostra "Rascunho excluído". É
  herança da parte 2, e o estado fica consistente.
- `tools/corrigir-codigo-do-produto` não olha os rascunhos, e a zeragem não
  para com um rascunho que tem itens. Nos dois casos, o envio recusa o item
  que mudou.
