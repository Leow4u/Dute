# Eventos · parte 8: a ficha da Armazenagem (momentos, correção, equipe, fotos e documentos)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** o Guilherme registra a edição pela Armazenagem: cada momento com
hora, fim e observação, a correção da hora digitada errada, a entrega do
pedido feita pela própria ficha (a remessa sai e chega), a equipe e o
veículo, as fotos por momento e os documentos; a coordenação retira a foto
anexada por engano; o cliente lê tudo depois (parte 11).

**Architecture:** o domínio em `functions/wms/src/domain/eventos/momentos.ts`
(regras puras e a transação do registro; a entrega encadeia
`advanceWarehouseTaskTransaction` antes, como `completeOrderSeparation`) e
`equipe.ts` (CAS por `edicao`, sem recibo, como o `patch`); três callables
de uma linha no `index.ts` (`registerEventMoment`, `saveEventEditionTeam` e
`removeEventPhoto`, a retirada de foto, cujo domínio entra em `arquivos.ts`,
da parte 3); a ficha `/eventos/edicao?id=` no shell v3
(`pages/evento.tsx` lê a edição e os `events` dela ao vivo pelas regras,
`pages/evento-view.tsx` só desenha), com as regras da tela em
`lib/eventos/ficha.ts`. As fotos e os documentos usam as callables da parte
3 e sobem pelo SDK (`compactarFoto`, `enviarComProgresso`), com o nome e o
caminho de `lib/eventos/arquivos.ts` (parte 3). A agenda da parte 7 e
Pedidos ganham o link para a ficha.

**Tech Stack:** TypeScript, zod (`genkit`), firebase-admin, `node --test`
com o emulador; React, wouter, react-query, Firebase Storage, vitest, jsdom
e axe-core no app.

**Spec:** `docs/superpowers/specs/2026-11-26-eventos-design.md`, seções "O
cronograma", "Os status e quem move cada um", "As callables", "O registro
dos momentos", "Fotos e documentos", "As telas › Armazenagem" (a ficha, o
link da agenda e o "Evento" de Pedidos), "Limites e mensagens" e "Decisões
do Leonardo" (a 16, a retirada de foto). Índice:
`docs/superpowers/plans/2026-11-26-eventos.md`.
Prancha: `docs/mockups/EventosWmsFicha.dc.html` (os textos dela são os da
lista do teste; ela não desenha o botão de retirar a foto, que segue o de
remover foto do Receber) e `EventosWmsLista.dc.html` (os rótulos dos links
da agenda).

## Global Constraints

As do índice. Nesta parte, ainda: `retorno_ao_estoque` não se registra por
`registerEventMoment` (é a parte 9) e a ficha não tem o bloco do retorno,
"Preço fechado" nem o botão "Fechar edição" (partes 9 e 10): a linha "Fechar
a edição" mostra só o que falta, como dado. O `feito` da entrega com pedido
é escrito pelo gancho `shipping:delivered` da parte 7 (`confirmacao.ts`),
nunca por esta parte: `registerEventMoment` roda as transições e depois só
acrescenta a observação. A hora que veio do pedido ou do retorno não se
corrige. O `suporte` abre a ficha e não vê ação nenhuma. Em `rascunho`, a
ficha só mostra os dados e "Anexar"; em `enviado`, "Anexar" e os "Editar"
do previsto e de "Onde"; "Registrar", "Registrar fim" e "Adicionar fotos"
só de `confirmado` a `retornado`, a janela do servidor. A agenda e Pedidos
ligam para a ficha nesta parte; o "Fechar edição" da agenda abre a ficha,
que ganha o botão na parte 10. O "Evento" do pedido em Pedidos não depende
da Operação: o `event_edition_id` vem da solicitação da linha, nunca de
`orders:em_aberto`, que só existe com `OPERACAO_LIBERADO` (falso na
produção). A hora do previsto só é obrigatória na entrega no local, e só no
envio e nas mudanças depois dele (decisão 12 da spec): `previsto.hora` pode
vir `null` em qualquer momento (na entrega no local, só no rascunho), e
todo texto da ficha que mostra o previsto mostra então só o dia. No
"Editar" do previsto a Hora é opcional na tela em todo momento: a entrega
no local sem hora é recusada pelo servidor (`failed-precondition`, "Informe
a data e a hora da entrega no local"), e o diálogo mostra a frase e fica
aberto. O `feito` não muda: `inicio` e `fim` continuam instantes inteiros.
A foto anexada por engano sai por `removeEventPhoto` (decisão 16 da spec,
revista em 27/11/2026): só a coordenação (owner, admin, interno) retira,
pelo gate `requireOperationsCoordinator`, e o `wms` não retira nem a que
anexou; vale na edição aberta, que para a foto é de `confirmado` a
`retornado` (em `fechado` e `cancelado`, "A edição já está fechada."; a
foto que não está em `fotos`, "Foto não encontrada."); o registro sai de
`fotos` com `updated_*`, sem subir a `edicao` (decisão 14), o arquivo fica
no bucket, como o do documento retirado, e a retirada grava o evento
`evento.foto_retirada` e o recibo `evento.foto.remove`.

## Review Focus

1. A remessa já em `dispatched` (saiu, não chegou): a ficha roda só o passo
   `delivered`; a repetição com outra chave não cria segundo `op_advance_`
   nem segunda SAÍDA (T5, casos 7 e 8).
2. `corrigir` em `entrega_no_local` com `origem: pedido`: `inicio` recusa
   com a frase; só `observacao` aceita, grava `corrigido_em` e não mexe no
   `inicio` (T5, caso 4).
3. Duas pessoas registram o mesmo momento: a segunda chamada com `inicio`
   recusa "Montagem já foi registrado." e nada grava (T5, caso 1).
4. O `fim` anterior ao `inicio` recusa, no registro e na correção (T1).
5. A foto que subiu e a callable que falhou: o arquivo fica no bucket sem
   registro, a tela avisa pelo toast e "Tentar de novo" chama só a callable
   com o mesmo `arquivo` e a mesma chave (T5, caso 4 da página).
6. O previsto sem hora (decisão 12 da spec): a linha da ficha diz só o dia;
   o "Editar" do previsto manda `hora: null` e leva os outros momentos como
   foram lidos; em Entrega no local a Hora vazia vai do mesmo jeito, e a
   recusa é a do servidor (`failed-precondition`, "Informe a data e a hora
   da entrega no local"), mostrada no diálogo, que fica aberto (T4,
   `ficha.test.ts`; T5, o caso do previsto sem hora da página).
7. A retirada de foto (decisão 16 da spec): só a coordenação retira, na
   callable (`requireOperationsCoordinator`) e no domínio
   (`problemaParaRetirarFoto`), e o `wms` não retira nem a que anexou; a
   `edicao` não sobe; nada se apaga no bucket; a repetição da chave devolve
   o mesmo, sem segundo evento; a foto que já saiu recusa `not-found` "Foto
   não encontrada.", também na repetição do anexo dela (T6: o caso 11 de
   `arquivos.integration.test.ts` e a linha `removeEventPhoto` da matriz).

## Conferido contra o código e corrigido antes da execução (01/12/2026)

O rascunho abaixo foi escrito antes das partes 2 a 7. A sessão da parte 8
o conferiu contra a `main` no `a8d34be1`, que tem a parte 7. A conferência
foi feita por um revisor só, que leu o código e confirmou cada item. O que
segue vale por cima do texto das tarefas, do Review Focus e do "Pronto
quando".

**Os comandos**

1. Tudo roda no worktree `C:\DEV\Dute\.claude\worktrees\eventos-parte-04-teste`,
   na branch `claude/eventos-parte-08`. Troque todo `cd C:\DEV\Dute` por esse
   caminho, com `\functions\wms` ou `\artifacts\app` quando for o caso. O
   `npm --prefix` roda na raiz do worktree. Nada se edita nem roda em
   `C:\DEV\Dute`. Não crie `.env.local`.
2. Antes de todo `firebase emulators:exec` e de todo `test:integration`, no
   mesmo comando: `$env:PATH = "$env:JAVA_HOME\bin;$env:PATH"`. O Java 21
   está só no `JAVA_HOME`. Se aparecer "port taken", não mate o processo da
   outra sessão: use um `firebase.json` só de emuladores no scratchpad, com
   outras portas, e `--config`.
3. Mais de um arquivo de integração vai num único
   `node --test --test-concurrency=1 …`. Vale a linha `ℹ pass`/`ℹ fail`. O
   "Timed out" depois de "Script exited successfully" não é falha. No
   `test:integration` inteiro (uns 19 minutos), três casos oscilam:
   `inbound-cancel`, "duas últimas guardas" e "duas pessoas concluem". Para
   confirmar uma falha deles, rode o arquivo sozinho.
4. A saída do `build:test` não pode ter `error TS`. Antes de cada commit das
   Functions, rode `npm run typecheck` em `functions\wms`. No app, no lugar
   de `corepack pnpm run typecheck`, que trava aqui, rode `npx tsc --build`
   na raiz e `npx tsc -p tsconfig.json --noEmit` em `artifacts\app`. O vitest
   roda por arquivo, com `npx vitest run`.
5. Cada commit leva um segundo
   `-m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"`.

**T1 (`momentos.ts`)**

6. O tipo do momento é `MomentoView` (`edicao.ts:458`): não existe tipo
   `Momento`. O `FeitoDoMomento.origem` é `OrigemDoFeito` (`dominio.ts:73`).
7. A validação vem antes das transições da remessa. Fora da transação, leia
   a edição e a remessa e rode `problemaDoRegistro` com o status da remessa
   lido ali. Só depois, e só com `input.entrega`, rode as transições. A
   transação da edição confere tudo de novo. Sem isso, o avanço recusaria com
   "Informe o motorista antes de confirmar a saída." no lugar de "Informe
   quem levou e a placa." (caso 7).
8. Mais três recusas em `problemaDoRegistro`, todas sem `corrigir`:
   - `entrega` com a remessa `delivered`: "Entrega no local já foi
     registrado.";
   - `observacao` ou `entrega` sem `feito` e sem `inicio`: "Registre o início
     de <Rótulo> antes da observação." A entrega com pedido em
     `ready_to_dispatch` ou `dispatched` é exceção, porque o gancho grava o
     `feito`;
   - `entrega` fora de `entrega_no_local` com pedido: "Só a entrega no local
     com pedido leva quem levou e a placa.".
9. `inicio` e `fim` se gravam como `new Date(x).toISOString()`, como
   `arquivos.ts:540`. Eles se comparam por `Date`.
10. O recibo guarda o resultado sem `edition`, porque ela tem o contato no
    local. As duas rotas releem a edição depois, como `confirmacao.ts:494-495`.
    O recibo se lê fora da transação, para pular as transições na
    repetição, e de novo como primeira leitura dentro dela
    (`confirmacao.ts:548`).
11. `lerEdicao` começa com a guarda `idDeDocumento` (`edicao-gravacao.ts:114`)
    e recusa `not-found` "Edição não encontrada.".
12. A remessa se lê com `where("order_id", "==", id)`, e o filtro de
    `cancelled` fica na memória, como `pick-progress.ts:1197-1198`. Isso não
    pede índice composto.
13. Os rótulos começam pelo artigo em minúscula: "o início", "o fim", "quem
    levou", "a placa" e "quem recebeu". O mapa da chamada é
    `{ observacao: "a observação do momento" }`. A recusa do `corrigir` sem
    versão é "Informe a versão da edição para corrigir". Os testes seguem
    esses textos.
14. Duas pessoas que entregam ao mesmo tempo, com outro "quem recebeu", usam
    a mesma chave derivada da tarefa. A segunda lê "A chave de idempotência
    já foi usada com outro conteúdo.". Fica assim.

**T2 (`equipe.ts`)**

15. `expected_edicao: 0` recusa "Informe a versão da edição"
    (`edicao.ts:226`). As observações de 2001 caracteres recusam "As
    observações da Dutelog passam de 2000 caracteres", no plural. Os
    limites vêm de `LIMITES.equipeTexto`, `LIMITES.veiculo` e
    `LIMITES.observacoes` (`dominio.ts:87`, `:96-97`). Os rótulos ficam em
    minúscula.
16. A equipe só se salva de `confirmado` a `retornado`. Em `rascunho` e
    `enviado`, ela recusa "A edição ainda não foi confirmada.". Senão, o
    salvamento da coordenação subiria a `edicao`, e o salvamento automático
    do cliente recusaria "A edição mudou em outra aba". A ficha só mostra o
    "Editar" da equipe dentro dessa mesma janela.

**T3 (callables e wrappers)**

17. Em `lib/wms/eventos.test.ts`, o objeto `chamadas` (135) ganha as duas
    entradas antes de `archiveClientEvent`, que fica por último. O
    `toHaveLength` passa a 10, e o describe passa a "as dez chamadas…". No
    T6, o comprimento passa a 11 e o describe a "as onze…".
18. O `index.ts` importa `RegistrarMomentoSchema`,
    `registerEventMomentTransaction`, `SalvarEquipeSchema` e
    `saveEventEditionTeamTransaction`. As callables entram depois de
    `confirmEventEdition`. O JSDoc não leva o texto `onCall(`.
19. No app, `ResultadoDoRegistro` usa o `FeitoDoMomentoView` que já existe
    (`tipos.ts:85`). Os tipos novos entram depois dos da parte 7.

**T4 (a ficha, a agenda e Pedidos)**

20. A tabela de rotas do teste é a `ROUTE_ACCESS` de `modules.test.ts`
    (`/eventos` na 86), e a do código é a `MERGED_SCREEN_PATHS` (936).
    `/eventos/edicao` não entra na tabela "grupo ativo", que monta o menu sem
    a liberação. O teste dele fica no `it` da 275, ao lado da 281, com a
    liberação:
    `getActiveModule(getNavigationForProfileRole("admin", null, false, false, true), "/eventos/edicao").label`
    é "Eventos". A ficha também tem uma regra própria de título em
    `EXTRA_RULES` de `document-title.ts`, com o nome do evento ou "Evento".
21. Toda chamada de `salvarEdicao` da coordenação na ficha (Onde, Separar até
    e o previsto) leva `customer_code: edicao.customer_code`. Sem ele, a
    edição de outro cliente que não a BTG recusa "Edição não encontrada.".
    As asserções da página conferem o campo.
22. `rotuloDaFichaNaAgenda(status, papel)` usa o status da linha no lugar do
    grupo, porque cada status cai num grupo só. O `podeConfirmar` e o
    "Confirmar" ficam. O `papel` é uma prop nova de `EventosView`.
23. O destino do pedido na agenda e na ficha:
    - "Ver pedido" (`hrefDaBancada`, `separacao.ts:15`) só vai até
      `separado`. Depois da entrega, a bancada perde o pedido da fila.
    - "Romaneio" (`hrefDoRomaneio`, `romaneio.ts:88`) aparece com o pedido
      já separado.
    - A edição `cancelado` não leva link para o pedido.
    - Toda linha ganha o link da ficha.
