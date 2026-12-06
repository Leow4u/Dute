# Novo go-live: zeragem total do Firestore

Roteiro para apagar **todos os dados** de produção (`dute-btg`) e começar do
zero, recadastrando produtos pelo inventário de abertura. É diferente da
zeragem de 30/07/2026 (`tools/reset_btg_inventory.py`), que apagou só
catálogo, saldo e fluxos físicos e preservou faturamento, eventos e agente.

A ferramenta é `tools/full_reset_btg.py`. Ela **descobre as coleções no banco**
(`listCollectionIds`) em vez de usar uma lista fixa: a zeragem de julho deixou
para trás `request_counters` (numeração PED-/ENV-) e `ops_aggregates` (totais
do painel) porque essas coleções nasceram depois do script.

A zeragem é do WMS e **nunca apaga dado do Comercial**
(`docs/plataforma/fase-6-comercial.md`), em nenhum modo.

## O que é apagado e o que fica

| Grupo | Coleções | Padrão |
|---|---|---|
| Acesso e configuração do sistema | `users`, `invites`, `customer_accounts`, `system_settings` | **Nunca apagadas.** Sem elas ninguém entra: o login é por convite e o papel vem de `users`. |
| Comercial | `customer_locations`, `customer_contacts`, `contracts` (e `aditivos`), `lpu_items`, `price_tables`, `freight_rate_books` (e `versions`), `demands`, `quotes` (e `revisoes`), `client_authorizations`, `medicoes`, `demand_counters`, `comercial_operations` | **Nunca apagadas**, nem com `--include-setup`. As subcoleções ficam com o pai: o script só lê e apaga documentos das coleções raiz, e recusa apagar qualquer caminho dentro destas. |
| Operação | `collaborators`, `vehicles`, `operacao_operations`, `service_orders`, `service_order_counters`, `service_requests`, `client_notifications`, `email_outbox`, `notification_cursors`, `client_notification_reads` | **Nunca apagadas**, nem com `--include-setup`. Cadastro, ordens de serviço, as solicitações de OS pelo portal e os avisos do portal (o sino, até quando cada login viu, a fila de e-mail e o cursor da rotina). |
| Financeiro | `faturas`, `pagamentos`, `client_faturas`, `financeiro_operations`, `nf_emissoes`, `nf_baixas` | **Nunca apagadas**, nem com `--include-setup`. A fatura da demanda (NF registrada, Fase 4), os pagamentos dela, a NF como o cliente vê no portal, os recibos e as filas da Omie (Fase 7, parte 7.4): a emissão da NFS-e, que reserva a demanda e guarda a nota autorizada, e a baixa do recebimento. |
| Zap | `zap_conversations`, `zap_messages`, `zap_access` | **Nunca apagadas**, nem com `--include-setup`. Conversas de WhatsApp do painel, o texto e o registro de quem abriu (`docs/plataforma/zap.md`). |
| Eventos | `client_events`, `client_event_editions`, `client_event_prices` | **Nunca apagadas**, nem com `--include-setup`. A história de cada edição (o que foi, o que voltou, fotos e preço) é do cliente para o ano seguinte; os pedidos e movimentos ligados a ela vão embora, e a edição guarda as próprias cópias (`docs/superpowers/specs/2026-11-26-eventos-design.md`). |
| Estrutura | `customers`, `client_profiles`, `client_access`, `locations`, `warehouse_positions`, `billing_price_list`, `billing_config` | Preservadas. Com `--include-setup` são apagadas também, menos quando há cadastro com `stage` (abaixo). |
| Tudo o mais | catálogo, saldos, movimentações, inventários, recebimentos, putaway, solicitações, pedidos, revisões e recibos de frete por pedido (`order_freight_finance`, `order_freight_operations`), reservas, picking, packing, envios, devoluções, exceções, **faturamento** (competências, faturas, manual, snapshots), **eventos** (menos os do Comercial, da Operação, do Financeiro e dos Eventos do portal), o modelo de evento antigo (`client_event_templates`), caixa, notificações, conversas e conhecimento do Agent Dute, documentos, contadores PED-/ENV- e de SKU (`sku_counters`: a numeração `<SIGLA>-000001` recomeça), agregados do painel, recibos de idempotência e qualquer coleção nova | Apagadas. `--keep <coleção>` (repetível) preserva uma coleção específica depois de revisar o dry-run. |

