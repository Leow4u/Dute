# Dute — contrato de trabalho

Plataforma da Dutelog, um sistema só para a empresa: WMS (armazenagem), Operação
(ordens de serviço), Comercial, Financeiro e RH, com um login, um app
(`app.dutelog.com.br`) e o Agent Dute. Hoje o código tem o WMS, em produção desde
30/07/2026 com operação e faturamento reais (dados zerados por completo em
16/10/2026 para um novo go-live, ver abaixo). Os outros módulos entram pelas
fases de `docs/plataforma/plano.md`.

Este arquivo é a fonte de verdade sobre **como trabalhar neste repositório**. A
documentação de produto e operação está em `docs/`.

## Plataforma (plano aprovado em 19/10/2026)

- **Plano em `docs/plataforma/plano.md`** (Fases 0 a 8) e telas em
  `docs/mockups/` (identidade v3). Fase 0, projetos e repositório, feita em
  19/10/2026. Fase 1, migração do WMS para o `dute-prod`, feita em 20/10/2026,
  antes da contagem de abertura do inventário (roteiro e registro em
  `docs/plataforma/fase-1-corte.md`; ferramentas `tools/migracao_firestore.py` e
  `tools/congelar_projeto.ps1`). Fase 2, núcleo e app único, com as partes 1 a
  2.7 na `main` (desenho, registro e "quem cai onde" em
  `docs/plataforma/fase-2-nucleo.md`): papéis e módulos contratados, entrada
  com contadores, um shell v3 por módulo com o seletor no topo, Início do
  Comercial (`/comercial`, a fila em `/comercial/orcamentos`) e da Operação
  (`/operacao`, a fila em `/operacao/hoje`) e a barreira por módulo
  contratado do cliente. Produção só com o OK do Leonardo. **Comercial v1 adiantado para antes da Operação** em
  20/10/2026: desenho e ordem das partes em `docs/plataforma/fase-6-comercial.md`,
  telas aprovadas em `docs/mockups/Com*.dc.html`.
- **Comercial v1 está na `main`, ligado no `dute-homolog` e no `dute-prod`**
  (OK do Leonardo em 21/10/2026). Telas e callables atendem; a carga em massa
  continua sem gravar no `dute-prod` e no `dute-btg`. O `dute-btg` fica de fora
  das duas listas. Roteiro, ordem e como desfazer:
  `docs/plataforma/comercial-producao.md`.