24. Os testes da parte 7 que mudam:
    - `eventos-view.test.tsx:181-192`: o rascunho sem ação e o "Ver pedido"
      para `/pedidos`;
    - `:194-200`: o alinhamento. Toda linha tem a célula das ações, e as
      larguras fixas ficam;
    - `:202-209`: a cancelada, que fica só com "Abrir";
    - `eventos.test.tsx:213-219`: o "Ver pedido" do wms.

    O clique em "Abrir" se confere pelo `href`, ou pelo `memoryLocation` com
    `record` (`wouter/memory-location`).
25. Para o upload, o "Anexar" usa `tipoDoArquivo(file)` (`anexos.ts:27`),
    como `enviar-anexo.ts:26`, e não `file.type`: o .xlsx sem tipo seria
    recusado. A nova tentativa que sobe o mesmo arquivo recebe
    `storage/unauthorized`, porque a regra só cria o que não existe. Esse
    erro conta como "já subiu", como `enviar-anexo.ts:31-35`, nas fotos e nos
    documentos. O `arquivo` e a chave de cada foto se guardam entre as
    tentativas. É isso que faz o Review Focus 5 valer no uso real.
26. O que o plano não definia:
    - `EventoLido`, em `ficha.ts`: `id`, `type`, `title`, `occurred_at` e
      `actor.name`;
    - o `quem` de "Pedido confirmado" e de "Separado": a view não tem
      `confirmada_por` nem `separado_por`, então a linha só diz quando;
    - o `dado` de cada momento: a coleta com a quantidade, a entrega com o
      comprovante, a equipe na montagem e no evento;
    - a ficha sem `?id=` ou de edição que não existe: "Edição não
      encontrada.".
27. O que já existe e se reusa:
    - na leitura, `referenciaDaEdicao` e `edicaoDaLeitura` (`leitura.ts:167`,
      `:267`) e `idDaEdicaoNaBusca` (`navegacao.ts:21`), com a guarda do
      formato `ced_` antes do `doc()`;
    - nas datas, `formatarDia` e `formatarInstante` (`cronograma.ts:118`,
      `:133`);
    - na falha da leitura ao vivo, `FalhaAoVivo` e `FaixaAoVivo` com
      `novaTentativaDe`;
    - nos dados de teste, `src/test/eventos-demo-cerrado.ts` e
      `src/test/eventos-agenda.ts`.
28. A asserção "sem ação" confere que nenhum botão ou link diz "Registrar",
    "Registrar fim", "Registrar momento", "Adicionar fotos", "Adicionar",
    "Anexar" ou "Editar". O `acoesPrincipais` só conta o botão primário
    cheio.
29. O "Editar" do previsto manda o cronograma como `MomentoPrevistoSchema`
    (`.strict()`), sem o `feito`. Ele reusa `linhasDoFormulario`,
    `cronogramaDasLinhas` e `comIdsGravados` (`cronograma.ts:55-98`).
30. O "Evento" em Solicitações fica fora da condição de "Ver em Pedidos"
    (`customer-requests.tsx:1755`). `useParaQuandoDoPedido`
    (`pedidos.tsx:1450`) passa a devolver objeto, e o `OrderRow` muda junto.
    `pedidos.evento.test.tsx` ganha um mock parcial de `@/lib/liberacao`, com
    `importOriginal`.

**T5 (integração e página)**

31. Os ajudantes vêm de `confirmacao.integration.test.ts`, não de
    `areas-de-passagem`, que cria a solicitação comum. São estes: o
    `beforeEach` (70-98), `demoCerrado` (133), `enviar` (153), `confirmar` (167),
    `confirmadaComPedido` (271), `separadaPelaBancada` (279), `avancar` (254)
    e os atores (51-54).
32. Caso 10: "o wms registra na edição de outro cliente". O cliente não passa
    da porta, e a linha da matriz cobre isso.
33. O "já tem índice" da consulta das remessas sai: é uma igualdade só.

**T6 (retirar a foto)**

34. O que o T6 usa existe e bate com o código. `RetirarFoto` e
    `ResultadoDaRetiradaDaFoto` entram em `tipos.ts` depois de
    `ResultadoDaFoto` (248).

**Pronto quando**

35. A conferência é pelos testes, com o emulador nos do domínio, e por uma
    prévia estática da ficha, como na parte 7. O app não roda contra o
    emulador, porque o `.env.local` derruba o vitest. As fotos da ficha vão
    para `docs/mockups/eventos-wms-ficha/` com o OK do Leonardo: o rascunho,
    o enviado e o no evento, mais as duas da retirada. A prancha difere em
    três pontos: o "Retorno ao estoque e contagem", o bloco "Onde" com
    "Pedido enviado" e o preço. O PR leva as diferenças como perguntas.
36. Com o "Evento começou" registrado pela ficha, a pergunta 6 da parte 7, o
    "Entregue no local", se resolve. O PR a fecha. O histórico lê todos os
    `events` da edição, sem limite, inclusive cada salvamento. O "Registrar"
    no contador do Início fica para a parte 9.

---

### Task 1: `momentos.ts`, as regras do registro e a transação

**Files:**
- Create: `functions/wms/src/domain/eventos/momentos.ts`
- Modify: `functions/wms/src/domain/eventos/edicao.ts` (`ROTULO_DO_CAMPO` ganha `inicio` → "o início", `fim` → "o fim", `entrega.quem_levou` → "quem levou", `entrega.placa` → "a placa", `entrega.quem_recebeu` → "Quem recebeu"; `momento_id` → "o momento" já está lá desde a parte 3; a `observacao` fica fora do mapa global: a callable passa `{ observacao: "A observação do momento" }` no terceiro argumento de `entradaDe`, porque a parte 9 dá à mesma chave o rótulo do retorno)
- Test: `functions/wms/src/domain/eventos/momentos.test.ts` (`test:unit`, ao fim da lista)
- Test: `functions/wms/src/domain/eventos/momentos.integration.test.ts` (T5; escreva os casos 1 a 7 já aqui, para dirigir a transação)

**Interfaces:**
- Consumes: `ROTULO_DO_MOMENTO`, `podeTransitar`, `StatusDaEdicao`, `TipoDeMomento` de `./dominio.js` (parte 1); `entradaDe<T>(schema: z.ZodType<T>, raw: unknown, rotulos?: Record<string, string>): T` (o mapa da chamada prevalece sobre `ROTULO_DO_CAMPO`), `viewDaEdicao`, `EdicaoView` de `./edicao.js` e `createEventoEvent` de `./eventos-auditoria.js` (parte 2); `EDICOES_COLLECTION`, `OPERATIONS_COLLECTION`, `actorRef(actor: OperationalActor): ActorRef` e `type ActorRef = { uid: string; name: string | null; role: string }` de `./edicao-gravacao.js` (parte 2; o `ActorRef` é o tipo de `registrado_por`, importado de lá, sem reexportar nem copiar); `advanceWarehouseTaskTransaction`, `readRows`, `OperationalActor` de `../operations.js`; o gancho da parte 7 dentro de `advanceWarehouseTaskTransaction` (`shipping:delivered` grava `pedido.entregue_em`, `entregue_por`, `comprovante`, o `feito` de `entrega_no_local` com `origem: "pedido"` e `status: "no_evento"`).
- Produces:
  - `RegistrarMomentoSchema` (`.strict()`): `edition_id` 1..120, `momento_id` `^mo_[0-9a-f]{8}$`, `inicio` e `fim` ISO (`z.string().datetime({ offset: true })`) nullish, `observacao` ≤300 nullish, `entrega: { quem_levou 1..120, placa 1..20, quem_recebeu ≤120 nullish }` opcional, `corrigir` boolean opcional, `expected_edicao` int ≥1 opcional, `idempotency_key` 8..200; `refine`: ao menos um entre `inicio`, `fim`, `observacao` e `entrega` ("Informe o início, o fim ou a observação"); `corrigir` exige `expected_edicao` ("Informe expected_edicao para corrigir"). `type RegistrarMomento`.
  - `type FeitoDoMomento = { inicio: string; fim: string | null; observacao: string | null; origem: "registro" | "pedido" | "retorno"; registrado_por: ActorRef; registrado_em: string; corrigido_em: string | null }`.
  - `type StatusDaRemessa = "nao_separado" | "ready_to_dispatch" | "dispatched" | "delivered"`; `statusDaRemessa(remessa: Record<string, unknown> | null): StatusDaRemessa` (null → `nao_separado`).
  - `problemaDoRegistro(edicao: EdicaoView, momento: Momento, input: RegistrarMomento, remessa: StatusDaRemessa | null): string | null`, a primeira recusa, nesta ordem: `fechado`/`cancelado` → "A edição já está fechada."; `rascunho`/`enviado` → "A edição ainda não foi confirmada."; tipo `retorno_ao_estoque` → "O retorno ao estoque é registrado em Registrar o retorno."; com `corrigir`: sem `feito` → "<Rótulo> ainda não foi registrado."; `feito.origem !== "registro"` e `inicio` ou `fim` → "A hora de <Rótulo> veio do pedido: só a observação muda." (ou "…veio do retorno…"); sem `corrigir`: `inicio` com `feito` já gravado → "<Rótulo> já foi registrado."; `fim` sem `feito` e sem `inicio` → "Registre o início de <Rótulo> antes do fim."; `fim` com `previsto.ate` nulo e tipo fora de `outro` → "<Rótulo> não tem fim previsto."; `fim` com `feito.fim` → "O fim de <Rótulo> já foi registrado."; `entrega_no_local` com pedido: `remessa === "nao_separado"` → "O pedido ainda não foi separado."; `ready_to_dispatch`/`dispatched` sem `entrega` → "Informe quem levou e a placa."; por fim, `fim` menor que o `inicio` que vale → "O fim de <Rótulo> está antes do início.". O rótulo do `outro` é o `rotulo` dele.
  - `feitoDepoisDoRegistro(feito: FeitoDoMomento | null, input: RegistrarMomento, por: ActorRef, agora: string): FeitoDoMomento` (puro): `inicio` cria o `feito` com `origem: "registro"`; `fim` é a segunda escrita; `corrigir` reescreve `inicio`, `fim` e `observacao` (os que vieram), mantém `origem` e grava `corrigido_em: agora`; só `observacao` troca só ela.
  - `statusDepoisDoRegistro(status: StatusDaEdicao, tipo: TipoDeMomento, comPedido: boolean): StatusDaEdicao`: `confirmado`, sem pedido, tipo `entrega_no_local` ou `evento` → `no_evento`; o resto fica.
  - `lerEdicao(transaction: Transaction, db: Firestore, editionId: string): Promise<{ ref: DocumentReference; data: Record<string, unknown> }>` — a leitura da equipe, de qualquer cliente; `not-found` "Edição não encontrada." (as partes 9, 10 e 13 a consomem daqui).
  - `registerEventMomentTransaction(db: Firestore, input: RegistrarMomento, actor: OperationalActor): Promise<{ id: string; momento_id: string; status: StatusDaEdicao; feito: FeitoDoMomento; entrega: { dispatched: boolean; delivered: boolean } | null; edition: EdicaoView }>`:
    - recibo `op_evento_momento_<digest({ edition: edition_id, momento: momento_id, nonce: idempotency_key })>`, `kind` `evento.moment.register` (`evento.moment.correct` com `corrigir`), lido antes de tudo: mesma chave e mesmo `input_hash` → o mesmo resultado; outro hash → `already-exists` "A chave de idempotência já foi usada com outro conteúdo.";
    - a entrega, antes da transação da edição: tipo `entrega_no_local`, `pedido.order_id`, sem `corrigir` e a remessa (`shipments` `where order_id ==`, fora de `cancelled`) em `ready_to_dispatch` ou `dispatched` → `advanceWarehouseTaskTransaction(db, { task_uid: "shipping:<id>", expected_status: "ready_to_dispatch", idempotency_key: "evento:<edition_id>:shipping:<id>:ready_to_dispatch", operation: { carrier: "Dutelog", driver_name: quem_levou, vehicle_plate: placa } }, actor)` e depois `expected_status: "dispatched"` com `{ proof_reference: quem_recebeu || "Entrega própria Dutelog", delivery_notes: "Recebido pelo cliente." }` (a chave derivada da tarefa: a repetição acha o mesmo `op_advance_`); só o segundo passo quando já está `dispatched`;
    - a transação: `lerEdicao`; `expected_edicao` dado e diferente → `failed-precondition` "A edição mudou em outra aba"; o momento pelo id (`not-found` "Momento não encontrado."); `problemaDoRegistro` → `failed-precondition`; grava `cronograma` com o momento trocado, `status` por `statusDepoisDoRegistro`, `edicao + 1`, `updated_*`; eventos: `evento.momento_registrado { edition_id, momento_id, tipo, inicio, fim, origem }` ou `evento.momento_corrigido { edition_id, momento_id, de: { inicio, fim }, para: { inicio, fim } }`, e `evento.edicao_no_evento { edition_id, order_id: null, entregue_em: inicio }` quando o status mudou aqui; o recibo por último.

- [ ] **Step 1: Write the failing unit test**

`momentos.test.ts` (node:test, puro), com a DEMO-Banco Cerrado como edição (sete
momentos, `montagem` com `ate: "19:00"`, `desmontagem` sem `ate`):

```ts
it("a entrada: sem início, fim, observação nem entrega recusa; corrigir sem expected_edicao recusa; chave extra recusa; a observação de 301 caracteres, com { observacao: 'A observação do momento' } na chamada, recusa 'A observação do momento passa de 300 caracteres'", ...)
it("as recusas dizem o momento", () => {
  assert.equal(problemaDoRegistro(fechada, montagem, { ...base, inicio: T1 }, null), "A edição já está fechada.");
  assert.equal(problemaDoRegistro(confirmada, retorno, { ...base, inicio: T1 }, null), "O retorno ao estoque é registrado em Registrar o retorno.");
  assert.equal(problemaDoRegistro(confirmada, montagem, { ...base, fim: T2 }, null), "Registre o início de Montagem antes do fim.");
  assert.equal(problemaDoRegistro(confirmada, desmontagemIniciada, { ...base, fim: T2 }, null), "Desmontagem e coleta não tem fim previsto.");
  assert.equal(problemaDoRegistro(confirmada, montagemIniciada, { ...base, inicio: T1 }, null), "Montagem já foi registrado.");
  assert.equal(problemaDoRegistro(confirmada, montagemIniciada, { ...base, fim: ANTES_DE_T1 }, null), "O fim de Montagem está antes do início.");
  assert.equal(problemaDoRegistro(separada, entrega, { ...base, inicio: T1 }, "nao_separado"), "O pedido ainda não foi separado.");
  assert.equal(problemaDoRegistro(separada, entrega, { ...base, inicio: T1 }, "ready_to_dispatch"), "Informe quem levou e a placa.");
  assert.equal(problemaDoRegistro(noEvento, entregaDoPedido, { ...base, corrigir: true, expected_edicao: 3, inicio: T1 }, "delivered"), "A hora de Entrega no local veio do pedido: só a observação muda.");
  assert.equal(problemaDoRegistro(noEvento, entregaDoPedido, { ...base, corrigir: true, expected_edicao: 3, observacao: "Doca B" }, "delivered"), null);
});
it("o feito: início uma vez, fim como segunda escrita, a correção com corrigido_em e a origem de sempre", ...)
it("o status: confirmado sem pedido vira no_evento no primeiro entre entrega no local e evento; com pedido e nos outros fica", () => {
  assert.equal(statusDepoisDoRegistro("confirmado", "evento", false), "no_evento");
  assert.equal(statusDepoisDoRegistro("confirmado", "montagem", false), "confirmado");
  assert.equal(statusDepoisDoRegistro("confirmado", "evento", true), "confirmado");
  assert.equal(statusDepoisDoRegistro("retornado", "entrega_de_volta", true), "retornado");
});
it("statusDaRemessa: sem remessa é nao_separado; o status da remessa em minúsculas nos outros", ...)
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd C:\DEV\Dute\functions\wms; npm run build:test; node --test lib/domain/eventos/momentos.test.js`
Expected: FAIL (módulo não existe).