**Eventos do Comercial, da Operação, do Financeiro e dos Eventos do portal.**
Ficam em `events`, junto dos do WMS. A zeragem apaga só os eventos cujo
`source` não é `functions_comercial`, `functions_operacao`,
`functions_financeiro` nem `functions_client_events` com o tipo `evento.*`; o
dry-run mostra quantos ficam em `preserve_events`, `preserve_operacao_events`,
`preserve_financeiro_events` e `preserve_eventos_events`. O modelo de evento
antigo grava a mesma origem com o tipo `client_event_template.*`: esses
eventos vão embora com `client_event_templates`.

**Estoques por cliente.** A zeragem preserva os nomes e os acessos de
`client_access/{cliente}/stocks/{estoque}`. Com `--include-setup`, o plano
identifica os clientes com estoques configurados e interrompe a remoção de
`customers` ou `client_access`, inclusive quando a lista de pessoas está
vazia. Para manter a estrutura desses clientes, use `--keep customers --keep
client_profiles --keep client_access`. A gestão de estoques aguarda o fim da
zeragem para gravar novos estoques ou alterar os acessos.

**Cadastro com `stage`.** O Comercial marca prospect e cliente com o campo
`stage` em `customers`. Com `--include-setup`, se algum cadastro tem esse
campo, a zeragem **para antes de qualquer escrita**, no dry-run e no apply, e
lista os cadastros. Apagá-los deixaria contratos, demandas e orçamentos sem
cliente, e preservar só eles deixaria o cliente sem perfil e sem módulos
(`client_profiles` e `client_access` sairiam). Rode sem `--include-setup` ou
mantenha o cliente inteiro com `--keep customers --keep client_profiles --keep
client_access`.

**Edição dos Eventos em aberto.** A edição enviada, confirmada, separada ou no
evento (de `enviado` a `no_evento`) depende da solicitação, do pedido e das
reservas, que a zeragem apaga: sem eles, ela não anda mais. Com uma edição
assim, a zeragem **para antes de qualquer escrita**, no dry-run e no apply, e
lista as edições (`ced_… (evento e label, cliente, status)`); se uma abrir
entre o plano e o congelamento, para também, e o controle de estoque volta ao
estado anterior. Antes de zerar, cancele as enviadas, confirmadas e separadas
e registre o retorno das que estão no evento. O rascunho e as edições
retornadas, fechadas e canceladas não impedem (decisão do Leonardo,
26/11/2026).

`system_controls/inventory` é reescrito por inteiro ao final: estoque não
inicializado, inventário de abertura obrigatório, movimentações liberadas. Em
`events`, além dos eventos do Comercial, fica um evento
`system.full_reset_completed` com contagens (inclusive dos eventos do
Comercial preservados), hash do backup e caminho do export: é o primeiro
registro da nova auditoria do WMS.

Fora do alcance da ferramenta:

- **Firebase Authentication** (contas de login): preservado por desenho.
- **Cloud Storage** (`dute-btg.firebasestorage.app`: fotos de produto, anexos
  de envio, documentos): não é tocado. Limpeza manual opcional no fim deste
  roteiro.
- **Subcoleções**: o script não desce nelas. Hoje só o Comercial tem
  (`aditivos`, `revisoes`), e o pai é sempre preservado.
- Código, Cloud Functions, índices do Firestore e regras: nada muda.

## Antes de rodar

1. **Operação parada.** Pedidos, envios, recebimentos e solicitações em
   aberto são apagados junto; conclua ou aceite como perdidos. As edições dos
   Eventos em aberto impedem a zeragem: cancele ou registre o retorno de cada
   uma antes (ver "Edição dos Eventos em aberto").
2. **Financeiro guardou as faturas.** `client_invoices` e `billing_periods`
   somem do sistema. Exporte ou imprima faturas e relatórios de cada
   competência emitida para a guarda contábil antes de prosseguir.
3. **Decida `--include-setup`.** Sem a flag, cliente, endereços, lista de
   preços e configuração de cobrança continuam. Com ela, tudo isso precisa ser
   recadastrado, e o cliente deve voltar com **o mesmo `customer_code`**
   (`BTG Pactual`) dos perfis em `users`, senão os usuários do portal perdem o
   vínculo. Com o Comercial em uso, os cadastros com `stage` impedem a flag
   (ver acima).
4. **Bucket do export existe**, no projeto `dute-btg`, na mesma localização do
   banco (o export recusa bucket em outra). Confira a localização e crie:

   ```powershell
   gcloud firestore databases describe --database="(default)" --project dute-btg --format="value(locationId)"
   gcloud storage buckets create gs://dute-btg-firestore-backups --project dute-btg --location southamerica-east1 --uniform-bucket-level-access
   ```

   Sem o bucket, o `--apply` para no export com "nada foi apagado" e o
   controle de estoque volta ao normal; basta criar o bucket e repetir.