- **Operação (Fase 3, partes 3.0 a 3.14) está na `main`, ligada no
  `dute-homolog` e no `dute-prod`** (OK do Leonardo em 22/10/2026 e "pode
  deixar ligada" em 23/10): demanda direta, planejar com várias OS, Agenda,
  execução pelo escritório e pelo app `/campo` (fila sem sinal, assinatura no
  dedo), revisão com divergência, aditivo e orçamento da execução no
  Comercial, vistoria como OS, TV da sala (`/tv`, papel `painel`, que só lê o
  quadro da callable `getRoomBoard`) e a rotina diária `runDailyAlerts`
  (Cloud Scheduler, 06:00, CNH e revisão do veículo viram evento uma vez por
  dia por item). A Fase 3 completa (marco 3) subiu no `dute-prod` em
  25/10/2026, com os marcos 2 e 4 (`e6a43ed`, roteiro em
  `docs/plataforma/lancamento-producao.md`). O `dute-btg`
  fica de fora das duas listas `OPERACAO_AMBIENTES_LIBERADOS`. Desenho,
  registro de cada parte e como desligar: `docs/plataforma/fase-3-operacao.md`.
  As chaves pessoais (`kind: personal`, `/api-keys`, `docs/api-chaves-pessoais.md`)
  pertencem ao próprio usuário: full/read_only/custom intersectam permissões atuais,
  papel real, vínculo/contrato/portal por chamada. Gestão só pelo titular, com sessão
  humana; chave não gerencia outras. Kernel `principal.ts`; autorização pessoal antes
  de recibos e hook por recurso sem revalidar CAS de negócio. Não converter legado.
  A descrição seguinte é a política das integrações **legadas**, sem kind:
  A API REST v1 (`duteApi`, PR 508, `docs/api.md`) abre a Operação a
  integrações externas, com a mesma liberação: a credencial é por
  integração, criada por owner ou admin. As chaves antigas continuam exigindo
  aprovação por ação; novas chaves podem usar `write_policy: scoped`, conforme
  decisão explícita do Leonardo para a integração externa em 26/10/2026.
  Isso não amplia as ferramentas do Agent Dute interno. As escritas passam pelas mesmas funções do
  domínio das callables (`openDirectDemandFor`, `saveServiceOrderFor`), com
  o ator `api:<id>` e o papel `interno`: mudou uma, confira
  `functions/operacao/src/api/api.integration.test.ts`. É a primeira
  function HTTP pública, e publicá-la pede
  `cloudfunctions.functions.setIamPolicy` na conta do CI (o papel próprio
  `dute_api_https_publisher`, em `docs/deploy-functions-manual.md`).
  A ampliação aos demais módulos usa adaptadores locais e o kernel portátil
  de `functions/api-shared`, sincronizado por `tools/sync_api_shared.mjs` antes
  de cada build. Escopos/UI/contrato em `docs/api.md` e inventário em
  `docs/api-cobertura.md`. Gerados `src/api/shared` são ignorados; o predeploy
  inclui o JS compilado e `gcp-build` vazio evita recompilar sem o monorepo.
  As coleções `api_integrations`, `api_approvals`, `api_audit` e `api_receipts`
  são privadas e preservadas pela zeragem; não apagar recibos para repetir
  uma operação com efeito incerto.
- **Fase 4 (lançamento) na `main` e no `dute-prod`**: os marcos 2, 3 e 4
  subiram juntos em 25/10/2026 (`e6a43ed`), com o OK do Leonardo. O
  Financeiro está ligado no `dute-homolog` e, desde a parte 4.9b (PR 466,
  publicada em 25/10/2026 com o `59d78bc`, que ligou também a memória, o
  agente do núcleo e o RH), no `dute-prod` (`FINANCEIRO_AMBIENTES_LIBERADOS`,
  no app e nas callables): `registerNf`
  registra a NF da demanda A faturar, `advanceFatura` envia, recebe, estorna
  e cancela, e o shell `/financeiro` tem Início, A faturar, a cobrança, a via
  comercial e os Relatórios. O portal com as OS, o comprovante, o Solicitar
  OS, os avisos (`runNotifications`, a cada 5 minutos; a chave do Resend
  vem do Secret Manager nos dois ambientes; sem ela, o e-mail fica
  auditado, e fora da produção só sai para endereços `@dutelog.com.br`;
  na produção, sai para os contatos dos clientes desde a quarta
  publicação, em 26/10/2026, `lancamento-producao.md`), a
  entrega do WMS e as quatro telas do WMS
  na v3 dependem da liberação da Operação e entram no `dute-prod` só por
  publicar a `main`. O Faturamento do WMS continua no shell da Armazenagem
  até a Fase 7. Roteiro do lançamento (marcos 2, 3 e 4 juntos, e a parte
  4.9b, que liga o Financeiro): `docs/plataforma/lancamento-producao.md`.
  Desenho e registro: `docs/plataforma/fase-4-financeiro.md`.
- **Fase 5 (memória da Dute) na `main`, partes 5.1a a 5.6, ligada no
  `dute-homolog` e no `dute-prod`** (OK do Leonardo em 25/10/2026,
  "Lançamento na produção" no runbook): `docs/plataforma/fase-5-memoria.md`
  (23/10/2026). A codebase é `functions/core`, com as liberações próprias
  `MEMORIA_AMBIENTES_LIBERADOS` e `AGENTE_AMBIENTES_LIBERADOS` (as duas com
  o `dute-homolog` e o `dute-prod`); as medidas saem das OS revisadas e a
  sugestão nunca grava sem a pessoa.
- **Fase 7 (financeiro unificado) na `main` até a 7.5c, ligada com o
  Financeiro** (no `dute-homolog` e, desde a parte 4.9b, no `dute-prod`; a
  NFS-e pela Omie só no `dute-homolog`):
  `docs/plataforma/fase-7-financeiro-unificado.md`
  (23/10/2026). A 7.4 (a NFS-e pela Omie e a baixa, pergunta 21 decidida em
  24/10/2026) está no código, nas partes 7.4a a 7.4i, e as chaves de um
  aplicativo de teste da Omie estão no `dute-homolog` desde 24/10/2026; a
  primeira emissão de lá espera os serviços `DUTE-OS` e `DUTE-ARMAZENAGEM`
  cadastrados nesse aplicativo. O a
  receber é um só (`faturas`); o WMS continua calculando a armazenagem, e a
  competência emitida nele vira um "A faturar" do Financeiro. O item da
  cobrança ligado ao Comercial (`lpu_item_id`) tira o preço da tabela do
  cliente vigente no fim da competência. A régua das
  trilhas de dinheiro do WMS é `functions/wms/src/billing-callables.integration.test.ts`
  (as callables de verdade, pelo `.run`, no emulador): nenhuma parte mexe
  no faturamento do WMS sem ela verde. Onde o Financeiro está ligado
  (`FINANCEIRO_PROJECTS` no WMS, cópia travada da liberação dele), a
  armazenagem se fatura e se recebe no Financeiro, e o WMS não marca
  pagamento (parte 7.2c). A NFS-e sai pela Omie (pergunta 21, parte 7.4; desenho no
  runbook da fase): a demanda e a competência numa emissão levam
  `emissao_nf`, e enquanto ela existe nem o `registerNf` nem o Comercial as
  tiram de A faturar.
- **Alinhamento do Comercial e da Operação recuperado em 23/10/2026**:
  `docs/plataforma/alinhamento-comercial-operacao.md` compara o desenho
  aprovado (plano, Fase 2, Fase 6 e mockups) com o que entrou na `main` de 21
  a 23/10 e lista as divergências e as decisões que esperam o Leonardo.
  Decididos em 23/10/2026: um shell por módulo é pedido do Leonardo (um menu
  único inflava demais); a carga de clientes da Omie e o legado da planilha
  saem do plano; antes de qualquer PR de tela, novo alinhamento de UX e UI.
- **Plano de implantação das fases 2 a 8** em
  `docs/plataforma/plano-de-implantacao.md` (23/10/2026): desenho, partes em
  ordem, critério de pronto e produção de cada fase, as regras que valem em
  todas (um shell por módulo, sem legenda, acessibilidade, engenharia) e as
  perguntas que cada fase espera do Leonardo. O runbook de cada fase
  (`fase-N-*.md`) registra as partes; este plano as ordena.
- **Papéis e módulos têm lista única em `lib/dominio`.** As Functions
  (`functions/wms/src/domain/platform-roles.ts`, `customer-profile.ts`) e o
  `firestore.rules` guardam cópias literais, travadas por
  `artifacts/app/src/lib/platform-lists.test.ts`. As callables de hoje são do
  WMS e negam por padrão papel novo e cliente sem armazenagem. Telas novas da
  plataforma ficam sob `lib/liberacao.ts`: ligadas no `dute-homolog` e no
  `dute-prod` (OK do Leonardo em 21/10/2026), desligadas no `dute-btg`.
- **Projetos Google Cloud**, todos em `southamerica-east1`:
  - `dute-prod`: produção (`app.dutelog.com.br` e o site `dutelog.com.br`, Cloud
    Run `dute-app` e `dutelog-site`, Load Balancer com IP `34.54.243.247`).
    Certificados do Certificate Manager; a renovação depende dos CNAMEs
    `_acme-challenge_drmxqhwlpiaruyad*` na Hostinger, que não podem sair.
    Firestore com PITR de 7 dias e backup diário de 14 dias desde 20/10/2026
    (o `dute-rh`, desde 24/10/2026); restaurar é sempre para um banco novo,
    com o OK do Leonardo (`docs/plataforma/backup-e-recuperacao.md`). O teste
    de restauração é o workflow manual `Teste de restauração`
    (`tools/teste_restauracao.py`): só ele cria e apaga o banco
    `teste-restauracao-*`, e lê só os caminhos dos documentos.
  - `dute-homolog`: homologação. Recebe cada push em `main` (Cloud Run
    `dute-app`, endereço `run.app`).
  - `dute-btg`: produção anterior, congelada desde o corte da Fase 1
    (`tools/congelar_projeto.ps1`). Fica parada de 30 a 60 dias como volta pelo
    DNS (só até 02/12/2026, quando vence o certificado do Load Balancer antigo);
    quem apaga é o Leonardo.
- **Pastas:**
  - `artifacts/app` (`@workspace/app`): o app único, hoje o WMS.
  - `artifacts/dutelog-site`: site institucional.
  - `functions/wms`: Functions do WMS, codebase `default` no `firebase.json`.
    O nome precisa continuar `default`: com outro, o deploy trataria as
    functions já publicadas como de outro codebase. Módulo novo nasce em
    `functions/<modulo>` com codebase próprio, nunca dentro de `functions/wms`.
  - `functions/comercial`: Functions do Comercial, codebase `comercial`. Toda
    callable de negócio entra por `requireComercialCaller` (liberação própria do
    Comercial em `domain/liberacao.ts`, `dute-homolog` e `dute-prod`, igual à
    `COMERCIAL_AMBIENTES_LIBERADOS` do app; papéis owner, admin e comercial) e
    grava por `runIdempotent` (recibo em `comercial_operations`) com
    `createComercialEvent` (evento sem valor nem contato de cliente, payload
    `.strict()` por tipo). Callable escrita como `export const nome = onCall(`,
    numa linha só, no `src/index.ts`; ali nenhuma outra linha usa `onCall(`,
    nem comentário, porque a conferência do invoker reprova (trava em
    `src/callables.test.ts`).
  - `functions/financeiro`: Functions do Financeiro (Fase 4), codebase
    `financeiro`, no molde da Operação: toda callable entra por
    `requireFinanceiroCaller` (liberação em `domain/liberacao.ts`, o
    `dute-homolog` e, desde a parte 4.9b, o `dute-prod`; papéis owner, admin e
    financeiro) e grava por `runIdempotent` (recibo em
    `financeiro_operations`) com o evento `nf.*` sem valor. Desenho e registro:
    `docs/plataforma/fase-4-financeiro.md`. A NFS-e pela Omie (parte 7.4):
    `emitNfOmie` põe a emissão na fila (`nf_emissoes`) e reserva, e a
    rotina `runOmieSync` (5 minutos, uma instância) chama a Omie um passo
    por vez; a autorizada vira fatura pela mesma `lerParaFaturar` e
    `gravarFatura` do `registerNf`. O pagamento da fatura que saiu pela Omie
    põe a baixa na fila (`nf_baixas`, parte 7.4g), e a mesma rotina confere
    o título da OS antes de lançar o recebimento e, no estorno, de
    cancelá-lo. As chaves (`OMIE_APP_KEY`, `OMIE_APP_SECRET`) vêm do Secret
    Manager e a rotina as declara só onde a Omie está liberada
    (`segredosDaOmie`): o projeto que as declara não publica sem elas
    (`docs/deploy-functions-manual.md`, "Function com segredo"). Sem elas,
    nada é chamado, e a emissão e a baixa param com o motivo `sem_chaves`.
  - `functions/core`: Functions do núcleo (Fase 5), codebase `core`. Hoje a
    memória da Dute: a rotina `runMeasures` (a cada 15 minutos) recalcula
    `ai_measures` a partir das OS revisadas e refaz `ai_case_memory`, uma
    lembrança por demanda fechada (tem preço: não abre pelo navegador), e
    `suggestDuration` e
    `answerSuggestion` dão a duração sugerida da OS e guardam a decisão em
    `ai_suggestions`; `findSimilarQuotes` dá a quem orça os orçamentos
    parecidos do cliente da demanda. A mesma rotina guarda em `ai_stock_age` o
    relógio de cada item do estoque, lido do razão, para os dias parado (a
    regra mora em `lib/dominio/src/parados.ts`, com cópia literal no núcleo;
    o WMS copia só o sentido do movimento, em `domain/sentido-do-movimento.ts`)
    e, uma vez por dia, propõe em `ai_stock_alerts` o alerta do item parado
    de cada cliente; `answerStockAlert` é a decisão da coordenação, com o
    evento `estoque_parado.*` (o primeiro evento do núcleo); o aprovado vira
    aviso ao cliente (modelo "Itens parados") pela `runNotifications` da
    Operação.
    Toda callable entra por `requireCoreCaller`, no
    formato de uma linha do `src/index.ts` (trava em `src/callables.test.ts`).
    Liberação própria
    `MEMORIA_AMBIENTES_LIBERADOS` (`dute-homolog` e `dute-prod`). O Agent Dute muda
    para cá na parte 5.5, com a liberação própria `AGENTE_AMBIENTES_LIBERADOS`
    e as ferramentas só de leitura, pelo leitor por cliente (desenho em
    `docs/plataforma/fase-5-memoria.md`). Onde o agente do núcleo está
    liberado, as rotinas rodam pela `runDuteRoutines` e a `runAgentRoutines`
    do WMS não roda (`CORE_AGENT_PROJECTS`, cópia travada da liberação). A
    leitura da nota anexada usa `invoice-reading.ts` e `agent-attachments.ts`
    do WMS em cópia literal, travada em `agente-nota.test.ts`: mudou um, muda
    o outro. No app, o agente do núcleo entra em cada shell (`lib/agente`,
    rota `/<modulo>/agente`) só com a liberação dele; fora dela, segue o do
    WMS. Com a liberação, o painel (`/agente/painel`, v3, 04/11/2026) é o
    "Para decidir": as linhas do agente no "Precisa de você" da Armazenagem
    (anotações, playbooks e alerta de itens parados), e a caixa antiga
    `ai_agent_inbox` não recebe aviso (`fase-5-memoria.md`, "O painel do
    Agent Dute na v3"). Usa **npm**, como as outras codebases.
  - `functions/rh`: Functions do RH (Fase 8), codebase `rh`, no
    `firebase.json` desde a parte 8.1b, com o banco Firestore `dute-rh`
    (criado nos dois ambientes pelo workflow manual `Banco rh`,
    `.github/workflows/banco-rh.yml`; sem o banco num dos dois, a
    publicação das regras falha e nada sobe). As telas do RH ligam com o
    `RH_PUBLICADO` do app, travado contra o `firebase.json`.
    Toda callable entra por `requireRhCaller` (liberação
    `RH_AMBIENTES_LIBERADOS`, o `dute-homolog` e, desde 25/10/2026, o `dute-prod`; owner, admin e rh leem, só rh
    grava). O banco `dute-rh` é fechado ao navegador (`firestore-rh.rules`): as
    regras de um banco nomeado não leem o `users` do banco padrão. Hoje a ficha
    do colaborador (parte 8.2a): `saveRhRecord` e `archiveRhRecord` gravam o
    registro, o recibo (`rh_operations`) e o evento `rh.*` numa transação do
    banco `dute-rh`, nunca no padrão; `getRhPanel` e `getRhFicha` leem; a rotina
    `runRhAlerts` avisa o vencimento uma vez por marco. O arquivo do registro
    (parte 8.2b) sobe e abre só por URL assinada (`requestRhUpload`,
    `attachRhFile`, `openRhFile`), e cada abertura vira evento; `rh/**` fica
    fechado no `storage.rules`. A folha e o eSocial ficam com a contabilidade
    (pergunta 24, parte 8.3): `exportRhMonth` gera a exportação da competência
    (os exames com os códigos do S-2220 e os colaboradores próprios, com o CPF),
    por versão e idempotente; `listRhExports` e `downloadRhExport` listam e
    baixam, com o evento. As datas do vínculo (parte 8.4a): `saveRhVinculo`
    grava a admissão e o desligamento do próprio em `vinculos`, sem mexer no
    cadastro da Operação, e a planilha de colaboradores lista quem teve
    vínculo no mês. Desenho: `docs/plataforma/fase-8-rh.md`. Usa **npm**.
  - `functions/zap`: Functions do painel de WhatsApp (codebase `zap`). A
    ingestão `ingestZap` é HTTP, com o segredo `ZAP_INGEST_SECRET` só nos
    projetos de `ZAP_PROJETOS_COM_SEGREDO` (a lista nasce vazia, para a
    publicação não exigir o segredo antes de ele existir). `registrarAcessoZap`
    grava quem da administração abriu o painel. A leitura no Firestore é só
    owner/admin. O painel é o serviço `dute-zap`, em `artifacts/dute-zap`,
    separado do app. Contrato, infra do subdomínio e LGPD:
    `docs/plataforma/zap.md`. Usa **npm**.
  - `lib/dominio`: tipos e regras que o app e as Functions precisam ter iguais.
- **IA native.** Todo módulo novo grava desde o primeiro dia o que a IA precisa
  (eventos em `events`, tempos e medidas) e respeita o isolamento por cliente. A
  IA recomenda e mostra de onde tirou; uma pessoa decide (invariante 3).
- **Telas novas seguem a v3** (`docs/mockups/README.md`). O WMS está no shell
  v3 da Armazenagem desde a parte 4.7a; cada tela dele entra na v3 pela lista
  `TELAS_DO_WMS_NA_V3` (`artifacts/app/src/lib/wms-v3.ts`): Início, Pedidos,
  Estoque e Receber até aqui, a tela nova Estoque › Alertas (parte 5.4e), as
  telas da contagem por caixa e, desde 18/11/2026, a Contagem, a entrada das
  contagens (em andamento e anteriores, `docs/mockups/contagem-entrada/`;
  desde 19/11/2026 com o registro da rodada: `count_rounds`, `startCountRound`
  e `completeCountRound` no WMS, uma rodada aberta por cliente, geral, por rua
  ou por item, a bancada gravando só na rodada aberta e dentro do alcance
  dela, e a recontagem geral da BTG de 17/11, com o `round_id` fixo, virando
  documento ao concluir); a
  abertura e a cíclica, as abas de antes, ficam em `/wms/contagem/abertura`,
  no visual antigo, só para o cliente com a abertura pendente ou em curso. As que não estão na lista seguem
  `docs/sistema-visual.md`. A Configuração tem a barra preta da v3 desde 11/11/2026, e o
  conteúdo de cada seção entra pela lista `SECOES_DA_CONFIGURACAO_NA_V3` (`lib/settings-nav.ts`):
  Pessoas e acessos (a equipe e o índice dos clientes; as pessoas de cada portal na página do
  cliente, `docs/mockups/ConfigPessoas*.dc.html`, regras em `lib/pessoas.ts`), Clientes (galeria
  de cartões e página do cliente, `docs/mockups/ConfigClientes.dc.html`) e
  Chaves de API. Nada de legenda nas telas: só rótulos, dados e ações. Toda tela nova tem teste com a
  lista dos textos (`src/test/textos.ts`, a trava contra legenda) e com o
  `axe` (`src/test/acessibilidade.ts`, WCAG 2.1 A e AA). O "Precisa de você"
  de cada Início é a única regra de contagem: a entrada e o menu contam por
  ela (`lib/resumo-do-modulo.ts`).
- **Carregamento v2 (aprovado em 12/11/2026; as 13 partes no PR 610):** a
  espera tem forma e lugar, pelo relógio de `lib/carregando/tempo.ts` (300 ms
  para aparecer, 500 ms de mínimo, 10 s de demora, 70 s de desistência; o
  `useEspera` conta o marco que o tique alcançou). O indicador é a caixa
  chanfrada do `Spinner`, em tinta; o esqueleto é neutro (`Esqueleto`); a ação
  com espera usa o `BotaoDeAcao` (na linha, o `useAcaoNaLinha`), nunca só o
  `disabled` a 50%; o diálogo que grava não fecha no meio (parte 13a). As
  listas têm a `LinhaDeEstado` sob o título e a forma final na primeira
  leitura; a região que lê é a `CarregandoNaRegiao` e a tela que abre, a
  `CarregandoTela`; a falha nunca vira vazio, nem o "Nenhum…" antes de ler
  (a `LeituraPendenteNaRegiao` nos formulários). A conexão tem um estado só
  ("Reconectando…" e "Sem conexão", com histerese) e uma região viva da
  espera, o `Anunciador` (o `useAnuncio` devolve o retirar; o resultado da
  ação sai pelo toast e, antes do app, fala a região da abertura). A trava
  `lib/carregando/trava.test.ts` reprova `animate-spin` fora do `Spinner`,
  `animate-pulse` fora do `Esqueleto` e do `Skeleton`, "..." de três pontos,
  o anel de foco fora do `ring-foco` e o foco sem sinal (o `outline-none`).
  Teste de espera nunca usa tempo fixo de relógio real (espera o estado
  chegar, ou relógio falso): o CI caiu assim duas vezes.
  Regra em `docs/sistema-visual.md`, "Carregamento"; decisões, o registro de
  cada parte e o que espera o Leonardo em
  `docs/plataforma/diagnostico-carregamento.md`, seção 10.
- **Operação e campo nunca veem valores.** Preço só para `owner`, `admin`,
  `financeiro` e `comercial`; o cliente vê os das próprias OS e faturas.

## Verdades do projeto

- **`main` é a branch de trabalho.** O PR #1 (`codex/ai-native-foundation`) foi
  mergeado em 02/09/2026. Não existe mais branch paralela com "o código de verdade".
- **Produção é `https://app.dutelog.com.br`**, servida por Cloud Run
  (`dute-app`, região `southamerica-east1`, projeto Google Cloud `dute-prod`)
  desde o corte da Fase 1 (20/10/2026); antes, `dute-btg-app` no `dute-btg`.
  Firebase Hosting **não** é produção nem fallback.
- **Publicação pelo GitHub Actions, em dois ambientes.** Cada push em `main`
  publica regras e índices, frontend e functions na homologação
  (`dute-homolog`) pelo `.github/workflows/homologacao.yml`, que nasce quando o
  CI desse commit termina verde (`workflow_run`; o SHA sai de
  `tools/esperar_ci.py --sha`; o HEAD só de documentação, sem CI, sai com o CI
  verde do commit de código antes dele). A fila é do workflow, uma publicação
  por vez, sem cancelar a que está rodando, então dá para mergear PRs seguidos
  sem esperar (em 22/10/2026 a fila de job do `ci.yml` perdeu o commit mais
  novo).
  A produção
  só recebe por disparo manual (Actions > CI > Run
  workflow com `publicar_producao` marcado), depois de conferir na homologação.
  Nenhum passo da publicação depende da máquina de alguém. O fluxo fica em
  `.github/workflows/publicar.yml`: o job `regras` publica `firestore.rules`,
  `firestore.indexes.json` e `storage.rules`
  (`firebase deploy --only firestore,storage`), confere as regras servidas
  (`tools/check_rules_deployed.sh`) e espera os índices do arquivo ficarem
  prontos (`tools/esperar_indices.py`); só depois sobem as functions e, por último,
  o frontend (imagem montada no runner e enviada ao Artifact Registry), para a
  tela nova nunca chegar antes da callable que ela chama. Uma publicação por
  ambiente de cada vez, sem cancelar a que está rodando (`cancel-in-progress:
  false`), e só do commit que ainda é o HEAD da main; não cancele à mão uma
  publicação no meio. A publicação termina
  conferindo se o Cloud Run (e `app.dutelog.com.br`, na produção) passou a
  servir o build (`tools/check_frontend_deployed.sh`) e se cada callable está
  pública (`tools/check_functions_invoker.ps1`). **Verde sem essa verificação
  não vale**: em 09/10/2026 o job ficou verde oito vezes seguidas sem mudar a
  produção. O build usa a configuração web pública do Firebase de cada projeto,
  definida no `ci.yml` (produção) e no `homologacao.yml`; sem ela o login
  quebra com "Firebase não configurado"
  (aconteceu em 09/10/2026). Ver `docs/deploy-manual.md` (inclui o roteiro
  manual de reserva e o que checar quando a verificação falha) e
  `docs/deploy-functions-manual.md`.
- **Regras e índices sobem antes do frontend e das functions, nunca depois.**
  Em 16/10/2026, quando eram publicados à mão, a tela Estoque › Posições ficou
  em "Missing or insufficient permissions" depois do deploy de functions, até as
  regras subirem. Se o job `regras` falha, nada mais sobe. O CI não apaga
  índice: o que sair do `firestore.indexes.json` continua no projeto (o log
  avisa) até alguém apagar com `--force`. O emulador não exige índice
  composto: as consultas das telas têm o índice travado em
  `lib/cloud-api-indices.test.ts`, e as das Functions, nos jobs de integração
  (`tools/registrar_consultas.cjs` grava cada consulta dos testes e
  `tools/indices_das_consultas.py` reprova a que não tem índice).
- **Depois de qualquer deploy de functions, rode
  `tools/check_functions_invoker.ps1 -ProjectId <projeto>`** (padrão `dute-prod`).
  Ele confere as callables de todas as codebases do `firebase.json`.
  Em 03/09/2026, 8 callables (incluindo `createCustomerRequest`) ficaram sem
  `roles/run.invoker` para `allUsers` e falhavam com um erro genérico antes mesmo
  do código rodar. Ver `docs/deploy-functions-manual.md`.
- **Zeragem total para novo go-live tem roteiro próprio:**
  `docs/novo-go-live-zeragem-total.md` e `tools/full_reset_btg.py`. Descobre as
  coleções no banco, preserva só acesso, o Comercial, a Operação e o Financeiro
  (sempre, com os eventos deles), a memória da Dute (sempre) e a estrutura (por
  padrão) e exige export gerenciado antes de apagar. Coleção nova de um módulo
  precisa de lugar na zeragem (trava em `tools/test_full_reset_btg.py`). Sempre
  dry-run antes; a execução é manual, da máquina do responsável.
- **Mapa do armazém: posições, caixas, etiquetas e mapa (fase 0, 16 e
  17/10/2026).** Cadastro em Estoque › Posições (coleção `warehouse_positions`,
  preservada na zeragem; o mapa inicial das ruas A, B e C, 43 prateleiras, está
  no código e só entra com o cadastro vazio). A caixa é a unidade de manuseio
  (`warehouse_boxes`, código `CX-000001`); a prateleira é escolhida pelo motor
  em `functions/wms/src/domain/warehouse-boxes.ts`, nunca digitada. Etiquetas em
  Estoque › Etiquetas. A saída padrão desde 03/12/2026 é a DUTELOG de
  100 × 150 mm em retrato, uma etiqueta por página pelo navegador. A central
  também oferece folha A4 com quatro etiquetas de caixa ou de volume por folha
  deitada ou dez posições por folha em pé, e rolo Zebra de 101,6 × 50,8 mm.
  Configuração da impressora em `docs/manual-armazenagem.md`. O mapa fica em
  Estoque › Mapa (só leitura). Desenho completo e decisões em
  `docs/mapa-do-armazem-enderecamento-dirigido.md`.
  Na abertura, caixas passam por conferência (`counting`), revisão
  (`reviewed`) e guarda retomável (`committing`) antes de `stored`.
  Rascunhos não são estoque; fechamento/reabertura são persistidos.
  Correção de caixa preserva cadastro e saldo global; não usar estorno para
  trocar só o vínculo. Ver `docs/wms-abertura-correcoes.md`.
  **Mover caixa (19/11/2026):** `previewWarehouseBoxMove` e
  `moveWarehouseBox` (`domain/box-move.ts`) mudam a caixa guardada de
  prateleira numa transação, com o saldo das duas prateleiras, o razão
  (`functions_box_move`, fora da cobrança) e as linhas da abertura dela;
  sugerem o mesmo produto e depois a mais vazia (`destinosDoMover`, sem mudar
  a guarda); recusam reserva no destino e, na origem, só a reserva de pedido
  que já começou a separar (a solicitação aberta e o pedido planned levam a
  reserva junto, partindo-a se a origem ainda cobre parte); recusam também
  prateleira em contagem
  aberta e caixa com outra em cima; a ENTRADA leva o dia FIFO da caixa e a
  origem (`fifo_from_location_id`), e a caixa movida pede etiqueta nova.
  Desenho em `docs/superpowers/specs/2026-11-19-mover-caixa-design.md`. A
  tela é a página `/estoque/mapa/mover` (v3, `pages/estoque-mapa-mover*.tsx`),
  aberta pelo "Mover caixa" do cabeçalho do Mapa e pelo "Mover" do cartão de
  cada caixa guardada, só para quem opera. A tela manda o encaixe que mostrou;
  os movimentos do mover dizem "Mudança de prateleira" (`ROTULO_DO_MOVER`) e
  contam como transferência no relatório. Conferido no emulador em 19/11/2026
  (`docs/plataforma/diagnostico-contagem-ciclica.md`, seção 6, item 5).
- **Recebimento por caixa (fase 1 do mapa, em partes):** desenho, decisões
  e telas em `docs/plataforma/recebimento-com-caixas.md`. A chegada guarda o
  modo (`conference_mode`, `per_line` ou `per_box`; sem o campo, por linha).
  Por caixa só nasce pela callable `createInboundReceipt`, no ambiente de
  `RECEBIMENTO_POR_CAIXA_PROJECTS` (`functions/wms/src/domain/inbound-mode.ts`,
  cópia travada da lista do app em `lib/liberacao.ts`; o `dute-homolog` e,
  desde 03/11/2026, com o OK do Leonardo, o `dute-prod`)
  e para o modelo que confere por caixa (`TEMPLATES_WITH_BOX_RECEIVING`,
  uniformes). A liberação rege só a criação; quem trata a chegada lê o modo
  gravado. Por caixa, toda linha nasce no `RECEBIMENTO`, gravado sempre
  assim (parte 4a, `boxReceiptLineLocation`). A tarefa de guarda da caixa
  (`box_code`) não anda pelo avanço genérico, e a guarda por linha move no
  máximo a quantidade da tarefa (parte 4b). A falta da linha da NF por caixa
  é marcada pela operação, com motivo (`markInboundBoxShortage`, parte 4c).
  A entrada da chegada por caixa tem porta própria
  (`completeInboundBoxReceipt`, regras em `domain/inbound-box-entry.ts`,
  parte 4d): ENTRADA como a por linha, uma guarda por caixa, a chegada
  `received` e em aberto até a última guarda, e o aviso ao cliente só na
  última guarda. A guarda da caixa (`storeInboundBox`, parte 4f) move a
  caixa inteira com o mesmo razão da guarda por linha (paridade travada no
  teste) e não cobra; a régua `billing-callables` roda esse fluxo de
  verdade. A API REST v1, o aviso do portal e o Documentos criam por linha, e
  a conferência e a entrada por linha recusam a chegada por caixa. A tela é a
  parte 5, no Receber: a bancada (`features/warehouse-ops/chegada-por-caixa.tsx`),
  o destino da caixa fechada (`destino-da-caixa.tsx`, o mesmo hook na bancada e
  na guarda), a fila e a guarda da caixa (`guarda-da-caixa.tsx`); a chegada
  avulsa só pede por caixa com a liberação e o modelo do cliente
  (`modoDaChegadaAvulsa`). A etiqueta da caixa do recebimento (parte 6,
  07/11/2026, decisões 28 a 32): a etiqueta e o Mapa leem o conteúdo da
  própria caixa (`lines[]`) e a origem "Recebimento · NF"; a etiqueta sai com
  o destino confirmado ou guardada, pelo Receber ("Etiqueta", "Etiquetas da
  chegada", "Imprimir etiqueta" na guarda, também no celular), e a impressão
  é registrada pela callable `recordInboundBoxLabelPrint` (evento
  `warehouse.box_label_printed`), que alimenta "etiqueta impressa 14:32",
  "etiqueta com B-09" e a timeline da guarda. A caixa do
  recebimento mora em `functions/wms/src/domain/inbound-boxes.ts` (parte 3):
  iniciar, lançar, fechar ou reabrir, sugerir, recusar, confirmar o destino
  (`committing`, a reserva da prateleira) e remover; nunca escreve a chegada,
  usa o encaixe estrito do motor e guarda o conteúdo em `lines[]`, com os
  contadores de rascunho até a guarda. **Só prateleira para o cliente**
  (parte 7, sem liberação por ambiente): o pedido do cliente nunca reserva do
  `RECEBIMENTO` nem da `EXPEDICAO` (regra em
  `lib/dominio/src/areas-de-passagem.ts`, com cópia literal no WMS travada em
  `domain/areas-de-passagem.test.ts`), e o
  `client_inventory` grava `qty_available` (livre das prateleiras) e
  `qty_receiving` (livre do `RECEBIMENTO`) a partir dos saldos do SKU depois
  da escrita; escrita nova da projeção lê todos os saldos do SKU antes da
  primeira escrita. O total, a reserva e o valor da mercadoria não mudam; o
  Estoque do portal mostra o `qty_receiving` como "Em recebimento" (parte
  7d). O saldo parado numa área volta à prateleira pela ação "Guardar" do
  Estoque (parte 7e, `domain/area-putaway.ts`, callables
  `previewAreaPutaway` e `openAreaPutaway`, da coordenação), só do que
  nenhuma guarda aberta vai tirar dali. A rotina `runPortalAvailability`
  refaz uma vez as projeções antigas
  (`domain/disponivel-do-portal.ts`, controle em
  `system_controls/client_inventory_split`; mudou a conta, suba a versão),
  não grava nada com o estoque congelado e só conclui com uma passada limpa
  que começou uma hora depois da primeira rodada.
- **FIFO por data (P8, versão enxuta, decidida em 02/11/2026):** a separação
  tira primeiro o mais antigo, por prateleira e data, sem conteúdo por caixa.
  As datas saem do ledger (o que sobra numa prateleira são as entradas mais
  recentes nela; a ENTRADA da recontagem por caixa, `recountWarehouseBox`,
  vale o dia que o FIFO já dá ao conteúdo da caixa: o da sessão na caixa da
  abertura, `fifo_opening_session_id`, e o da guarda nas outras,
  `fifo_day`), o cliente vê só a data e a quantidade, e o aviso ao cliente
  não cita caixa (`CX-`) nem posição. As
  datas que as telas mostram vêm da
  callable só de leitura `getStockDates` (cliente sem prateleira; equipe por
  prateleira). Desenho, partes e hábitos da prateleira em
  `docs/plataforma/fifo-por-data.md`.
- **Separação com caixa e volumes (decisões de 10/11/2026, em partes):** os
  pedidos da BTG são grandes e levam de 3 a 4 dias para separar. O Leonardo
  decidiu: a lista de separação por prateleira, com impressão, antes de
  16/11; o progresso salvo por linha; o sistema baixa a caixa mais antiga e a
  pessoa só corrige (revê a P8); etiqueta nova para a caixa aberta a cada
  pedido; volumes de expedição com o conteúdo, etiqueta e romaneio; lacre por
  pedido; a caixa vazia deixa de contar em "Posições ocupadas"; toda etiqueta
  mostra todos os produtos; o limite de 100 itens por pedido fica. **A parte 1
  (a lista de separação, só leitura e só o app) está no código:** "Ver itens"
  por prateleira na ordem de caminhada, com a caixa de cada item
  (`lib/warehouse-ops/lista-de-separacao.ts`, o conteúdo de entrada da caixa,
  sem baixa), e "Imprimir lista" (`/pedidos/lista`, a folha A4 em
  `features/warehouse-ops/lista-de-separacao-documento.tsx`). **A parte 6 (a
  etiqueta com todos os produtos) também, para a caixa e a posição:**
  `boxLabels` (`lib/warehouse-labels.ts`) leva até oito produtos a cada
  etiqueta DUTELOG de 100 × 150 mm, com barras em todas as partes. No rolo
  Zebra de 101,6 × 50,8 mm, devolve a primeira
  etiqueta, com até cinco produtos, e as de continuação, com onze cada
  ("etiqueta 2 de 2"); na folha A4, etiquetas completas de até cinco (a
  paginação depende da saída); o rodapé de toda etiqueta leva o logo da
  Dutelog, em preto no rolo da Zebra
  (`components/labels/label-sheet.tsx`). **As partes 2 e 5 (separar com o
  progresso salvo e "Separar menos") também:** a bancada do pedido
  (`/pedidos/separar`) grava cada linha na hora por `setPickLineSeparated`
  (o progresso mora em `pick_lines`, `separated_*`, sem tocar a reserva nem
  o saldo) e conclui por `completeOrderSeparation`, que roda as transições de
  sempre (`advanceWarehouseTaskTransaction`) numa chamada, com o lacre;
  quem opera registra a diferença e só a coordenação conclui o pedido com
  diferença; a contagem cíclica recusa a prateleira com linha já separada
  (`functions/wms/src/domain/pick-progress.ts`), e o cancelamento no meio da
  separação manda o que as linhas já separaram à `EXPEDICAO`, com a guarda de
  volta, como o separado do pedido concluído. **A parte 3 (a caixa na
  separação) também:** o saldo da caixa é o conteúdo de entrada menos o que
  as separações tiraram mais o que as recontagens acertaram (`taken_lines` e,
  desde a contagem por caixa, `count_adjustments` na caixa; a regra em
  `lib/dominio/src/saldo-da-caixa.ts`, com cópia literal no WMS travada em
  `domain/saldo-da-caixa.test.ts` e cópia gerada para as ferramentas do
  acerto em `tools/corrigir-codigo-do-produto/saldo-da-caixa.mjs`, travada
  no vitest do app; nenhuma ferramenta apaga um ajuste: a correção de código
  o leva para o SKU certo junto com as peças, e o acerto recusa mexer no item
  ajustado); separar a linha baixa a caixa mais antiga
  da prateleira na mesma transação, "Outra caixa" informa de qual saiu, a
  caixa de que sai tudo fica `emptied` (fora do Mapa, de "Posições ocupadas"
  e do encaixe), e a caixa aberta fica em "Etiquetas para trocar" até
  `recordBoxBalanceLabelPrint`. O conteúdo de entrada não muda, e o que volta
  à prateleira (cancelamento, devolução) volta sem caixa. **A parte 4 (os
  volumes de expedição) também:** a linha separada entra no volume aberto da
  tarefa (`pick_tasks.volumes`; a regra em
  `functions/wms/src/domain/order-volumes.ts`), "Fechar volume"
  (`closeOrderVolume`) fecha com o peso, opcional, e "Levar a caixa" faz da
  caixa que sai inteira o volume; os números vão de 1 a N, sem buraco. A
  conclusão grava um `packages` por volume, com os `package_items` dele, e o
  lacre continua um por pedido. A etiqueta do volume sai em Estoque ›
  Etiquetas (`?pedido=…&volumes=`), o romaneio em `/pedidos/romaneio`, e os
  dois vão ao cliente: não citam caixa, posição nem valor. "Para entregar"
  diz os volumes e o lacre, e o pedido já separado abre com os volumes em
  `/pedidos/separar`. As partes 2 a 5 entraram na `main` pelo PR 592, com o
  OK do Leonardo em 10/11/2026, e as seis partes estão no `dute-prod` desde a
  publicação manual do mesmo dia (commit `7512f101`, 19:52 UTC, com todas as
  conferências verdes). **A linha em mais de um volume (parte 7, decisões 27 a
  30, aprovada em 11/11/2026):** "Dividir em volumes" fica no "⋯" da linha por
  separar e, na linha já separada, ao lado de "Desfazer", enquanto o que ela
  pôs está no volume aberto; cada volume de cima fecha, com o peso opcional
  no computador, e o último fica aberto, com o resto; tudo se edita e a soma
  sempre fecha. No servidor, `setPickLineSeparated` com `split_volumes`, o
  volume aberto e a linha como a tela os viu (a tela desatualizada recusa com
  `SEPARATION_VOLUMES_CHANGED`), e um `picking.volume_closed` por volume
  fechado. A parte 7 entrou na `main` pelo PR 603 e está no `dute-prod` desde
  a publicação manual de 12/11/2026 (commit `2dd01de`, 13:39 UTC, com todas
  as conferências verdes). Tela só entra com mockup aprovado. Desenho, partes e
  registro em `docs/plataforma/separacao-com-caixas.md`.
- **Multicliente: modelo de operação e pacote são código; o cadastro só aponta
  (19/10/2026).** `artifacts/app/src/lib/operations` registra os
  modelos (`uniformes` pronto, `mobiliario` e `insumos` em construção) e os
  pacotes (`btg`). O cadastro em Configurações › Clientes (`customers`) guarda
  `operation_template` e `sku_prefix`, validados em
  `functions/wms/src/domain/customer-profile.ts`; a projeção `client_profiles` é o
  que o portal lê para montar menu e rotas por modelo. Personalização por
  cliente é PR no pacote dele, nunca configuração de tela. **A área interna
  opera o cliente ativo** (seletor no menu, `src/lib/active-customer*.ts`):
  tela interna grava para ele, nunca para a BTG fixa (`customer-literals.test.ts`
  trava o literal, no app e em `functions/wms/src`, onde o registro sem cliente
  usa `LEGACY_CUSTOMER_CODE`). Nas Functions, `domain/customer-scope.ts` isola os
  clientes: abertura de estoque por cliente (o `system_controls/inventory` é
  só da BTG) e catálogo com dono. **O SKU não se digita**: produto novo nasce
  com `<SIGLA>-000001` gerado em `domain/catalog-codes.ts`, na transação que
  cria o produto (Contagem, Receber, conferência e envio do portal); não existe
  mais cadastro avulso de produto, e o código de barras não se repete dentro do
  cliente. O código do cliente é identidade imutável no Catálogo; o digitado
  errado no Receber se corrige por `tools/corrigir-codigo-do-produto`: com o
  código certo no cadastro, as peças passam para ele e o cadastro errado sai
  (apagado, como no "Remover para corrigir", nunca arquivado, e só sem pedido
  por entregar); com ele livre, o mesmo SKU muda de código. O tamanho errado
  (o XGG que era XG, 16/11/2026) só vai pela transferência, e a peça reservada
  por um pedido só depois de a linha dele separar a menos e a coordenação
  concluir (roteiro e recusas no README da pasta). Ver
  `docs/multicliente-modelos-de-operacao.md` (inclui a ordem dos
  próximos PRs: mobiliário, com patrimônio, e insumos).
- **O nome do produto tem padrão (decidido em 06/11/2026):** o mesmo nome em
  todos os tamanhos da família, o tamanho no campo Tamanho (o fim do código
  do cliente, quando é um tamanho conhecido), o gênero como etiqueta igual
  para tudo ("Masculino" ou "Feminino") e inicial maiúscula em cada palavra:
  "Polo Masculino Piquet Preto". A regra é `padronizarNome` em
  `lib/dominio/src/nome-do-produto.ts`, com os casos em
  `nome-do-produto.casos.json`; as Functions têm cópia literal travada
  (`functions/wms/src/domain/nome-do-produto.ts`) e a ferramenta, a cópia
  gerada (`tools/padronizar-nomes/regras.mjs`, por `gerar-regras.mjs`). O
  produto novo nasce no padrão (`nomeParaGravar`): a Contagem, a chegada
  avulsa, a API e o Catálogo recusam o que contradiz o código, o aviso do
  cliente não recusa; o Catálogo só aplica quando o nome ou o tamanho mudam.
  As listas com uma linha por tamanho mostram "Nome · XG" (`nomeComTamanho`).
  Os nomes antigos mudaram no passo 3, gravado na produção em 18/11/2026
  (201 renomeados, os 218 ativos no padrão), sem planilha
  (`tools/padronizar-nomes/aplicar.mjs`: a proposta do relatório só de
  leitura, `relatorio.mjs`, com as escolhas de 06/11 em `decisoes.mjs` por
  cima, recibo e evento por SKU); roteiro e registro no README da pasta,
  pranchas "proposta" em `docs/mockups/Nome*.dc.html`.
- **Eventos do cliente** (Armazenagem, modelo Uniformes). O evento reúne
  edições. O portal planeja, envia, consulta, imprime e inicia a próxima
  edição. A equipe executa pela agenda e ficha v3 em `/eventos` e
  `/eventos/edicao`. O portal abre em `/portal/eventos`, com as subrotas
  `/portal/eventos/novo`, `/portal/eventos/edicao` e `/portal/eventos/romaneio`. A spec e as decisões estão em
  [Eventos](docs/superpowers/specs/2026-11-26-eventos-design.md) e as
  pranchas em [Mockups](docs/mockups/README.md).
  - Só as Functions do WMS escrevem `client_events`, `client_event_editions`
    e `client_event_prices`. Dinheiro e referência da proposta ficam na
    terceira coleção. Firestore e Storage permitem ao próprio cliente com
    Armazenagem ler os valores, e a `owner`, `admin`, `comercial` e `financeiro`
    ler o preço e a proposta. O papel `wms` não lê valores. A agenda e a ficha
    internas exigem papel da Armazenagem. A escrita de preço no servidor é
    de `owner`, `admin` e `financeiro`.
  - As 15 callables em `functions/wms/src/index.ts` conferem o papel e
    `assertEventosLiberado`. O domínio está em `functions/wms/src/domain/eventos/`.
    Rascunho e ciclo da edição usam `saveEventEdition`, `sendEventEdition`,
    `cancelEventEdition` e `archiveClientEvent`. Arquivos usam
    `attachEventDocument`, `removeEventDocument`, `attachEventPhoto` e
    `removeEventPhoto`. As demais são `confirmEventEdition`, `registerEventMoment`,
    `saveEventEditionTeam`, `receiveEventReturn`, `setEventEditionPrice` e
    `closeEventEdition`. A coordenação usa `adoptOrderIntoEdition` para ligar
    um pedido existente a uma edição enviada. A adoção emite
    `evento.pedido_adotado` e copia o que já ocorreu no pedido. O retorno com
    `sem_estoque` vincula o recebimento já registrado em Devoluções e preserva
    o estoque. [História da Necton 2027](docs/plataforma/eventos-necton-2027.md)
    Os recibos ficam em `operational_operations`
    (`op_evento_*`), a auditoria em `events` (`functions_client_events`, tipo
    `evento.*`, payload estrito sem valores).
  - Enviar itens cria a solicitação com `event_edition_id`. Aprovação, packing
    e entrega atualizam a edição. O retorno das peças boas grava ENTRADA na
    EXPEDICAO com origem `functions_event_return`, fora da cobrança, e abre
    guarda. As avariadas geram devolução. A zeragem preserva as três
    coleções e os registros `functions_client_events` com prefixo `evento.`
    (`EVENTOS_EVENT_TYPE_PREFIX`). O histórico dos modelos antigos segue
    as regras anteriores da zeragem.
  - As callables de Eventos usam a lista `EVENTOS_PROJECTS` com
    `dute-homolog` e `dute-prod`. Leonardo aprovou a inclusão de produção e
    a publicação única em 03/12/2026. O app mantém o espelho dessa lista em
    `EVENTOS_AMBIENTES_LIBERADOS`. O acesso às telas segue os papéis da
    Armazenagem e o modelo Uniformes do cliente. O `dute-btg` fica fora da
    liberação. A publicação de produção terminou em 03/12/2026 às 21:52 UTC
    no commit `05b8adf9`. O legado tinha zero modelos ativos. As três
    callables antigas foram retiradas e as 15 das edições estão ativas.
    O vínculo da Necton aguarda a identificação do pedido e da devolução.
    [Registro da publicação](docs/deploy-functions-manual.md#publicação-dos-eventos-em-03122026)

- **`pnpm` não está no PATH.** Use `corepack pnpm`. Os diretórios
  `functions/wms/` e `functions/comercial/` usam **npm** (cada um tem
  `package-lock.json` próprio), não pnpm. Como o `pnpm-workspace.yaml` inclui
  `functions/*`, dependência nova numa codebase também muda o `pnpm-lock.yaml`:
  rode `corepack pnpm install` na raiz e confira `--frozen-lockfile`.

## Comandos

```powershell
corepack pnpm install
corepack pnpm run typecheck                                   # workspace inteiro
corepack pnpm --filter "@workspace/app" run build
corepack pnpm --filter "@workspace/app" run test    # vitest
corepack pnpm --filter "@workspace/app" run dev

npm --prefix functions/wms run test:unit          # node --test
npm --prefix functions/wms run test:integration   # emuladores Firestore e Storage, exige Java
npm --prefix functions/wms run test:critical      # os dois acima

npm --prefix functions/comercial ci
npm --prefix functions/comercial run test:unit         # node --test
npm --prefix functions/comercial run test:integration  # emulador Firestore, exige Java 21
npm --prefix functions/comercial run test:critical     # os dois acima

npm --prefix functions/core ci
npm --prefix functions/core run test:unit              # node --test
npm --prefix functions/core run test:integration       # emulador Firestore, exige Java 21

npm --prefix functions/rh ci
npm --prefix functions/rh run test:unit                # node --test
npm --prefix functions/rh run test:integration         # emulador Firestore, exige Java 21
```

Teste novo das Functions só roda se entrar na lista fixa do `test:unit` ou do
`test:integration` no `package.json` da codebase.

O `typecheck` do root roda `tsc --build` primeiro, gerando os `.d.ts` de
`lib/api-client-react` e `lib/dominio`. Sem isso um checkout limpo falha com
TS6305.

## Invariantes — não quebrar

Definidas em `docs/roadmap-producao.md` e `docs/manual-producao.md`:

1. **Nenhuma escrita crítica depende do frontend.** Transições de estoque, pedido,
   WMS e faturamento passam por Cloud Functions, com validação de papel, checagem
   do status atual, transação e idempotência.
2. **Toda transição operacional grava evento auditável em `events`**, no mesmo
   fluxo da alteração. A timeline precisa permitir reconstruir decisão e ator.
3. **A IA recomenda, nunca executa.** Genkit/Agent Dute não dá baixa em estoque,
   não fatura, não cria convite e não muda papel. Impacto real exige aprovação
   humana.
4. **`customer_code` é a fronteira de isolamento multi-cliente.** O campo histórico
   `cod_cliente` é código de item/produto do cliente e **não** serve como fronteira
   de acesso.
5. **Permissão é validada por Firestore Rules e backend**, não por componente de
   interface.

## A planilha não é fonte de verdade

`attached_assets/*.xlsx` (`Inventário_BTG_Consolidado`,
`Armazenamento_BTG_Fechamento_mensal`) foi **referência inicial do projeto e não
deve ser usada**. Não derive lógica, preço, taxonomia ou dado dela. As duas
planilhas saíram da árvore e o `.gitignore` recusa `attached_assets/*.xlsx`;
o histórico do git ainda as contém.

O sistema foi zerado e recarregado no go-live de 30/07/2026 a partir do inventário
de abertura e **zerado por completo em 16/10/2026** para um novo go-live
(`tools/full_reset_btg.py`, roteiro e registro da execução em
`docs/novo-go-live-zeragem-total.md`): catálogo, estoque, fluxos, faturamento,
eventos e Agent Dute apagados; acesso, clientes, endereços e lista de preços
preservados. O estoque volta pelo inventário de abertura (Estoque › Contagem). A
fonte de verdade de estoque é o ledger e as coleções operacionais no Firestore.

Notas antigas que tratavam a planilha como origem do modelo de dados foram
removidas justamente por induzirem a erro.

## Dados sensíveis

- `tmp/` e `.secrets/` guardam saídas de trabalho com dado de produção (exports de
  usuários do Firebase Auth, relatórios de reconciliação, snapshot de DNS). Estão
  no `.gitignore` e devem continuar assim.
- Nunca commitar esses arquivos, nunca colar o conteúdo deles em serviço externo,
  nunca incluí-los em imagem de container.
- O deploy monta um diretório de staging com apenas `Dockerfile`, `nginx.conf` e
  `dist/public` para o app operacional — mantenha assim. O site institucional,
  com o painel do Blog, usa o pacote separado gerado por
  `artifacts/dutelog-site/scripts/stage-release.mjs`: apenas Dockerfile, manifests
  das dependências de runtime e `dist/{public,server,runtime}` compilado. Nunca
  enviar a árvore do repositório ou arquivos de configuração privada como contexto.
- Onde cada dado pessoal fica, quem lê e o que falta para a LGPD:
  `docs/plataforma/lgpd.md` (25/10/2026, com as decisões do Leonardo de
  26/10). A retenção roda por codebase, cada uma no que é dela, com a
  liberação própria (`RETENCAO_AMBIENTES_LIBERADOS`), primeiro na
  homologação; hoje, a dos avisos e e-mails e a das fotos da OS, na Operação
  (`runOperacaoRetention`), a do Agent Dute, no núcleo
  (`runAgentRetention`), a das contas removidas, no WMS
  (`runAccountRetention`, com a lista `ACCOUNT_RETENTION_PROJECTS`), e a das
  versões substituídas da exportação do RH (`runRhRetention`), na seção 6 do
  mesmo documento.
- **A operação primeiro** (Leonardo, 26/10/2026): a operação é pequena e
  interna, e nenhuma regra de LGPD entra se não servir a ela ou se puder
  travá-la. As rotinas de retenção ficam desligadas na produção; fotos do
  final e assinatura não têm prazo; o registro de leitura e a exclusão do RH
  não entram (`lgpd.md`, "A operação primeiro").

## A auditoria de código está parcialmente vencida

`docs/auditoria-codigo-2026-07-24.md` tem 70 achados e é um bom mapa, mas é de
24/07 e houve trabalho depois. Alguns achados já foram corrigidos (ex.: liberação
de reserva ao rejeitar solicitação) e outros estão descritos de forma imprecisa.
Os caminhos citados nela e nos `docs/runbook-fase-*.md` são de antes da
reorganização de 19/10/2026 (`artifacts/btg-inventory` hoje é `artifacts/app`;
`functions/` hoje é `functions/wms/`).

**Verifique cada achado contra o código atual antes de agir sobre ele.**

## Como trabalhamos

- Um problema por PR, com teste que falha antes e passa depois.
- Chamada de callable não manda campo `undefined`: o SDK do Firebase o troca
  por `null`, e o servidor recusa `null` no campo só `.optional()` (o defeito
  de 11 e 12/11/2026, `docs/plataforma/separacao-com-caixas.md`, seção 5.2).
  Onde o `null` tem sentido para o servidor (a caixa de apoio da confirmação
  do destino é "no piso, sem empilhar"), ele vai de propósito.
- Comando para rodar na máquina do Leonardo vai sempre com a pasta na frente:
  `cd C:\DEV\Dute` (PowerShell) antes de `firebase deploy`, dos scripts de
  `tools/` e de qualquer `git`. Comando sem a pasta já foi rodado no lugar errado.
- Sistema visual do WMS: ver `docs/sistema-visual.md`. O teste
  `src/lib/theme-colors.test.ts` trava cor fixa e valor fora da escala
  (raio, vidro, sombra e tamanho de texto arbitrários).
- CI verde antes de publicar (jobs `checagens` e `integracao` do
  `ci.yml`; a suíte de cada codebase continua nos dois).
- Não refatorar os arquivos grandes (`functions/wms/src/domain/operations.ts` e
  `functions/wms/src/index.ts`, ~6.700 linhas cada) antes de haver teste nas trilhas
  de dinheiro e estoque. A porta das callables do WMS (login, perfil ativo,
  papel que o WMS atende e cliente com armazenagem) está travada para todas por
  `functions/wms/src/callables-auth.integration.test.ts`, e quem passa da
  checagem de papel em cada uma (com a frase que recusa os outros), por
  `functions/wms/src/callables-papeis.integration.test.ts`: mudar quem passa
  numa callable é mudar a linha dela ali, e callable nova sem linha reprova.
- Publicar só a partir de `main` limpa e atualizada. Pelo CI a tag da imagem é o
  commit; pelo roteiro manual é timestamp — aí a rastreabilidade depende dessa
  disciplina.