- [ ] **Step 3: Implement `momentos.ts`, the `ROTULO_DO_CAMPO` entries and register the test in `test:unit`**

As regras puras acima da transação, sem Firestore; `digest` e `clean`
locais como em `count-rounds.ts`, e `actorRef` de `./edicao-gravacao.js`
(sem cópia local); a leitura da remessa e as transições fora da
`db.runTransaction` da edição (uma `runTransaction` por passo, como
`concluirDeOndeEsta` em `pick-progress.ts`).

- [ ] **Step 4: Run tests to verify they pass**

Run: o comando do passo 2, e os casos 1 a 7 de T5 pelo `emulators:exec` de T5.
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add functions/wms/src/domain/eventos/momentos.ts functions/wms/src/domain/eventos/momentos.test.ts functions/wms/src/domain/eventos/momentos.integration.test.ts functions/wms/src/domain/eventos/edicao.ts functions/wms/package.json
git commit -m "feat(wms): o registro, o fim e a correção de cada momento da edição, com a entrega do pedido"
```

### Task 2: `equipe.ts`, a equipe e as observações da Dutelog

**Files:**
- Create: `functions/wms/src/domain/eventos/equipe.ts`
- Modify: `functions/wms/src/domain/eventos/edicao.ts` (`ROTULO_DO_CAMPO`: `equipe.estoquistas` → "Os estoquistas", `equipe.do_cliente` → "A equipe do cliente", `equipe.veiculo` → "O veículo", `equipe.contato_no_local` → "O contato no local", `observacoes_dutelog` → "As observações da Dutelog")
- Test: `functions/wms/src/domain/eventos/equipe.test.ts` (`test:unit`)

**Interfaces:**
- Consumes: `entradaDe`, `viewDaEdicao` (parte 2); `createEventoEvent` (parte 2); `actorRef` de `./edicao-gravacao.js` (parte 2, para os `updated_*`); `lerEdicao` (T1); `edicaoAberta` (parte 1).
- Produces:
  - `SalvarEquipeSchema` (`.strict()`): `edition_id` 1..120, `expected_edicao` int ≥1, `equipe: { estoquistas ≤120, do_cliente ≤120, veiculo ≤60, contato_no_local ≤120 }` (todos nullable) opcional, `observacoes_dutelog` ≤2000 nullish opcional; `refine`: um dos dois ("Informe a equipe ou as observações"). `type SalvarEquipe`.
  - `saveEventEditionTeamTransaction(db: Firestore, input: SalvarEquipe, actor: OperationalActor): Promise<{ id: string; edicao: number; edition: EdicaoView }>` — `lerEdicao`; `!edicaoAberta(status)` → `failed-precondition` "A edição já está fechada."; `expected_edicao !== edicao` → "A edição mudou em outra aba"; grava `equipe` inteira (o campo vazio vira `null`) e/ou `observacoes_dutelog`, `edicao + 1`, `updated_*`; evento `evento.edicao_salva { edition_id, event_id, criada: false, itens, momentos }`. Sem recibo: o CAS é a proteção, como o `patch`.

- [ ] **Step 1: Write the failing test**

`equipe.test.ts` (puro): `entradaDe(SalvarEquipeSchema, …)` com `veiculo` de
61 caracteres lança `invalid-argument` "O veículo passa de 60 caracteres";
`observacoes_dutelog` de 2001 → "As observações da Dutelog passa de 2000
caracteres"; sem `equipe` nem `observacoes_dutelog` → "Informe a equipe ou
as observações"; `expected_edicao: 0` → "Informe expected_edicao"; chave extra → `invalid-argument`.

- [ ] **Step 2: Run test to verify it fails**

Run: `cd C:\DEV\Dute\functions\wms; npm run build:test; node --test lib/domain/eventos/equipe.test.js`
Expected: FAIL.

- [ ] **Step 3: Implement `equipe.ts` and register the test**

- [ ] **Step 4: Run test to verify it passes**

Run: o comando do passo 2. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add functions/wms/src/domain/eventos/equipe.ts functions/wms/src/domain/eventos/equipe.test.ts functions/wms/src/domain/eventos/edicao.ts functions/wms/package.json
git commit -m "feat(wms): a equipe, o veículo e as observações da Dutelog na edição"
```

### Task 3: as duas callables, a matriz e os wrappers

**Files:**
- Modify: `functions/wms/src/index.ts` (duas linhas no bloco "Eventos", depois de `confirmEventEdition` da parte 7)
- Modify: `functions/wms/src/callables-papeis.integration.test.ts` (duas linhas na `MATRIZ`, ao lado de `receiveOrderReturn`)
- Modify: `artifacts/app/src/lib/wms/eventos.ts` (dois wrappers; `CALLABLES_DOS_EVENTOS` ganha os dois nomes)
- Modify: `artifacts/app/src/lib/eventos/tipos.ts` (os tipos espelhados: `RegistrarMomento`, `FeitoDoMomento`, `Equipe`, `SalvarEquipe`, `ResultadoDoRegistro`)
- Test: `artifacts/app/src/lib/wms/eventos.test.ts` (dois `it` novos)

**Interfaces:**
- Consumes: `getProfile`, `requireWarehouseWrite`, `PROJECT_ID`, `db` do `index.ts`; `assertEventosLiberado` (parte 1); `entradaDe` (parte 2); `ARMAZEM`, `SO_ARMAZEM` da matriz; `functionsDoApp`, `firebaseApp`, `semCamposVazios`, `erroDaCallable` (parte 2).
- Produces: `export const registerEventMoment = onCall(async (request) => { const profile = await getProfile(request); requireWarehouseWrite(profile); assertEventosLiberado(PROJECT_ID); return registerEventMomentTransaction(db, entradaDe(RegistrarMomentoSchema, request.data ?? {}, { observacao: "A observação do momento" }), profile); });` e `saveEventEditionTeam`, igual, com `saveEventEditionTeamTransaction` e `SalvarEquipeSchema` (sem o terceiro argumento: as chaves da equipe estão em `ROTULO_DO_CAMPO`); na matriz, `registerEventMoment: { passam: ARMAZEM, recusa: SO_ARMAZEM }` e `saveEventEditionTeam: { passam: ARMAZEM, recusa: SO_ARMAZEM }`; no app, `registrarMomento(entrada: RegistrarMomento): Promise<ResultadoDoRegistro>` e `salvarEquipe(entrada: SalvarEquipe): Promise<{ id: string; edicao: number; edition: EdicaoView }>`.

- [ ] **Step 1: Write the failing tests**