5. `gcloud` autenticado como `leonardo@dutelog.com.br`, projeto `dute-btg`,
   `main` limpa e atualizada, Python 3 disponível.

## Passo a passo

### 1. Dry-run

```powershell
python tools\full_reset_btg.py
```

Imprime o plano em JSON: cada coleção com contagem, separada em `delete` e
`preserve`, os eventos do Comercial que ficam (`preserve_events`), o estado
atual de `system_controls/inventory` e a frase de confirmação. Nada é
alterado. Revise a lista `delete`: se algo precisa ficar, repita com `--keep
<coleção>`; se quer apagar a estrutura, acrescente `--include-setup`. Se o
dry-run termina com "têm o campo stage", siga a mensagem (ver "Cadastro com
`stage`"); se termina com "edições dos Eventos em aberto", feche cada uma como
a mensagem diz (ver "Edição dos Eventos em aberto").

### 2. Aplicar

```powershell
python tools\full_reset_btg.py --apply --export-to gs://dute-btg-firestore-backups/full-reset --confirm "APAGAR TUDO dute-btg/(default)"
```

Com `--include-setup` e/ou `--keep` iguais aos do dry-run. O script, nesta
ordem:

1. Confere os cadastros com `stage` (só importa com `--include-setup`). Se
   houver, para sem alterar nada.
2. Congela movimentações em `system_controls/inventory`
   (`reconciliation_status: full_reset_running`). O Comercial não congela:
   segue funcionando, e o que ele grava fica.
3. Lê tudo o que vai apagar e confere de novo o `stage`: um prospect criado
   depois do plano desfaz o congelamento e para, **sem apagar nada**. Grava
   backup local em `.backups/full-reset-<timestamp>.json` com `.sha256` (pasta
   ignorada pelo git; contém dado de produção, não sai da máquina).
4. Roda o **export gerenciado** `gcloud firestore export` para
   `<--export-to>/full-reset-<timestamp>` e espera concluir. Se falhar
   (bucket inexistente, permissão), **nada é apagado** e o controle volta ao
   estado anterior.
5. Com `--include-setup`, apaga primeiro os cadastros de `customers`, todos
   num commit atômico e cada um com a precondição `updateTime`. Se algum mudou
   desde a leitura (ganhou `stage` durante o export, por exemplo), nenhum sai,
   **nada é apagado** e o controle volta ao estado anterior. Depois apaga o
   resto em lotes de 400, menos os eventos do Comercial.
6. Verifica com leituras fortes que só sobrou o preservado (inclusive
   coleções que tenham surgido durante a execução; eventos do Comercial não
   contam como sobra). Se sobrar algo, para com o estoque congelado; rodar de
   novo conclui.
7. Reescreve `system_controls/inventory` e grava o evento de go-live.

A saída final tem `ok: true`, contagens por coleção, caminho do backup, hash e
URI do export. Guarde essa saída.

## Depois

1. Se usou `--include-setup`: recadastrar cliente (mesmo `customer_code`),
   endereços do armazém, lista de preços e configuração de cobrança no app.
2. **Inventário de abertura** em Estoque › Contagem, aba "Inventário de
   abertura" (Estoque › Itens mostra o aviso com o atalho enquanto a
   abertura estiver pendente): iniciar sessão, contar cada produto (código
   do cliente, SKU, nome, categoria, custo, quantidade, endereço, fotos) e
   concluir. É uma sessão por cliente: concluída, não abre de novo. Até
   concluir, o portal mostra "Inventário inicial em andamento" sem saldos e
   pedidos de saída são recusados. Não existe carga em massa; o importador
   da planilha segue congelado de propósito. A aba saiu do app em 08/10/2026
   (PR 68) e voltou em 16/10, depois da zeragem.
3. Financeiro abre a competência corrente. A numeração PED-/ENV- recomeça em
   0001.
4. Cloud Storage, opcional. Apague só o que é do WMS (fotos de produto,
   anexos de envio, documentos operacionais). **Nunca apague prefixo do
   Comercial**, como os anexos de contrato, **nem os dos Eventos**
   (`eventos/` e `portal/<cliente>/eventos/`): as fotos, os documentos e os
   anexos de cada edição são da história que a zeragem preserva. Liste o
   bucket e o conteúdo de cada prefixo antes do `rm`:

   ```powershell
   gcloud storage ls gs://dute-btg.firebasestorage.app/
   gcloud storage ls "gs://dute-btg.firebasestorage.app/<prefixo>/"
   gcloud storage rm -r "gs://dute-btg.firebasestorage.app/<prefixo>"
   ```