Em `eventos.test.ts` do app: `registrarMomento({ …, entrega: { quem_levou: "Rafael", placa: "DUTE-001", quem_recebeu: undefined } })` chama `httpsCallable(…, "registerEventMoment")` e a entrada não tem a chave `quem_recebeu`; `salvarEquipe` chama `"saveEventEditionTeam"` e mantém `veiculo: null` (o null vai de propósito: os quatro campos de `equipe` estão na lista dos `null` aceitos do índice); `CALLABLES_DOS_EVENTOS` contém os dois nomes.

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd C:\DEV\Dute\artifacts\app; npx vitest run src/lib/wms/eventos.test.ts src/lib/platform-lists.test.ts` e
`cd C:\DEV\Dute\functions\wms; npm run build:test; firebase emulators:exec --project demo-dute-operations --only firestore,storage,auth "node --test lib/callables-papeis.integration.test.js"`
Expected: FAIL (os wrappers não existem; a matriz tem linhas sem callable; `platform-lists` não acha as duas no `index.ts`).

- [ ] **Step 3: Implement the two callables, the matrix lines, the wrappers and the types**

- [ ] **Step 4: Run tests to verify they pass**

Run: os do passo 2, mais `node --test lib/callables-auth.integration.test.js` no mesmo `emulators:exec` e `cd C:\DEV\Dute; corepack pnpm run typecheck`. Expected: PASS (quem passa do papel recebe `failed-precondition` da liberação no emulador, não `permission-denied`).

- [ ] **Step 5: Commit**

```bash
git add functions/wms/src/index.ts functions/wms/src/callables-papeis.integration.test.ts artifacts/app/src/lib/wms/eventos.ts artifacts/app/src/lib/wms/eventos.test.ts artifacts/app/src/lib/eventos/tipos.ts
git commit -m "feat(wms): as callables do registro dos momentos e da equipe da edição"
```

### Task 4: a ficha `/eventos/edicao` na v3, com os momentos, as fotos e os documentos, e os links da agenda e de Pedidos

**Files:**
- Create: `artifacts/app/src/lib/eventos/ficha.ts`
- Test: `artifacts/app/src/lib/eventos/ficha.test.ts`
- Create: `artifacts/app/src/pages/evento.tsx` (a página: leituras, diálogos, envios), `artifacts/app/src/pages/evento-view.tsx` (a tela por props, sem leitura)
- Test: `artifacts/app/src/pages/evento-view.test.tsx` (textos e `axe`)
- Modify: `artifacts/app/src/App.tsx` (o `telaSobDemanda("pages/evento", …)` ao lado dos de Pedidos, ~linha 82; `protectedRoute("/eventos/edicao", Evento)` antes de `protectedRoute("/eventos", Eventos)` da parte 7, os dois sob `EVENTOS_LIBERADO`)
- Modify: `artifacts/app/src/lib/modules.ts` (`ROUTE_ACCESS`, ~linha 940: `{ path: "/eventos/edicao", roles: WMS_ROLES }`, com o comentário "a ficha da edição, aberta pela agenda; o suporte só lê"), `artifacts/app/src/lib/modules.test.ts` (`ROUTE_ACCESS` ~linha 74: `["/eventos/edicao", ["owner", "admin", "interno", "wms", "suporte"]]`; o menu acende em "Eventos", ~linha 301)
- Modify: `artifacts/app/src/lib/document-title.ts` (`EXTRA_RULES`, ~linha 31: `{ path: "/eventos/edicao", label: "Edição do evento" }`) e `document-title.test.ts` (`["/eventos/edicao", "Dutelog | Edição do evento"]`)
- Modify: `artifacts/app/src/lib/wms-v3.ts` (`"/eventos/edicao"` logo depois de `"/eventos"`, com o comentário "Eventos, parte 8: a ficha da edição") e `wms-v3.test.ts` (o array exato termina em `"/eventos", "/eventos/edicao"`)
- Modify: `artifacts/app/src/lib/eventos/agenda.ts` e `agenda.test.ts` (parte 7: `LinhaDaAgenda` ganha `href` e perde `orderId`, que só servia ao "Ver pedido" da agenda; o rótulo do link por grupo e papel, `rotuloDaFichaNaAgenda`)
- Modify: `artifacts/app/src/pages/eventos-view.tsx` e `eventos-view.test.tsx` (parte 7: a ação de cada linha fora de "Para confirmar" vira o link à ficha, com o rótulo do grupo e do papel; "Para confirmar" ganha "Abrir" ao lado de "Confirmar"; "Ver pedido" sai da linha e fica na ficha), `artifacts/app/src/pages/eventos.tsx` e `eventos.test.tsx` (parte 7: o clique no link abre a ficha; a página repassa a linha e o papel)
- Modify: `artifacts/app/src/pages/pedidos.tsx` ("Evento" na linha de "Para aprovar" da solicitação com `event_edition_id` e nas de "Para separar" e "Para entregar" do pedido com ele; o `event_edition_id` do pedido vem da solicitação da linha, pelo `customer_request_id` da tarefa (`order.requestId`), como o "Para quando": da lista das solicitações (`requests`) para quem a lê e, para quem não a lê, da leitura por id de `customer_requests/{requestId}` em `useParaQuandoDoPedido`, cujo mapeamento passa a devolver também o `event_edition_id`; a leitura `orders:em_aberto` (`entregas`) não muda: só existe com `OPERACAO_LIBERADO`, falso na produção) e `artifacts/app/src/pages/customer-requests.tsx` ("Evento" no detalhe da solicitação com `event_edition_id`, ao lado de "Ver em Pedidos"), os dois só com `EVENTOS_LIBERADO`
- Test: `artifacts/app/src/pages/pedidos.evento.test.tsx` (parte 6: um `it` com o `href`; o `it` da parte 6 ganha "Evento" na lista permitida, porque o `vi.mock` de `@/lib/liberacao` vale para o arquivo inteiro) e `artifacts/app/src/pages/customer-requests-detalhe.test.tsx` (o link no detalhe; o arquivo não confere lista de textos hoje: se conferir na hora de executar, a lista ganha "Evento")

**Interfaces:**
- Consumes: `ROTULO_DO_STATUS`, `ROTULO_DO_MOMENTO`, `TIPOS_DE_MOMENTO`, `edicaoAberta` de `@workspace/dominio` (parte 1); `EdicaoView`, `StatusDaEdicao`, `MomentoView` (o momento lido: `previsto.hora: string | null`, `null` quando a pessoa não deu a hora) e `MomentoPrevisto` (a linha do `patch.cronograma`: `hora?: string | null`) de `lib/eventos/tipos.ts` (parte 2); `salvarEdicao({ id, expected_edicao, patch })` (parte 2, o `patch` da coordenação: `onde` e `cronograma` em `enviado` e `confirmado`, `separar_ate` em `confirmado` e `separado`), `anexarFoto(entrada: { edition_id: string; arquivo: string; momento_id: string; legenda?: string; instante?: string; idempotency_key: string })`, `anexarDocumento(entrada: { edition_id: string; customer_code?: string; arquivo: string; nome: string; momento_id?: string; idempotency_key: string })` (parte 3), `registrarMomento`, `salvarEquipe` (T3) de `lib/wms/eventos.ts`; de `lib/eventos/arquivos.ts` (parte 3), `nomeDoArquivo(prefixo: "ft" | "dc" | "an", tipo: string, aleatorio?: () => Uint8Array): string | null`, `caminhoDoArquivoDaEdicao(uso: "foto" | "documento" | "anexo", customerCode: string, editionId: string, arquivo: string): string` e `problemaDoArquivoDaEdicao(arquivo: { type: string; size: number }, uso: "foto" | "documento"): string | null`; `FotoDaEdicao`, `DocumentoDaEdicao` de `lib/eventos/tipos.ts` (parte 3); da parte 7, `LinhaDaAgenda`, `linhaDaAgenda`, `GrupoDaAgenda`, `podeConfirmar(role)` (`lib/eventos/agenda.ts`) e `EventosView` (`pages/eventos-view.tsx`); `WMS_OPERATOR_ROLES` de `lib/modules.ts`; `EVENTOS_LIBERADO` de `lib/liberacao.ts` (parte 1); `CustomerRequest.event_edition_id` (`pages/customer-requests.tsx`, parte 6), `OrderGroup.requestId` (o `customer_request_id` da tarefa, `lib/warehouse-ops/orders.ts`) e `useParaQuandoDoPedido` (`pages/pedidos.tsx`: a solicitação do pedido lida por id, para quem não lê a lista); `useDocumento`, `useLeitura` de `lib/operacao/leitura.ts`; `compactarFoto`, `enviarComProgresso` de `lib/envio-de-fotos.ts` e `useEnvioDeFotos` de `lib/carregando/use-envio-de-fotos.ts`; `useTentativaDaEscrita`, `avisoDoErroDaEscrita`, `desfechoDoErro` de `lib/carregando/`; `BotaoDeAcao`, `CarregandoTela`, `CarregandoNaRegiao`, `LinhaDeEstado`, `FalhaNaLeitura`; `canOperateWarehouse` de `lib/permissions.ts`; `pedidoDaBusca` só como nome do parâmetro (`/pedidos/separar?pedido=<order_id>`, `/pedidos/romaneio?pedido=<order_id>`).
- Produces (`lib/eventos/ficha.ts`, puro, datas em `America/Sao_Paulo`):
  - `type LinhaDaFicha = { id: string; titulo: string; previsto: string | null; feito: string | null; quem: string | null; dado: string | null; fotos: number; acao: "registrar" | "registrar_fim" | "editar" | "editar_separar_ate" | "ver_pedido" | null; momento_id: string | null }`.
  - `linhasDaFicha(edicao: EdicaoView, papel: string): LinhaDaFicha[]` — a primeira linha, com `pedido`, pelo status: "Pedido enviado" em `enviado` (a solicitação já está em `pedido`, o pedido aprovado ainda não: `dado` o número da solicitação, `pedido.request_number`, "PED-0007"; `feito` null e sem ação, porque a confirmação fica na agenda) e "Pedido confirmado" de `confirmado` em diante (`dado` "PED-0007 · 100 itens · 2.000 peças", `feito` a `confirmada_em`, `acao` `editar_separar_ate` só em `confirmado` e `separado`, a janela do `patch` do `separar_ate`, e só para owner, admin e interno); depois "Separado" (com `pedido.separado_em`: "no armazém", "38 volumes · lacre 88412", `acao` `ver_pedido`), um por momento do `cronograma` na ordem dele (o rótulo de `ROTULO_DO_MOMENTO` ou o `rotulo` do `outro`), e "Fechar a edição" (`previsto` "vira história", `dado` = `oQueFalta`, sem ação nesta parte).
  - `textoDoPrevisto(momento): string` = "previsto 28/01 05:00 · Faria Lima" (`local` quando há) ou "previsto 28/01 10:00 às 19:00" (`ate` quando há); com a `hora` `null`, só o dia: "previsto 28/01", "previsto 28/01 · Faria Lima" e, com `ate`, "previsto 28/01 até 19:00" (decisão 12 da spec, só a entrega no local exige a hora); `textoDoFeito(feito): string | null` = "28/01 10:05 às 18:40", "começou 29/01 08:00" (sem fim, com `ate` previsto ou `outro`) ou "28/01 05:10"; `textoDasFotos(n): string | null` = null, "1 foto", "6 fotos".
  - `acaoDoMomento(momento, status: StatusDaEdicao, opera: boolean): LinhaDaFicha["acao"]` — fora de `confirmado`..`retornado` ou sem `opera`: null; `retorno_ao_estoque`: null; sem `feito`: `registrar`; `feito` sem `fim` e (`ate` ou `outro`): `registrar_fim`; senão `editar`.
  - `oQueFalta(edicao): string | null` = "Faltam desmontagem, retorno e entrega de volta" / "Falta a entrega de volta" / null (os momentos sem `feito`, nesta ordem e com estes nomes: "coleta", "entrega no local", "montagem", "evento", "desmontagem", "retorno", "entrega de volta", o `rotulo` do `outro`). A função é desta parte e mora aqui: a parte 10 a estende neste arquivo para `oQueFalta(edicao, preco?)` (os momentos sem `feito`, as fotos do retorno e o preço, numa conta só), e a agenda dela a consome daqui.
  - `fotosPorMomento(fotos): Map<string, number>`; `historicoDaEdicao(events: readonly EventoLido[]): Array<{ id: string; titulo: string; linha: string }>` ordenado por `occurred_at` desc, `linha` = "Guilherme · 29/01 08:02"; uma linha por evento lido, sem agrupar: os `evento.edicao_salva` aparecem um a um (decisão 13 da spec: um a cada gravação, também no salvamento automático do formulário do cliente; agrupar na tela fica para depois).
  - `hrefDaFicha(id: string): string` = `/eventos/edicao?id=<id>` (o link da agenda e de Pedidos). O nome, o caminho e a recusa do arquivo não moram aqui: são `nomeDoArquivo`, `caminhoDoArquivoDaEdicao` e `problemaDoArquivoDaEdicao` de `lib/eventos/arquivos.ts` (parte 3).
  - `podeEditarPrevisto(papel, status): boolean` = owner, admin ou interno em `enviado` ou `confirmado`. O mesmo critério acende o "Editar" de "Onde".
- Produces (`pages/evento-view.tsx`): `EventoView(props: PropsDaFicha)` com `estado: { fase: "carregando" } | { fase: "falha"; erro } | { fase: "pronta"; edicao: EdicaoView; linhas; historico; fotos }`, `opera: boolean`, `editaPrevisto: boolean` (`podeEditarPrevisto(papel, status)`, que acende o "Editar" do previsto de cada momento e o de "Onde"), os `on*` dos seis diálogos ("Registrar", "Registrar fim", "Editar" do feito, "Editar" do previsto e do "Separar até", "Editar" de "Onde", "Editar" da equipe), `onAdicionarFotos(momento_id, files)`, `onAnexar(file, momento_id | null)`, o envio em curso (`EnvioDeFotos`) e as recusas por diálogo. Com `opera`, as ações seguem o status, como no servidor: "Anexar" em toda edição aberta (`edicaoAberta`, de `rascunho` a `retornado`), e é a única em `rascunho`, onde a ficha só mostra os dados; em `enviado`, também os "Editar" de `editaPrevisto` (o previsto e "Onde"); de `confirmado` a `retornado`, também "Registrar momento" e "Adicionar fotos" no cabeçalho, o "Adicionar" das Fotos, as ações de `acaoDoMomento` ("Registrar", "Registrar fim" e o "Editar" do feito) e o "Editar" da equipe; em `fechado` e `cancelado`, nenhuma. O bloco "Onde" (o local, o endereço, o contato e o telefone) tem "Editar" com `editaPrevisto`; o diálogo pede Local, Endereço, Contato e Telefone (o "Contato no local" fica no bloco "Equipe e veículo", como na prancha). O `input` das fotos: `accept="image/*" multiple capture="environment"`.
- Produces (`lib/eventos/agenda.ts`, parte 7, modificado): `LinhaDaAgenda` ganha `href: string`, que `linhaDaAgenda` preenche com `hrefDaFicha(view.id)` (importado de `./ficha`), e perde `orderId`: o "Ver pedido" sai da agenda e fica na ficha, que lê o pedido da própria edição; `rotuloDaFichaNaAgenda(grupo: GrupoDaAgenda, papel: string | null | undefined): string` = "Registrar" em `em_andamento` só para quem opera (`WMS_OPERATOR_ROLES`), "Fechar edição" em `para_fechar` só para a coordenação (`podeConfirmar(papel)`: owner, admin e interno) e "Abrir" no resto: em `para_confirmar`, `proximos`, `rascunhos` e `fechados` para todos e, para os outros papéis, também em `em_andamento` e `para_fechar` (os rótulos da prancha `EventosWmsLista.dc.html`; quem não pode registrar ou fechar vê "Abrir", como a spec diz).
- Produces (`pages/eventos-view.tsx`, parte 7, modificado): `EventosView` ganha `papel: string | null` (o de quem lê, que `pages/eventos.tsx` repassa de `useAppUser`); a ação de cada linha fora de "Para confirmar" é o link `linha.href` com `rotuloDaFichaNaAgenda(grupo, papel)`, inclusive na linha do rascunho ("Abrir": a ficha do rascunho só com "Anexar"); a linha de "Para confirmar" tem "Abrir" ao lado de "Confirmar" (sem `podeConfirmar`, só "Abrir"); "Ver pedido" sai da linha da agenda e fica na ficha, na linha "Separado".
- Produces (`pages/pedidos.tsx`, `pages/customer-requests.tsx`): com `EVENTOS_LIBERADO`, a solicitação e o pedido com `event_edition_id` têm o link "Evento" → `hrefDaFicha(event_edition_id)`: em Pedidos, na linha de "Para aprovar" (`LinhaParaAprovar`) e nas de "Para separar" e "Para entregar" (`OrderRow`, com o `event_edition_id` da solicitação do pedido, pelo `order.requestId`: o da lista das solicitações para a coordenação e o da leitura por id de `useParaQuandoDoPedido` para quem não lê a lista; as duas leituras existem com e sem `OPERACAO_LIBERADO`, e `orders:em_aberto` não muda); em Solicitações, no detalhe da solicitação (`RequestDetail`), ao lado de "Ver em Pedidos". Sem o campo, nada muda na linha.

- [ ] **Step 1: Write the failing tests**

`ficha.test.ts` (vitest) com a DEMO-Banco Cerrado no estado da prancha (`no_evento`,
coleta, entrega e montagem feitas, o evento começado):

```ts
it("as linhas na ordem da prancha: pedido, separado, os sete momentos e fechar", () => {
  expect(linhasDaFicha(demoCerrado, "admin").map((l) => l.titulo)).toEqual(["Pedido confirmado", "Separado", "Coleta no cliente", "Entrega no local", "Montagem", "Evento", "Desmontagem e coleta", "Retorno ao estoque Dutelog", "Entrega de volta no cliente", "Fechar a edição"]);
  expect(linhasDaFicha(demoCerrado, "admin").map((l) => l.acao)).toEqual([null, "ver_pedido", "editar", "editar", "editar", "registrar_fim", "registrar", null, "registrar", null]);
  expect(linhasDaFicha(demoCerrado, "suporte").map((l) => l.acao)).toEqual([null, "ver_pedido", null, null, null, null, null, null, null, null]);
});
it("o previsto e o feito como a prancha escreve", () => {
  expect(textoDoPrevisto(coleta)).toBe("previsto 28/01 05:00 · Faria Lima");
  expect(textoDoPrevisto(montagem)).toBe("previsto 28/01 10:00 às 19:00");
  expect(textoDoFeito(montagem.feito)).toBe("28/01 10:05 às 18:40");
  expect(textoDoFeito(evento.feito)).toBe("começou 29/01 08:00");
  expect([textoDasFotos(0), textoDasFotos(1), textoDasFotos(6)]).toEqual([null, "1 foto", "6 fotos"]);
});
it("o previsto sem hora diz só o dia: a hora só é obrigatória na entrega no local", () => {
  const montagemSemHora = { ...montagem, previsto: { ...montagem.previsto, hora: null } };
  expect(textoDoPrevisto({ ...coleta, previsto: { ...coleta.previsto, hora: null } })).toBe("previsto 28/01 · Faria Lima");
  expect(textoDoPrevisto(montagemSemHora)).toBe("previsto 28/01 até 19:00");
  expect(textoDoPrevisto({ ...montagemSemHora, previsto: { ...montagemSemHora.previsto, ate: null } })).toBe("previsto 28/01");
});
it("o que falta: os momentos sem feito, e nada quando tudo foi registrado", () => {
  expect(oQueFalta(demoCerrado)).toBe("Faltam desmontagem, retorno e entrega de volta");
  expect(oQueFalta(soEntregaDeVolta)).toBe("Falta a entrega de volta");
  expect(oQueFalta(tudoFeito)).toBeNull();
});
it("o link da ficha", () => {
  expect(hrefDaFicha("ced_0123456789abcdef")).toBe("/eventos/edicao?id=ced_0123456789abcdef");
});
it("em rascunho e enviado nenhuma linha tem ação: o registro é de confirmado a retornado, e o Separar até, de confirmado e separado", () => {
  expect(linhasDaFicha(rascunho, "admin").map((l) => l.acao).filter(Boolean)).toEqual([]);
  expect(linhasDaFicha(enviadaComSolicitacao, "admin").map((l) => l.acao).filter(Boolean)).toEqual([]);
});
it("a primeira linha: em enviado, 'Pedido enviado' com o número da solicitação, sem feito e sem ação; de confirmado em diante, 'Pedido confirmado'", () => {
  expect(linhasDaFicha(enviadaComSolicitacao, "admin")[0]).toMatchObject({ titulo: "Pedido enviado", dado: "PED-0007", feito: null, acao: null });
  expect(linhasDaFicha({ ...enviadaComSolicitacao, status: "confirmado", separar_ate: "2027-01-26" }, "admin")[0]).toMatchObject({ titulo: "Pedido confirmado", acao: "editar_separar_ate" });
});
```

A `enviadaComSolicitacao` é a DEMO-Banco Cerrado em `enviado`: o `pedido` só com a
solicitação (`request_id` e `request_number: "PED-0007"`, o resto nulo), e
`confirmada_em` e `separar_ate` nulos. A parte 10 dá ao `tudoFeito` uma
foto em `retorno_ao_estoque` quando as fotos do retorno entram na conta de
`oQueFalta`. O nome e o caminho dos arquivos são testados na parte 3
(`arquivos.test.ts`). O previsto sem hora é testado em cópias dos momentos:
a DEMO-Banco Cerrado continua com a hora em todos.

`evento-view.test.tsx`, no molde de `estoque-mapa-mover-view.test.tsx`
(`renderToStaticMarkup` dentro de `Router ssrPath="/eventos/edicao"`; as
camadas do `BotaoDeAcao` fora da lista derrubam o teste): cinco estados, a
DEMO-Banco Cerrado em `no_evento` (a prancha), uma edição `confirmado` sem pedido, uma
`fechado`, uma `rascunho` e uma `enviado` (com a solicitação em `pedido`);
`foraDaLista(html, PERMITIDOS)` é `[]`, com a lista literal da
prancha: "Voltar a Eventos", "B2B Conference DEMO-Banco Cerrado", "No evento", "BTG
Pactual · edição 2027 · 28 e 29/01 · Hotel Unique · PED-0007 separado ·
lacre 88412", "Romaneio", "Adicionar fotos", "Registrar momento", "A edição,
momento a momento", "o previsto pelo cliente e o feito pela Dutelog",
"Pedido confirmado", "PED-0007 · 100 itens · 2.000 peças", "Separar até
26/01", "Editar", "Separado", "no armazém", "38 volumes · lacre 88412", "Ver
pedido", os oito rótulos de `ROTULO_DO_MOMENTO`, os textos de
`textoDoPrevisto`/`textoDoFeito`, "Guilherme", "1 foto", "6 fotos", "4
fotos", "Comprovante de entrega", "—", "Registrar", "Registrar fim", "Fechar
a edição", "vira história", "Faltam desmontagem, retorno e entrega de
volta", "Fotos", "11 até agora", "Adicionar", "Ver as 11 fotos",
"Documentos", "Anexar", "Layout do evento", "· cliente", "Abrir", "Equipe e
veículo", "Estoquistas", "Do cliente", "Veículo", "Contato no local",
"Histórico", os títulos dos `events` e as linhas "Guilherme · 29/01 08:02";
e, do bloco "Onde" (a spec o pede; a prancha não o desenha), "Onde",
"Local", "Endereço", "Contato", "Telefone" e o local, o endereço e o
contato do fixture, e, da primeira linha da `enviado` (a prancha só desenha
a `no_evento`), "Pedido enviado" e o número da solicitação, "PED-0007";
`violacoesDeAcessibilidade(html)` é `[]` nos cinco; o `input` das fotos tem
`capture="environment"`; o "Editar" de "Onde" aparece na `confirmado` e na
`enviado`, para quem edita o previsto; na `rascunho`, a única ação é
"Anexar"; na `enviado`, "Anexar" e os "Editar" do previsto e de "Onde", sem
"Registrar", "Registrar fim", "Registrar momento", "Adicionar fotos",
"Adicionar" nem o "Editar" da equipe, e a primeira linha diz
"Pedido enviado" e "PED-0007", sem "Pedido confirmado" e sem ação; em
`fechado` e para quem não opera não há botão de ação
(`acoesPrincipais(html)` é `[]` além de "Romaneio" e "Ver pedido").

O previsto sem hora entra na `confirmado` sem pedido, não na DEMO-Banco Cerrado: a
Montagem dela vem com `previsto.hora: null` (o dia 28/01 e o `ate` 19:00),
e a linha diz "previsto 28/01 até 19:00", só com o dia.

Na agenda (os testes da parte 7): `agenda.test.ts` confere que
`linhaDaAgenda(view, …).href` é `"/eventos/edicao?id=<id>"`, perde as
asserções de `orderId` (o campo sai) e confere `rotuloDaFichaNaAgenda` nos
seis grupos e nos cinco papéis de `WMS_ROLES`: "Registrar" em `em_andamento`
para owner, admin, interno e wms, e "Abrir" para o suporte; "Fechar edição"
em `para_fechar` para owner, admin e interno, e "Abrir" para o wms e o
suporte; "Abrir" nos outros quatro grupos para todos. Em
`eventos-view.test.tsx` (com `papel: "admin"`), "Ver pedido" sai da lista
da agenda e entram "Abrir", "Registrar" e "Fechar edição", o link de cada
grupo tem o `href` da ficha ("Abrir" ao lado de "Confirmar" em Para
confirmar, "Abrir" em Próximos e no rascunho, "Registrar" em Em andamento,
"Fechar edição" em Para fechar), e sem `podeConfirmar` a linha enviada tem
só "Abrir"; com `papel: "wms"`, Para fechar tem "Abrir"; com
`papel: "suporte"`, Em andamento e Para fechar têm "Abrir";
`eventos.test.tsx` clica em "Abrir" e chega a `/eventos/edicao?id=ced_1`.
Em Pedidos, um `it` em `pedidos.evento.test.tsx`, com `EVENTOS_LIBERADO`
verdadeiro e `OPERACAO_LIBERADO` falso no mock de `@/lib/liberacao` (como
na produção: o link não depende da Operação): a solicitação do evento em
"Para aprovar" e o pedido dela em "Para separar" (a tarefa com o
`customer_request_id` dela) têm "Evento" com
`href="/eventos/edicao?id=ced_0123456789abcdef"`, e a solicitação comum não
tem; com o papel `wms`, que não lê a lista das solicitações, o pedido tem o
mesmo link pela leitura por id (o `useDocumento` simulado devolve a
solicitação com o `event_edition_id`). O `it` da parte 6 no mesmo arquivo
("a solicitação do evento diz 'Evento · nome · label' em Para aprovar; …")
ganha "Evento" na lista de `textosForaDaLista`, ao lado de `...PERMITIDOS`
e "Evento · B2B Conference DEMO-Banco Cerrado · 2027", porque o `vi.mock` de
`@/lib/liberacao` vale para o arquivo inteiro. Em
`customer-requests-detalhe.test.tsx`, com o mesmo mock de `@/lib/liberacao`,
o detalhe da solicitação do evento tem o mesmo link.

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd C:\DEV\Dute\artifacts\app; npx vitest run src/lib/eventos/ficha.test.ts src/pages/evento-view.test.tsx src/lib/wms-v3.test.ts src/lib/modules.test.ts src/lib/document-title.test.ts src/lib/eventos/agenda.test.ts src/pages/eventos-view.test.tsx src/pages/eventos.test.tsx src/pages/pedidos.evento.test.tsx src/pages/customer-requests-detalhe.test.tsx`
Expected: FAIL (módulos não existem; as listas não têm `/eventos/edicao`; a linha da agenda não tem `href` nem `rotuloDaFichaNaAgenda`, e Pedidos não tem "Evento").

- [ ] **Step 3: Implement `ficha.ts`, the view, the page, the registries and the links from the agenda and Pedidos**

A página lê a edição por `useDocumento("evento:" + id, (db) => doc(db, "client_event_editions", id), …)` e o histórico por `useLeitura("evento-historico:" + id, (db) => query(collection(db, "events"), where("entity_id", "==", id)), …)` (uma igualdade: sem índice composto; a ordem é da `historicoDaEdicao`); as fotos abrem por `getDownloadURL`. Cada diálogo grava por `useTentativaDaEscrita` (a chave da tentativa é a `idempotency_key`; a repetição depois de "sem resposta" leva a mesma), não fecha em `andamento` e mostra a recusa do servidor no próprio diálogo (`desfechoDoErro === "recusado"`); o sucesso sai pelo toast e o foco volta à linha. "Registrar" em Entrega no local com `pedido` e sem `pedido.entregue_em` troca a hora por Quem levou, Placa e Quem recebeu e manda `entrega` sem `inicio`. "Adicionar fotos" pede o momento, roda `compactarFoto`, dá a cada foto o `arquivo` = `nomeDoArquivo("ft", foto.type)`, sobe por `enviarComProgresso` em `caminhoDoArquivoDaEdicao("foto", edicao.customer_code, id, arquivo)` e chama `anexarFoto({ edition_id, arquivo, momento_id, legenda?, idempotency_key })` por foto (`useEnvioDeFotos`, até `FOTOS_POR_VEZ`); a nova tentativa repete o `arquivo` e a chave. "Anexar" recusa por `problemaDoArquivoDaEdicao(file, "documento")` antes de subir ("Use PDF, imagem ou planilha (.xlsx).", "O documento passa de 10 MB."), sobe em `caminhoDoArquivoDaEdicao("documento", edicao.customer_code, id, arquivo)` com `arquivo` = `nomeDoArquivo("dc", file.type)` e chama `anexarDocumento({ edition_id, arquivo, nome: file.name.trim().slice(0, 120), momento_id?, idempotency_key })`, sem `tipo` nem `tamanho` (o servidor os lê no bucket). O "Editar" de "Onde" chama `salvarEdicao({ id, expected_edicao, patch: { onde } })` com Local, Endereço, Contato e Telefone (o campo vazio não vai); o do "Separar até", `salvarEdicao({ id, expected_edicao, patch: { separar_ate } })`; o do previsto (Data, Hora, Até, Local e Observação), `salvarEdicao({ id, expected_edicao, patch: { cronograma } })` com o cronograma inteiro, cada momento com o `id` dele e só o `previsto` da linha mudado (o servidor funde por `id` e mantém o `feito`). No diálogo do previsto a Hora é opcional na tela em todo momento (decisão 12 da spec): abre vazia quando `previsto.hora` é `null` e, vazia, vai `hora: null`, de propósito (a `hora` do momento é nullish no `MomentoPrevistoSchema` da parte 2, em qualquer tipo, e está na lista dos `null` aceitos do índice); os outros momentos lidos sem hora vão no cronograma do mesmo jeito, nunca com `""`. Em Entrega no local a tela também não barra: vazia, a chamada vai assim mesmo, com `hora: null`, e a recusa é a do servidor, `failed-precondition` "Informe a data e a hora da entrega no local" (fora do rascunho, o `patch` de `cronograma` passa por `problemaParaEnviar`, parte 2; o schema não recusa a entrega sem hora), mostrada no próprio diálogo, que fica aberto; a tela não tem frase própria. Nenhuma chamada manda `undefined`.

Na agenda, `linhaDaAgenda` põe o `href` (sem o `orderId`) e `EventosView` desenha o link (o `Link` do wouter) com `rotuloDaFichaNaAgenda(grupo, papel)`. Em Pedidos, o `event_edition_id` do pedido sai da solicitação da linha (`order.requestId`): da lista das solicitações (`requests`), para a coordenação, e da leitura por id de `useParaQuandoDoPedido`, para quem não lê a lista, com o mapeamento devolvendo também o `event_edition_id` (sem leitura nova); `orders:em_aberto` não muda, porque só existe com `OPERACAO_LIBERADO`, falso na produção. O link "Evento" entra nas ações da linha só com `EVENTOS_LIBERADO`; em Solicitações, o detalhe lê `request.event_edition_id`.

- [ ] **Step 4: Run tests to verify they pass**

Run: o comando do passo 2, `npx vitest run src/pages/pedidos.aprovar.test.tsx src/pages/pedidos.entrega-lida.test.tsx src/pages/pedidos.lista.test.tsx src/pages/pedidos.prazo-que-falhou.test.tsx src/pages/customer-requests.carregamento.test.tsx` (Pedidos e Solicitações sem evento continuam iguais, e o "Para quando" lido por id também) e `cd C:\DEV\Dute; corepack pnpm run typecheck`. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add artifacts/app/src/lib/eventos/ficha.ts artifacts/app/src/lib/eventos/ficha.test.ts artifacts/app/src/pages/evento.tsx artifacts/app/src/pages/evento-view.tsx artifacts/app/src/pages/evento-view.test.tsx artifacts/app/src/App.tsx artifacts/app/src/lib/modules.ts artifacts/app/src/lib/modules.test.ts artifacts/app/src/lib/document-title.ts artifacts/app/src/lib/document-title.test.ts artifacts/app/src/lib/wms-v3.ts artifacts/app/src/lib/wms-v3.test.ts artifacts/app/src/lib/eventos/agenda.ts artifacts/app/src/lib/eventos/agenda.test.ts artifacts/app/src/pages/eventos-view.tsx artifacts/app/src/pages/eventos-view.test.tsx artifacts/app/src/pages/eventos.tsx artifacts/app/src/pages/eventos.test.tsx artifacts/app/src/pages/pedidos.tsx artifacts/app/src/pages/pedidos.evento.test.tsx artifacts/app/src/pages/customer-requests.tsx artifacts/app/src/pages/customer-requests-detalhe.test.tsx
git commit -m "feat(app): a ficha da edição do evento na Armazenagem, com os momentos, as fotos e os documentos, e o link da agenda e de Pedidos"
```

### Task 5: a integração no emulador e a página pelo caminho de verdade

**Files:**
- Test: `functions/wms/src/domain/eventos/momentos.integration.test.ts` (`test:integration`, depois do arquivo de integração da parte 7)
- Test: `artifacts/app/src/pages/evento.test.tsx`

**Interfaces:**
- Consumes: `saveEventEditionTransaction`, `sendEventEditionTransaction` (parte 2, com `deps.criarSolicitacao` como a parte 6 liga no `index.ts`), `confirmEventEditionTransaction(db, { id, expected_edicao, separar_ate, idempotency_key }, coordenacao)` (parte 7; o `expected_edicao` é obrigatório: o da edição enviada); `createCustomerRequestTransaction`, `decideCustomerRequestTransaction`, `advanceWarehouseTaskTransaction` de `../operations.js` e os ajudantes `pedir`, `aprovar`, `separar`, `embalar` de `areas-de-passagem.integration.test.ts` (copiados); os atores `cliente`, `coordenacao` (`interno`) e `armazem` (`wms`) daquele teste; o `beforeEach` que limpa o emulador e `eventsFor(id)` de `client-events.integration.test.ts`.

- [ ] **Step 1: Write the failing tests** (os casos 1 a 7 vêm de T1; acrescente 8 a 10 e a página)

```ts
it("1. o início de Montagem numa edição confirmada sem pedido: feito com origem registro, edicao + 1, evento momento_registrado; o segundo início recusa 'Montagem já foi registrado.' e nada muda", ...)
it("2. o primeiro registro de Evento sem pedido leva a no_evento, com edicao_no_evento; Montagem antes não leva", ...)
it("3. o fim: sem início recusa; Desmontagem sem ate recusa 'Desmontagem e coleta não tem fim previsto.'; Montagem grava o fim e o segundo fim recusa", ...)
it("4. corrigir: início e fim novos com expected_edicao, corrigido_em e o evento momento_corrigido com de e para; expected_edicao velho recusa 'A edição mudou em outra aba'; a hora da entrega com origem pedido recusa e a observação dela grava", ...)
it("5. retorno_ao_estoque recusa; a fechada recusa 'A edição já está fechada.'; a enviada recusa 'A edição ainda não foi confirmada.'", ...)
it("6. a mesma chave devolve o mesmo resultado sem segunda escrita; outra chave com outro conteúdo recusa already-exists", ...)
it("7. a entrega pela ficha: o pedido separado e embalado, registrar Entrega no local com quem levou e placa deixa a remessa delivered com carrier Dutelog, 'Entrega própria Dutelog' e 'Recebido pelo cliente.', o pedido ENTREGUE, a edição no_evento com pedido.entregue_em e o feito com origem pedido, e o evento momento_registrado com origem pedido; sem entrega recusa 'Informe quem levou e a placa.'; antes de embalar recusa 'O pedido ainda não foi separado.'; repetir não entrega duas vezes (um op_advance_ por passo)", ...)
it("8. a remessa já em dispatched: só o passo delivered roda", ...)
it("9. a equipe: grava equipe e observacoes_dutelog com edicao + 1 e o evento edicao_salva com criada false; expected_edicao velho recusa; a fechada recusa", ...)
it("10. a edição de outro cliente não existe para o cliente, e existe para quem opera", ...)
```

`evento.test.tsx` (jsdom, no molde de `estoque-mapa-mover.test.tsx`; `vi.mock`
de `@/lib/wms/eventos`, `@/lib/operacao/leitura` (`useDocumento`/`useLeitura`
devolvendo a DEMO-Banco Cerrado e os `events`), `firebase/storage`, `@/lib/envio-de-fotos`,
`@/lib/auth`, `@/hooks/use-toast`):

```ts
it("abre a edição da busca (?id=) e 'Registrar' em Montagem manda registrarMomento com edition_id, momento_id, inicio, observacao e a chave, sem campo undefined; o diálogo não fecha em andamento e fecha no sucesso", ...)
it("Entrega no local com o pedido separado e sem entregue_em: Quem levou, Placa e Quem recebeu; sem a placa não manda; manda entrega e não manda inicio", ...)
it("'Registrar fim' manda fim; 'Editar' do feito manda corrigir e expected_edicao; a recusa 'A edição mudou em outra aba' aparece no diálogo", ...)
it("'Adicionar fotos' pede o momento, compacta, sobe em eventos/<code>/<edition>/fotos/ft_<16 hex>.jpg e chama anexarFoto com edition_id, arquivo (o ft_<16 hex>.jpg), momento_id e a chave; a callable que falha deixa 'Tentar de novo' com o mesmo arquivo e a mesma chave", ...)
it("'Anexar' sobe o .xlsx em eventos/<code>/<edition>/docs/dc_<16 hex>.xlsx e chama anexarDocumento com edition_id, arquivo, nome e momento_id, sem tipo nem tamanho; o .exe recusa antes de subir com 'Use PDF, imagem ou planilha (.xlsx).'", ...)
it("'Editar' de 'Onde' manda salvarEdicao com id, expected_edicao e patch.onde (local, endereço, contato e telefone), sem campo undefined", ...)
it("'Editar' do 'Separar até' manda salvarEdicao com expected_edicao e patch.separar_ate; o do previsto manda patch.cronograma com o id de cada momento e só o previsto da linha mudado", ...)
it("o previsto sem hora, na edição confirmada com a Desmontagem lida com previsto.hora null: o 'Editar' dela abre com a Hora vazia; a Hora apagada em Montagem manda patch.cronograma com hora null nela e na Desmontagem, sem '' nem undefined; em Entrega no local a Hora apagada também manda hora null, e a recusa do servidor (failed-precondition, 'Informe a data e a hora da entrega no local') aparece no diálogo, que não fecha", ...)
it("'Editar' da equipe manda salvarEquipe com expected_edicao e os quatro campos, null no vazio", ...)
it("o suporte não vê Registrar, Adicionar fotos, Anexar nem Editar; a fechada não tem ação", ...)
```

No caso do previsto sem hora, o `useDocumento` simulado devolve uma cópia
da DEMO-Banco Cerrado confirmada com a Desmontagem sem hora (`previsto.hora: null`): o
fixture continua com a hora em todos os momentos. A recusa da Entrega no
local é o `salvarEdicao` simulado rejeitando com o código
`failed-precondition` e a frase "Informe a data e a hora da entrega no
local", como o servidor faz fora do rascunho.

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd C:\DEV\Dute\functions\wms; npm run build:test; firebase emulators:exec --project demo-dute-operations --only firestore,storage,auth "node --test lib/domain/eventos/momentos.integration.test.js"` e
`cd C:\DEV\Dute\artifacts\app; npx vitest run src/pages/evento.test.tsx`
Expected: FAIL nos casos 8 a 10 e na página.