5. Atualizar a data de go-live no `CLAUDE.md` e nesta pasta.

## Rollback

O export gerenciado é a cópia restaurável, mas tem o banco inteiro, e o
Comercial segue gravando durante e depois da zeragem. **Nunca importe o export
inteiro no `(default)`.** O import sobrescreve cada documento pelo mesmo
caminho e voltaria o Comercial ao estado da hora do export. O pior caso é
`demand_counters`: o contador volta, as demandas criadas depois continuam e a
numeração se repete. `quotes`, `contracts`, `customers` e as outras perderiam o
que foi gravado depois.

Volte só as coleções que a zeragem apagou. O import de coleções escolhidas só
aceita export feito com `--collection-ids`, então o caminho passa por um banco
novo, como em `docs/plataforma/backup-e-recuperacao.md`:

```powershell
$d = Get-Date -Format yyyyMMddTHHmm
gcloud firestore databases create --database=recuperacao-zeragem --location=southamerica-east1 --project dute-btg
gcloud firestore import gs://dute-btg-firestore-backups/full-reset/full-reset-<timestamp> --database=recuperacao-zeragem --project dute-btg
gcloud firestore export gs://dute-btg-firestore-backups/rollback-$d --collection-ids=<colecoes> --database=recuperacao-zeragem --project dute-btg
gcloud firestore import gs://dute-btg-firestore-backups/rollback-$d --collection-ids=<colecoes> --database="(default)" --project dute-btg
gcloud firestore databases delete --database=recuperacao-zeragem --project dute-btg
```

`<colecoes>` são as chaves de `deleted_collections` da saída final (estão
também no evento `evt_full-reset-<timestamp>`), separadas por vírgula. Nenhuma
é do Comercial. Antes do último import, confira:

- `events`: o import regrava pelo mesmo id os eventos do Comercial que estavam
  no export; os gravados depois ficam.
- `customers` (só com `--include-setup`): volta ao estado do export. Um
  cadastro refeito depois com o mesmo id é sobrescrito.
- `system_controls`: volta como estava no export, com as movimentações
  congeladas (`full_reset_running`). Confira `system_controls/inventory`
  depois do import.

O import não apaga o que foi criado depois. Remova o evento
`evt_full-reset-<timestamp>` se não fizer sentido mantê-lo.

O backup JSON local é uma segunda cópia, legível com Python; não há
restauração automática para ele (`tools/restore_btg_inventory.py` reconhece
só o formato da zeragem de estoque e recusa este).

## Se parar no meio

| Momento | Estado | O que fazer |
|---|---|---|
| Cadastro com `stage` no plano | nada alterado | Rodar sem `--include-setup` ou com os três `--keep` do cliente. |
| Prospect criado depois do plano | nada apagado, controle restaurado | Igual à linha de cima. |
| Antes do export | nada apagado, controle congelado | Rodar de novo; o script aceita o próprio congelamento (`full_reset_running`). |
| Export falhou | nada apagado, controle restaurado | Corrigir bucket/permissão e rodar de novo. |
| Cadastro de `customers` mudou durante o export | nada apagado, controle restaurado | Rodar de novo. Se ele ganhou `stage`, a nova rodada para no plano: siga a primeira linha. |
| Durante ou após o delete | parcialmente apagado, controle congelado | Rodar de novo para concluir. Para voltar, siga o Rollback, nunca o import do export inteiro. |

## Histórico de execuções

| Data | Resultado | Export | Backup local (SHA-256) |
|---|---|---|---|
| 16/10/2026 11:54 UTC | Parou no export: bucket inexistente. Nada apagado, controle restaurado. | — | `full-reset-20261016T115443Z.json` |
| 16/10/2026 11:57 UTC | **Concluída.** Preservadas as 8 coleções padrão (acesso e estrutura; sem `--include-setup`). Apagadas, entre outras: 373 produtos, 373 SKUs, 616 saldos, 620 movimentações, 727 eventos, 112 reservas, contadores PED/ENV, playbooks e conhecimento do Agent Dute. | `gs://dute-btg-firestore-backups/full-reset/full-reset-20261016T115746Z` | `full-reset-20261016T115746Z.json` (`1bf95b12…56f7`) |

Depois da execução de 16/10: inventário de abertura pendente no app (Estoque ›
Contagem); playbooks do
Agent Dute precisam ser semeados de novo (Agent Dute > Playbooks); modelos de
pedido do portal e memória do agente recomeçam vazios.