- [ ] **Step 3: Adjust the transactions and the page until every case passes** (sem mudar o que T1, T2 e T4 definiram, só o que os casos revelarem)

- [ ] **Step 4: Run the whole lists once**

Run: `cd C:\DEV\Dute; corepack pnpm run typecheck; npm --prefix functions/wms run test:unit; npm --prefix functions/wms run test:integration`
Expected: PASS, inclusive `callables-papeis`, `callables-auth`, `pick-progress`, `order-delivery` e o CI que registra as consultas (a de `shipments` por `order_id` já tem índice; a da ficha, uma igualdade em `events`, não precisa de composto).

- [ ] **Step 5: Commit**

```bash
git add functions/wms/src/domain/eventos/momentos.integration.test.ts functions/wms/src/domain/eventos/momentos.ts functions/wms/src/domain/eventos/equipe.ts functions/wms/package.json artifacts/app/src/pages/evento.test.tsx artifacts/app/src/pages/evento.tsx
git commit -m "test(wms): a ficha registra, corrige e fotografa os momentos da edição no emulador"
```

### Task 6: a retirada de foto pela coordenação (`removeEventPhoto`) e o botão na ficha

**Files:**
- Modify: `functions/wms/src/domain/eventos/arquivos.ts` (parte 3: `RetirarFotoSchema` ao lado de `AnexarFotoSchema`, `problemaParaRetirarFoto` depois de `problemaParaTirarDocumento` e `removeEventPhotoTransaction` depois de `attachEventPhotoTransaction`)
- Modify: `functions/wms/src/domain/eventos/eventos-auditoria.ts` (`"evento.foto_retirada"` logo depois de `"evento.foto_anexada"`, em `EVENTO_EVENT_TYPES`, `PAYLOAD_DO_EVENTO` e `TITULO_DO_EVENTO`)
- Modify: `functions/wms/src/domain/eventos/edicao.ts` (`ROTULO_DO_CAMPO`: `foto_id` → "a foto", depois de `documento_id`)
- Test: `functions/wms/src/domain/eventos/arquivos.test.ts` e `functions/wms/src/domain/eventos/eventos-auditoria.test.ts` (`test:unit`, os dois já na lista)
- Test: `functions/wms/src/domain/eventos/arquivos.integration.test.ts` (`test:integration`, já na lista: o caso 11, depois do 10)
- Modify: `functions/wms/src/index.ts` (uma linha no bloco "Eventos", logo depois de `attachEventPhoto`; `RetirarFotoSchema` e `removeEventPhotoTransaction` no import de `./domain/eventos/arquivos.js`)
- Modify: `functions/wms/src/callables-papeis.integration.test.ts` (uma linha na `MATRIZ`, depois de `removeEventDocument`)
- Modify: `artifacts/app/src/lib/eventos/tipos.ts` (`RetirarFoto` e `ResultadoDaRetiradaDaFoto`, ao fim, com os espelhos da parte 3) e `artifacts/app/src/lib/wms/eventos.ts` (o wrapper `retirarFoto`, depois de `anexarFoto`; `CALLABLES_DOS_EVENTOS` ganha `"removeEventPhoto"`)
- Test: `artifacts/app/src/lib/wms/eventos.test.ts`
- Modify: `artifacts/app/src/lib/eventos/ficha.ts` (T4: `podeRetirarFoto` e `rotuloDaFoto`), `artifacts/app/src/pages/evento-view.tsx` (T4: o botão de retirar em cada miniatura do bloco "Fotos") e `artifacts/app/src/pages/evento.tsx` (T4: a confirmação, a chamada e o toast)
- Test: `artifacts/app/src/lib/eventos/ficha.test.ts` e `artifacts/app/src/pages/evento-view.test.tsx` (T4), `artifacts/app/src/pages/evento.test.tsx` (T5)
- Modify: `docs/plataforma/lgpd.md` (a linha "Fotos da edição do evento" da tabela 1.8: `removeEventPhoto`, só a coordenação, retira o registro e deixa o arquivo, e o evento `evento.foto_retirada` e o recibo não levam a legenda; o item 5 de 4.1: o documento e a foto retirados somem do registro e o arquivo fica no bucket)

**Interfaces:**
- Consumes: de `arquivos.ts` (parte 3), `type RecusaDaRetirada = { code: "failed-precondition" | "permission-denied"; mensagem: string }`, `type FotoDaEdicao`, `fotosLidas(data: Record<string, unknown>): FotoDaEdicao[]`, `codigoDaEdicao(db: Firestore, editionId: string, actor: OperationalActor): Promise<string>`, `lerEdicaoParaArquivos(transaction: Transaction, db: Firestore, editionId: string, actor: OperationalActor): Promise<{ ref: DocumentReference; data: Record<string, unknown> }>` e os locais do módulo `idDaEdicao`, `idempotencyKey`, `COORDENACAO`, `digest(value: unknown, length = 32)`, `chaveUsada()` e `reciboDe(id: string, kind: string, customerCode: string, inputHash: string, actor: OperationalActor, result: Record<string, unknown>)`, com `removeEventDocumentTransaction` e `problemaParaTirarDocumento` como molde; `edicaoAberta(status: unknown): boolean` de `./dominio.js` (parte 1); `OPERATIONS_COLLECTION`, `actorRef(actor: OperationalActor): ActorRef` e `descricaoDaEdicao(nome: unknown, label: unknown): string` de `./edicao-gravacao.js` (parte 2); `createEventoEvent(transaction: Transaction, db: Firestore, evento: EventoDeAuditoria, actor: OperationalActor)` e os locais `id` e `contagem` de `./eventos-auditoria.js` (parte 2); `entradaDe` e `ROTULO_DO_CAMPO` de `./edicao.js` (parte 2); `getProfile`, `requireOperationsCoordinator(profile: Profile)` (recusa "Ação permitida somente para administração ou coordenação operacional."), `PROJECT_ID` e `db` do `index.ts`; `assertEventosLiberado` (parte 1); `COORDENACAO` e `SO_COORDENACAO` da matriz; em `arquivos.integration.test.ts`, os ajudantes `fotografar`, `edicaoDaDemoCerrado` (devolve `{ id, edicao, coleta, entrega, evento }`), `mudarStatus`, `gravada`, `eventosDoTipo`, `recibosDe`, `recusa`, `subiu`, `fotoDaDutelog` e `hex`, o bucket falso (`noBucket`, `apagados`) e os atores `manoel` (`interno`) e `rafael` (`wms`). No app: `chamarEventos<T>(nome: CallableDosEventos, dados: object): Promise<T>` e `CALLABLES_DOS_EVENTOS` de `lib/wms/eventos.ts`; `EdicaoView`, `FotoView` e `StatusDaEdicao` de `lib/eventos/tipos.ts`; `ROTULO_DO_MOMENTO` de `@workspace/dominio`; `PropsDaFicha` e `EventoView` (T4); `Confirmacao` de `components/ui/confirmacao.tsx` (`aberta`, `ocupada`, `titulo`, `descricao?`, `confirmar`, `confirmando`, `perigo?`, `onConfirmar`, `onFechar`, `focoAoFechar?`); `useTentativaDaEscrita` e `avisoDoErroDaEscrita(erro: unknown, naRecusa: string): { title: string; variant?: "destructive" }` de `lib/carregando/tentativa-da-escrita.ts`; `Trash2` de `lucide-react` e o botão de remover foto do Receber (`features/warehouse-ops/receiving.tsx`, linhas 1277-1290) como molde.
- Produces (`arquivos.ts`):
  - `RetirarFotoSchema` (`.strict()`): `edition_id` 1..120, `foto_id` regex `/^ft_[a-f0-9]{16}$/`, `idempotency_key` 8..200; sem `customer_code`, como `AnexarFotoSchema`. `type RetirarFoto = z.output<typeof RetirarFotoSchema>`.
  - `problemaParaRetirarFoto(status: string, actor: { role: string }): RecusaDaRetirada | null`, primeiro o status, depois o papel, como `problemaParaTirarDocumento`: fora de `edicaoAberta` → `failed-precondition` "A edição já está fechada."; papel fora de owner, admin e interno → `permission-denied` "Só a coordenação retira fotos."; senão `null`.
  - `type ResultadoDaRetiradaDaFoto = { id: string; edicao: number; fotos: number }` e `removeEventPhotoTransaction(db: Firestore, input: RetirarFoto, actor: OperationalActor): Promise<ResultadoDaRetiradaDaFoto>`: recibo `op_evento_remove_photo_<digest({ customer, nonce: idempotency_key })>`, `kind` `evento.foto.remove`, `result` `{ id, edicao, fotos }` (`fotos` = quantas ficaram); a mesma chave com a mesma entrada devolve o `result` do recibo, sem segunda escrita; com outra entrada → `already-exists` "A chave de idempotência já foi usada com outro conteúdo."; a foto que não está em `fotos` → `not-found` "Foto não encontrada."; o registro sai de `fotos` com `updated_by` e `updated_at`, a `edicao` não sobe (decisão 14 da spec) e o arquivo fica no bucket.
- Produces (`eventos-auditoria.ts` e `edicao.ts`): `"evento.foto_retirada"` em `EVENTO_EVENT_TYPES`, logo depois de `"evento.foto_anexada"` (os tipos passam de dezessete a dezoito; o `evento.pedido_adotado` continua o último); `PAYLOAD_DO_EVENTO["evento.foto_retirada"]` = `z.object({ edition_id: id, foto_id: id, momento_id: id, fotos: contagem }).strict()`; `TITULO_DO_EVENTO["evento.foto_retirada"]` = "Foto retirada"; `ROTULO_DO_CAMPO.foto_id` = "a foto" (a recusa diz "A foto inválida" ou "Informe a foto").
- Produces (`index.ts` e a matriz): `export const removeEventPhoto = onCall(async (request) => { const profile = await getProfile(request); requireOperationsCoordinator(profile); assertEventosLiberado(PROJECT_ID); return removeEventPhotoTransaction(db, entradaDe(RetirarFotoSchema, request.data ?? {}), profile); });` (pela callable, quem não é da coordenação recebe a frase do gate; "Só a coordenação retira fotos." é a do domínio, que os testes chamam direto) e, na `MATRIZ`, `removeEventPhoto: { passam: COORDENACAO, recusa: SO_COORDENACAO },`.
- Produces (app, `lib/eventos/tipos.ts` e `lib/wms/eventos.ts`): `type RetirarFoto = { edition_id: string; foto_id: string; idempotency_key: string }` e `type ResultadoDaRetiradaDaFoto = { id: string; edicao: number; fotos: number }`; `retirarFoto(entrada: RetirarFoto): Promise<ResultadoDaRetiradaDaFoto>` (`chamarEventos("removeEventPhoto", entrada)`); `"removeEventPhoto"` em `CALLABLES_DOS_EVENTOS`.
- Produces (`lib/eventos/ficha.ts`, puro): `podeRetirarFoto(papel: string | null | undefined, status: StatusDaEdicao): boolean` = owner, admin ou interno, de `confirmado` a `retornado`; `rotuloDaFoto(edicao: EdicaoView, fotoId: string): string | null` = "foto 2 de Montagem": a posição da foto entre as do mesmo momento, na ordem de `edicao.fotos`, com o rótulo de `ROTULO_DO_MOMENTO` ou o `rotulo` do `outro`; `null` para a foto que não está na edição e para a foto sem momento no cronograma (`momento_id` `null` ou de um momento que não está nele).
- Produces (`pages/evento-view.tsx` e `pages/evento.tsx`, T4, modificados): `PropsDaFicha` ganha `retiraFoto: boolean` e `onRetirarFoto(foto_id: string): void`. Com `retiraFoto`, cada miniatura do bloco "Fotos" tem no canto o botão de retirar, só ícone (`Trash2`), com o `aria-label` "Retirar foto 2 de Montagem" ("Retirar " + `rotuloDaFoto`); a miniatura da foto sem rótulo (`null`) fica sem botão; sem `retiraFoto`, nenhuma tem. A página dá `retiraFoto` = `podeRetirarFoto(papel, edicao.status)` e, no clique, abre a `Confirmacao`: `titulo` "Retirar a foto 2 de Montagem?", `confirmar` "Retirar foto", `confirmando` "Retirando…", `perigo`, sem `descricao` (nada de legenda); fecha só no sucesso, com o toast "Foto retirada", e na recusa fica aberta, com o toast "Foto não retirada" e a frase do servidor na descrição. A prancha não desenha esse botão (a spec o pede, como o bloco "Onde").

- [ ] **Step 1: Write the failing tests**

`arquivos.test.ts` (node:test, puro; o `recusa` do arquivo confere o
`invalid-argument`):

```ts
const RETIRAR_FOTO = { edition_id: EDICAO, foto_id: "ft_0123456789abcdef", idempotency_key: "retirar-foto-0001" };

it("retirar a foto: fechada ou cancelada recusa antes do papel; fora da coordenação, 'Só a coordenação retira fotos.'; owner, admin e interno retiram de confirmado a retornado", () => {
  assert.deepEqual(problemaParaRetirarFoto("fechado", { role: "admin" }), { code: "failed-precondition", mensagem: "A edição já está fechada." });
  assert.deepEqual(problemaParaRetirarFoto("cancelado", { role: "admin" }), { code: "failed-precondition", mensagem: "A edição já está fechada." });
  assert.deepEqual(problemaParaRetirarFoto("fechado", { role: "wms" }), { code: "failed-precondition", mensagem: "A edição já está fechada." });
  assert.deepEqual(problemaParaRetirarFoto("no_evento", { role: "wms" }), { code: "permission-denied", mensagem: "Só a coordenação retira fotos." });
  assert.deepEqual(problemaParaRetirarFoto("no_evento", { role: "cliente" }), { code: "permission-denied", mensagem: "Só a coordenação retira fotos." });
  for (const role of ["owner", "admin", "interno"]) {
    for (const status of ["confirmado", "separado", "no_evento", "retornado"]) assert.equal(problemaParaRetirarFoto(status, { role }), null, `${role} em ${status}`);
  }
});
it("a entrada de retirar a foto diz o campo: foto_id 'foto.jpg' (invalid-argument com /foto/), sem foto_id ('Informe a foto'), customer_code ('Campo não aceito: customer_code')", () => {
  recusa(() => entradaDe(RetirarFotoSchema, { ...RETIRAR_FOTO, foto_id: "foto.jpg" }), /foto/);
  const { foto_id: _semFoto, ...semFoto } = RETIRAR_FOTO;
  recusa(() => entradaDe(RetirarFotoSchema, semFoto), "Informe a foto");
  recusa(() => entradaDe(RetirarFotoSchema, { ...RETIRAR_FOTO, customer_code: BTG }), "Campo não aceito: customer_code");
  assert.deepEqual(entradaDe(RetirarFotoSchema, RETIRAR_FOTO), RETIRAR_FOTO);
});
```

`eventos-auditoria.test.ts`: o `it` da lista passa a "são os dezoito tipos,
na ordem da spec, e o da adoção por último", com `"evento.foto_retirada"`
logo depois de `"evento.foto_anexada"`; `EXEMPLOS` ganha a linha do tipo, na
mesma posição, e "os títulos são os da timeline" confere o título:

```ts
  "evento.foto_retirada": { edition_id: EDICAO, foto_id: "ft_0123456789abcdef", momento_id: "mo_0a1b2c3d", fotos: 2 },
    assert.equal(TITULO_DO_EVENTO["evento.foto_retirada"], "Foto retirada");
```

`arquivos.integration.test.ts`: o ajudante `retirarFoto` ao lado de `tirar` e
`fotografar`, e o caso 11 depois do 10. A edição de `edicaoDaDemoCerrado` não tem
Montagem (coleta, entrega, evento e retorno): a foto anexada por engano, a
`errada`, é a da coleta. As duas fotos são do `rafael`, para o `wms` recusar
também na que anexou.

```ts
async function retirarFoto(ator: Ator, raw: Record<string, unknown>) {
  return removeEventPhotoTransaction(db, entradaDe(RetirarFotoSchema, raw), ator);
}

it("11. retirar a foto: a coordenação retira a foto anexada por engano em no_evento (sai de fotos, a edicao igual, evento foto_retirada { fotos: 1 } e recibo evento.foto.remove, os dois sem a legenda, nada apagado); a mesma chave devolve o mesmo; a foto que já saiu, not-found 'Foto não encontrada.', também na repetição do anexo dela; o wms, 'Só a coordenação retira fotos.', também na que ele anexou; em fechado, 'A edição já está fechada.'", async () => {
  const edicao = await edicaoDaDemoCerrado("demo-cerrado-arquivos-0011");
  await mudarStatus(edicao.id, "no_evento");
  const errada = `ft_${hex(0x111)}.jpg`;
  const certa = `ft_${hex(0x112)}.jpg`;
  subiu(fotoDaDutelog(edicao.id, errada), "image/jpeg");
  subiu(fotoDaDutelog(edicao.id, certa), "image/jpeg");
  await fotografar(rafael, { edition_id: edicao.id, arquivo: errada, momento_id: edicao.coleta, legenda: "Carga na doca", idempotency_key: "foto-0011-a" });
  const fica = await fotografar(rafael, { edition_id: edicao.id, arquivo: certa, momento_id: edicao.entrega, idempotency_key: "foto-0011-b" });
  const noBucketAntes = noBucket.size;

  const retirada = { edition_id: edicao.id, foto_id: `ft_${hex(0x111)}`, idempotency_key: "retirar-foto-0011-a" };
  const r = await retirarFoto(manoel, retirada);
  assert.deepEqual(r, { id: edicao.id, edicao: edicao.edicao, fotos: 1 });
  const depois = await gravada(edicao.id);
  assert.deepEqual(depois.fotos, [fica.foto]);
  assert.equal(depois.edicao, edicao.edicao);
  assert.deepEqual(depois.updated_by, { uid: "manoel", name: "Manoel", role: "interno" });
  const retiradas = await eventosDoTipo(edicao.id, "evento.foto_retirada");
  assert.equal(retiradas.length, 1);
  assert.equal(retiradas[0]!.title, "Foto retirada");
  assert.deepEqual(retiradas[0]!.payload, { edition_id: edicao.id, foto_id: `ft_${hex(0x111)}`, momento_id: edicao.coleta, fotos: 1 });
  const [recibo] = (await recibosDe(edicao.id)).filter((op) => op.kind === "evento.foto.remove");
  assert.match(String(recibo?.id), /^op_evento_remove_photo_[0-9a-f]{32}$/);
  assert.deepEqual(recibo?.result, r);
  assert.equal(recibo?.customer_code, BTG);
  assert.doesNotMatch(JSON.stringify([retiradas[0], recibo]), /Carga na doca/);
  // O arquivo fica no bucket: só o registro sai.
  assert.deepEqual(apagados, []);
  assert.equal(noBucket.size, noBucketAntes);

  // A mesma chave devolve o mesmo, sem segunda escrita nem segundo evento; com outra entrada, recusa.
  assert.deepEqual(await retirarFoto(manoel, retirada), r);
  assert.equal((await eventosDoTipo(edicao.id, "evento.foto_retirada")).length, 1);
  await recusa(retirarFoto(manoel, { ...retirada, foto_id: `ft_${hex(0x112)}` }), "already-exists", "A chave de idempotência já foi usada com outro conteúdo.");
  // A foto que já saiu, com outra chave.
  await recusa(retirarFoto(manoel, { ...retirada, idempotency_key: "retirar-foto-0011-b" }), "not-found", "Foto não encontrada.");

  // O wms não retira, nem a que ele anexou; o papel vem antes da foto: na que já saiu a recusa é a mesma.
  await recusa(retirarFoto(rafael, { edition_id: edicao.id, foto_id: `ft_${hex(0x112)}`, idempotency_key: "retirar-foto-0011-c" }), "permission-denied", "Só a coordenação retira fotos.");
  await recusa(retirarFoto(rafael, { ...retirada, idempotency_key: "retirar-foto-0011-d" }), "permission-denied", "Só a coordenação retira fotos.");

  // A repetição do anexo da foto que saiu (a mesma chave) não a traz de volta.
  await recusa(fotografar(rafael, { edition_id: edicao.id, arquivo: errada, momento_id: edicao.coleta, legenda: "Carga na doca", idempotency_key: "foto-0011-a" }), "not-found", "Foto não encontrada.");

  await mudarStatus(edicao.id, "fechado");
  await recusa(retirarFoto(manoel, { edition_id: edicao.id, foto_id: `ft_${hex(0x112)}`, idempotency_key: "retirar-foto-0011-e" }), "failed-precondition", "A edição já está fechada.");
  assert.deepEqual((await gravada(edicao.id)).fotos, [fica.foto]);
});
```

A matriz (`callables-papeis.integration.test.ts`), depois de
`removeEventDocument`, sem `entrada` (a checagem de papel vem antes dela):

```ts
  removeEventPhoto: { passam: COORDENACAO, recusa: SO_COORDENACAO },
```

`lib/wms/eventos.test.ts` do app, no `describe` dos arquivos da edição:

```ts
it("retirarFoto chama removeEventPhoto com a edição, a foto e a chave", async () => {
  await retirarFoto({ edition_id: EDICAO, foto_id: "ft_0123456789abcdef", idempotency_key: "retirar-foto-0001" });
  expect(nome.atual).toBe("removeEventPhoto");
  expect(enviado()).toEqual({ edition_id: EDICAO, foto_id: "ft_0123456789abcdef", idempotency_key: "retirar-foto-0001" });
});
```

O `it` "cada wrapper chama a callable do mesmo nome, e a lista não tem
outra" ganha no mapa `chamadas` a linha abaixo, logo depois da de
`attachEventPhoto`, nunca ao fim do mapa (a asserção final do `it` lê a
última chamada); o `toHaveLength` da lista sobe um, e o número no título do
`describe`, com ele (os dois partem do que as partes anteriores deixaram).

```ts
      removeEventPhoto: () => retirarFoto({ edition_id: EDICAO, foto_id: "ft_0123456789abcdef", idempotency_key: "retirar-foto-0002" }),
```

`ficha.test.ts` (T4). A `comTresFotos` é a `demoCerrado` com `fotos` trocado por
três, nesta ordem: `ft_0000000000000001` na Coleta no cliente e
`ft_0000000000000002` e `ft_0000000000000003` na Montagem (o `momento_id` é
o `id` de `coleta` e de `montagem`, os momentos que o teste já usa). A
`comOutro` é a `comTresFotos` com mais um momento no cronograma, do tipo
`outro` com `rotulo: "Ensaio"`, e a foto `ft_0000000000000004` nele.

```ts
it("retira a foto só a coordenação, de confirmado a retornado", () => {
  for (const papel of ["owner", "admin", "interno"]) {
    expect((["confirmado", "separado", "no_evento", "retornado"] as const).map((status) => podeRetirarFoto(papel, status))).toEqual([true, true, true, true]);
    expect((["rascunho", "enviado", "fechado", "cancelado"] as const).map((status) => podeRetirarFoto(papel, status))).toEqual([false, false, false, false]);
  }
  expect(["wms", "suporte", "cliente", null].map((papel) => podeRetirarFoto(papel, "no_evento"))).toEqual([false, false, false, false]);
});
it("o rótulo da foto: a posição entre as do mesmo momento, com o nome dele; a foto de fora da edição e a sem momento no cronograma não têm rótulo", () => {
  expect(rotuloDaFoto(comTresFotos, "ft_0000000000000003")).toBe("foto 2 de Montagem");
  expect(rotuloDaFoto(comTresFotos, "ft_0000000000000002")).toBe("foto 1 de Montagem");
  expect(rotuloDaFoto(comTresFotos, "ft_0000000000000001")).toBe("foto 1 de Coleta no cliente");
  expect(rotuloDaFoto(comOutro, "ft_0000000000000004")).toBe("foto 1 de Ensaio");
  expect(rotuloDaFoto(comTresFotos, "ft_ffffffffffffffff")).toBeNull();
  expect(rotuloDaFoto({ ...comTresFotos, fotos: comTresFotos.fotos.map((foto) => ({ ...foto, momento_id: null })) }, "ft_0000000000000001")).toBeNull();
});
```

`evento-view.test.tsx` (T4), com os estados que ele já monta (a DEMO-Banco Cerrado em
`no_evento`, com as onze fotos da prancha, e a `fechado`) e mais um, a
DEMO-Banco Cerrado em `no_evento` com as três fotos da `comTresFotos`. A prancha mostra
seis miniaturas e "Ver as 11 fotos": quantas ficam à vista é escolha de T4,
e por isso a conta exata é a das três.

```ts
/** Os aria-label dos botões de retirar a foto, na ordem da tela. */
function rotulosDeRetirar(html: string): string[] {
  const dom = new JSDOM(`<!doctype html><body>${html}</body>`);
  const rotulos = [...dom.window.document.querySelectorAll('button[aria-label^="Retirar foto "]')].map((botao) => botao.getAttribute("aria-label") ?? "");
  dom.window.close();
  return rotulos;
}

it("com retiraFoto, as miniaturas de Fotos têm o botão de retirar com o rótulo da foto, só ícone: os textos da tela não mudam", async () => {
  const html = tela(noEvento, { retiraFoto: true });
  const rotulos = rotulosDeRetirar(html);
  const nomes = demoCerrado.fotos.map((foto) => `Retirar ${rotuloDaFoto(demoCerrado, foto.id)}`);
  expect(rotulos.length).toBeGreaterThan(0);
  expect(new Set(rotulos).size).toBe(rotulos.length);
  expect(rotulos.filter((rotulo) => !nomes.includes(rotulo))).toEqual([]);
  expect(foraDaLista(html, PERMITIDOS)).toEqual([]);
  expect(await violacoesDeAcessibilidade(html)).toEqual([]);
});
it("com três fotos, cada miniatura tem o seu botão", () => {
  expect(rotulosDeRetirar(tela(noEventoComTresFotos, { retiraFoto: true })).sort()).toEqual(["Retirar foto 1 de Coleta no cliente", "Retirar foto 1 de Montagem", "Retirar foto 2 de Montagem"]);
});
it("sem retiraFoto (o wms e o suporte) e na fechada, nenhum botão de retirar", () => {
  for (const papel of ["wms", "suporte"]) expect(rotulosDeRetirar(tela(noEvento, { retiraFoto: podeRetirarFoto(papel, "no_evento") }))).toEqual([]);
  expect(rotulosDeRetirar(tela(fechada, { retiraFoto: podeRetirarFoto("admin", "fechado") }))).toEqual([]);
});
```

`tela(estado, extra)` é o do molde (`estoque-mapa-mover-view.test.tsx`), com
o nome que T4 deu a ele; `noEvento`, `noEventoComTresFotos` e `fechada` são
os estados acima; `demoCerrado` é a edição do primeiro; `PERMITIDOS` é a lista de
T4, sem texto novo, porque o botão é só ícone.

`evento.test.tsx` (T5), quatro `it` novos. Nos três primeiros o
`useDocumento` simulado devolve a DEMO-Banco Cerrado em `no_evento` com as três fotos da
`comTresFotos`, todas à vista, e o `vi.mock` de `@/lib/wms/eventos` ganha
`retirarFoto`.

```ts
it("o admin retira a foto: 'Retirar foto 2 de Montagem' abre a confirmação 'Retirar a foto 2 de Montagem?'; 'Retirar foto' chama retirarFoto com edition_id, foto_id e a chave, sem campo undefined; a confirmação não fecha em andamento e fecha no sucesso, com o toast 'Foto retirada'", ...)
it("a recusa do servidor (not-found, 'Foto não encontrada.') deixa a confirmação aberta, e o toast diz 'Foto não retirada' com a frase na descrição", ...)
it("o wms não vê o botão de retirar a foto", ...)
it("com as onze fotos da DEMO-Banco Cerrado, 'Ver as 11 fotos' deixa as onze com o botão de retirar", ...)
```

No primeiro, `retirarFoto` é chamado uma vez, com `edition_id` (o id da
edição lida), `foto_id: "ft_0000000000000003"` e a `idempotency_key` da
tentativa, e só essas três chaves; enquanto a promessa não resolve, a
confirmação continua na tela; resolvida a promessa, a confirmação sai e o
`toast` leva `title: "Foto retirada"`. No segundo, `retirarFoto` rejeita com
o código `not-found` e a frase "Foto não encontrada.": a confirmação
continua na tela e o `toast` leva `title: "Foto não retirada"`,
`variant: "destructive"` e `description: "Foto não encontrada."`. No
terceiro, com o papel `wms` no `@/lib/auth` simulado, nenhum botão tem o
nome começado por "Retirar foto", e "Adicionar fotos" continua na tela. No
quarto, o `useDocumento` simulado devolve a DEMO-Banco Cerrado das onze fotos da
prancha: depois do clique em "Ver as 11 fotos", os nomes dos botões
começados por "Retirar foto", sem repetir, são os onze de
`demoCerrado.fotos.map((foto) => "Retirar " + rotuloDaFoto(demoCerrado, foto.id))`,
um por foto, onde quer que T4 as abra. A conta é dos nomes, não dos botões:
se as miniaturas do bloco continuarem na tela atrás do que abriu, o mesmo
nome aparece duas vezes.

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd C:\DEV\Dute\functions\wms; npm run build:test; node --test lib/domain/eventos/arquivos.test.js lib/domain/eventos/eventos-auditoria.test.js; firebase emulators:exec --project demo-dute-operations --only firestore,storage,auth "node --test --test-concurrency=1 lib/domain/eventos/arquivos.integration.test.js lib/callables-papeis.integration.test.js"` e
`cd C:\DEV\Dute\artifacts\app; npx vitest run src/lib/wms/eventos.test.ts src/lib/eventos/ficha.test.ts src/pages/evento-view.test.tsx src/pages/evento.test.tsx`
Expected: FAIL (`RetirarFotoSchema`, `problemaParaRetirarFoto` e `removeEventPhotoTransaction` não existem, e `"evento.foto_retirada"` não é um tipo; a matriz tem uma linha sem callable; no app, `retirarFoto`, `podeRetirarFoto` e `rotuloDaFoto` não existem, e a ficha não tem o botão).

- [ ] **Step 3: Implement the removal, the callable, the wrapper, the button and the confirmation**

No servidor, `removeEventPhotoTransaction` segue
`removeEventDocumentTransaction`, com a foto no lugar do documento e uma
troca na ordem. `codigoDaEdicao` roda fora da transação e dá o `customer` do
recibo e o `customer_code` do `input_hash`
(`digest({ ...input, customer_code }, 64)`). Dentro dela: o recibo primeiro
(o mesmo hash devolve o `result` gravado, sem ler a edição; outro hash,
`chaveUsada()`); depois `lerEdicaoParaArquivos` e `problemaParaRetirarFoto`,
com o `code` que ele diz; só então a foto pelo `foto_id` em
`fotosLidas(data)`, senão `not-found`. O status e o papel vêm antes da foto
porque não dependem dela (no documento a regra lê a origem e quem anexou, e
por isso lá o registro vem antes). Grava `fotos` sem ela, `updated_by` e
`updated_at`, e não toca a `edicao`; chama `createEventoEvent` com
`evento.foto_retirada`, o payload `{ edition_id, foto_id, momento_id, fotos }`
(o `momento_id` da foto que saiu; `fotos`, quantas ficaram) e a `descricao`
de `descricaoDaEdicao`; o recibo por último, por `reciboDe`. A função não
recebe o bucket, e o `storage.rules` não muda. Em `eventos-auditoria.ts`, o
tipo entra na mesma posição nas três tabelas. No `index.ts`, só a linha e o
import; na `MATRIZ`, a linha sem `entrada`.

No app, a view só desenha: com `retiraFoto`, cada miniatura do bloco "Fotos"
ganha o botão de retirar, no molde do de remover foto do Receber (só o ícone
`Trash2`, com o `aria-label` "Retirar " + `rotuloDaFoto(edicao, foto.id)`),
que chama `onRetirarFoto(foto.id)`; a miniatura sem rótulo (`null`) fica sem
botão. A tarefa conta com o que a T4 desenhou no bloco "Fotos": uma miniatura
por foto, com o `id` dela (o de `edicao.fotos`) à mão na view. O botão entra
em toda foto que a ficha mostra e que tem rótulo, também nas que "Ver as N
fotos" abre, no bloco ou fora dele. A página dá `retiraFoto` =
`podeRetirarFoto(papel, edicao.status)`, guarda a foto em confirmação (o `id`
e o rótulo, lidos no clique: a foto pode sair da leitura ao vivo com a
confirmação aberta) e abre a `Confirmacao`: `titulo` "Retirar a " + o
rótulo + "?", `confirmar` "Retirar foto", `confirmando` "Retirando…",
`perigo`, sem `descricao`. "Retirar foto" grava por `useTentativaDaEscrita`,
como os diálogos de T4:
`retirarFoto({ edition_id, foto_id, idempotency_key })`, só esses três
campos. A confirmação fica `ocupada` enquanto grava e fecha só no sucesso,
com o toast "Foto retirada" e `focoAoFechar` no "Adicionar" das Fotos (a
miniatura que abriu a confirmação sai da tela com a foto); na recusa fica
aberta, e o aviso é o toast no molde das outras telas
(`toast({ ...avisoDoErroDaEscrita(erro, "Foto não retirada"), description: erro.message })`:
o título é o da tela e a frase do servidor vai na descrição; no resultado
incerto, o título é o de `avisoDoErroDaEscrita`, sem o vermelho). O Histórico
ganha "Foto retirada" sem código novo (mostra o título de todo evento lido),
e nada muda para o cliente: ele lê `fotos` ao vivo e não lê `events`.

Em `docs/plataforma/lgpd.md`, as duas mudanças de Files; a coluna Fonte da
linha leva `caminho:linha` do commit desta tarefa, e a nota "Data e base" do
topo passa a dizer que a linha das fotos e o item 5 de 4.1 foram revistos na
parte 8 dos Eventos, com as fontes dela.

- [ ] **Step 4: Run the whole lists again**

Run: `cd C:\DEV\Dute; corepack pnpm run typecheck; npm --prefix functions/wms run test:unit; npm --prefix functions/wms run test:integration` e
`cd C:\DEV\Dute\artifacts\app; npx vitest run src/lib/wms/eventos.test.ts src/lib/eventos/ficha.test.ts src/pages/evento-view.test.tsx src/pages/evento.test.tsx src/lib/platform-lists.test.ts`
Expected: PASS, inclusive `callables-papeis` (quem passa do papel recebe `failed-precondition` da liberação no emulador, não `permission-denied`), `callables-auth` (a callable entra sozinha na descoberta), o caso 9 de `arquivos.integration.test.ts` (as listas exatas de eventos e de recibos dele não mudam: ele não retira foto) e `platform-lists` (a linha do `index.ts` com `assertEventosLiberado(PROJECT_ID)` e o nome na lista do app). Nenhuma consulta nova: a edição e o recibo são lidos pelo id.

- [ ] **Step 5: Commit**

```bash
git add functions/wms/src/domain/eventos/arquivos.ts functions/wms/src/domain/eventos/arquivos.test.ts functions/wms/src/domain/eventos/arquivos.integration.test.ts functions/wms/src/domain/eventos/eventos-auditoria.ts functions/wms/src/domain/eventos/eventos-auditoria.test.ts functions/wms/src/domain/eventos/edicao.ts functions/wms/src/index.ts functions/wms/src/callables-papeis.integration.test.ts artifacts/app/src/lib/wms/eventos.ts artifacts/app/src/lib/wms/eventos.test.ts artifacts/app/src/lib/eventos/tipos.ts artifacts/app/src/lib/eventos/ficha.ts artifacts/app/src/lib/eventos/ficha.test.ts artifacts/app/src/pages/evento-view.tsx artifacts/app/src/pages/evento-view.test.tsx artifacts/app/src/pages/evento.tsx artifacts/app/src/pages/evento.test.tsx docs/plataforma/lgpd.md
git commit -m "feat(wms): a coordenação retira da edição a foto anexada por engano, pela ficha"
```

### Pronto quando

No emulador, pela ficha, com a edição da DEMO-Banco Cerrado confirmada e separada: a
entrega (o pedido vai a entregue pela própria ficha), a montagem com o fim,
o evento começado, uma hora digitada errada corrigida, as fotos por momento,
o layout anexado e a equipe gravada; a ficha aberta pela agenda ("Abrir",
"Registrar", "Fechar edição", e "Abrir" para quem não registra nem fecha) e
pelo "Evento" de Pedidos, também sem a Operação, como na produção; o
rascunho abre só com "Anexar"; no celular, "Adicionar fotos" abre a câmera;
o `suporte` lê sem ação; a coordenação retira uma foto anexada por engano, e
ela some da ficha e da leitura do cliente; o `wms` não vê o botão; o CI
inteiro verde. O retorno, o preço e o botão "Fechar edição" da ficha ficam
para as partes 9 e 10. O PR registra em
`docs/superpowers/plans/2026-11-26-eventos.md` o que mudou de nome, se mudou.
O botão de retirar a foto e a confirmação ("Retirar a foto 2 de Montagem?",
"Retirar foto") não estão na prancha: a sessão anexa ao PR duas fotos da
tela, a do bloco "Fotos" com o botão e a da confirmação aberta, e pede o OK
do Leonardo antes do merge; aprovadas, as duas entram no PR em
`docs/mockups/eventos-wms-ficha/`, cada uma com a sua linha na tabela dos
Eventos de `docs/mockups/README.md` (a tela, o arquivo e o que mostra, como
as fotos de `contagem-entrada/`), num commit próprio
(`git add docs/mockups/eventos-wms-ficha docs/mockups/README.md`).

## Executado, revisto e corrigido (01/12/2026)

A execução fez sete commits, um por tarefa e um a mais na T6:
- T1 `ff2d9378`;
- T2 `6f087eed`;
- T3 `afc68016`;
- T4 `df01e55b`;
- T5 `a7fdf720`;
- T6 `f2e68bf8`.

Uma revisão independente e duas conferências das fotos contra a prancha
acharam um defeito importante e oito menores. A correção veio em nove
commits, de `8db924c9` a `8be56cb7`. Cada correção de código tem o teste que
falhava antes. O que segue vale por cima do texto acima. Os nomes novos
estão no índice.

**O que a execução mudou do plano.**
- A entrega com pedido não aceita início nem fim: "A hora de Entrega no local
  veio do pedido: só a observação muda.".
- O recibo do registro guarda `{ id, momento_id, status, entrega }`, sem o
  `feito`. O `feito` devolvido vem da edição relida.
- A observação vazia grava null.
- A equipe só se salva de `confirmado` a `retornado`.
- A chave de cada passo da remessa leva também o digest da chave da chamada.
  A repetição depois de uma queda entre a remessa e a edição segue para a
  edição e grava a observação. Outra chave continua recusando "Entrega no
  local já foi registrado.".
- A ficha recebe `onAcao` e o diálogo montado pela página.
- As fotos pedem o momento depois da escolha dos arquivos.
- O "Anexar" vai sem momento.
- O título da aba é "Dutelog | Evento", sem o nome do evento.
- "Ver pedido" vai à bancada só em `confirmado` e `separado`, e o
  "Romaneio" aparece com o pedido separado.
- A entrega sem quem levou ou sem placa recusa no próprio diálogo.
- A T6 também revisou a linha das fotos em `docs/plataforma/lgpd.md`.

**As correções.**
- **A versão do CAS** (important):
  - a ficha mandava a versão ao vivo, e o salvamento de outra pessoa se perdia;
  - agora o diálogo guarda a versão de quando abriu;
  - na correção, a versão não entra na assinatura da tentativa.
- **O diálogo de registrar:** o "Fim" só aparece com fim previsto.
- **O histórico:** segue o carregamento v2.
- **A tela da ficha:**
  - o momento em curso tem o marcador vermelho;
  - a lixeira não cobre o rótulo;
  - no celular, sem as linhas de "—" e com o marcador de cada passo;
  - as fotos mais recentes vêm primeiro.
- **Os documentos:** o comentário, o índice e o título de um teste.

**Conferido.**
- Antes das correções, o `test:integration` inteiro deu 1.084 de 1.084, e o
  `test:unit`, 870 de 870.
- Depois das correções, rodaram:
  - o `test:unit`, 870 de 870;
  - a integração dos eventos, 90 de 90;
  - o `test:integration` inteiro de novo antes do PR;
  - os typechecks;
  - os arquivos da ficha e da agenda.
- As fotos da ficha estão em `docs/mockups/eventos-wms-ficha/`, aprovadas pelo
  Leonardo em 01/12/2026.

**Perguntas do PR ao Leonardo.**
1. A numeração dos passos. A prancha numera "Fechar a edição" como 9, com
   10 linhas.
2. O rótulo "Retorno ao estoque Dutelog" contra o "Retorno ao estoque e
   contagem" da prancha.
3. Os títulos do histórico. Hoje são genéricos, e a prancha os detalha.
4. O ano nas datas de outro ano.
5. O "Editar" do "Separar até" depois da separação.
6. O comprovante como link, e o comprovante e o romaneio na tabela de
   Documentos.
7. O "Anexar" sem momento. O spec diz "com o momento".
8. Quem levou e a placa, pedidos quando a remessa já saiu por Pedidos: o
   servidor só roda a entrega e descarta os dois.
9. O fim registrado por engano, que a correção troca mas não apaga.
10. O cliente lê a equipe e as observações da Dutelog. Elas deviam ser só
    internas?
11. A pergunta 6 da parte 7, o "Entregue no local", se resolve quando a
    ficha registra o começo do evento.
