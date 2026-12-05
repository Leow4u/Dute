# Consulta ao depósito da loja no Bling

O portal do BTG mostra o saldo **físico** do depósito da loja, com a data da
última leitura completa. Uma venda, um estorno ou uma movimentação da loja é
registrada pela equipe no ERP. A saída física do depósito local é registrada
na Dutelog e independe da disponibilidade do Bling.

## Habilitar em homologação

1. Na conta Bling da loja, criar ou usar um aplicativo OAuth autorizado a
   **consultar produtos e estoques**. A equipe administradora deve conferir o
   ID do depósito físico da loja e validar um SKU, inclusive o tamanho. Os
   códigos comerciais do STORE devem coincidir com os códigos no Bling.
2. No fluxo OAuth do aplicativo, conferir o `state` no retorno e trocar o
   authorization code pelos tokens no servidor. Cadastrar no Secret Manager do
   projeto **dute-homolog** um segredo exclusivo deste aplicativo e cliente.
   O nome começa com `bling-shop-`. O conteúdo é um objeto JSON com
   `client_id`, `client_secret` e `refresh_token`. Opcionalmente, incluir
   `access_token` e sua data de expiração em UTC, em `expires_at` (ISO 8601).
   A conta de execução de `getLocalShopBalances` precisa de
   `roles/secretmanager.secretAccessor` e `roles/secretmanager.secretVersionAdder`
   **neste segredo**. A função salva cada renovação OAuth como uma nova versão.
3. No Firestore de homologação, em
   `client_access/BTG Pactual/stocks/store/local_integrations/bling_shop`,
   cadastrar os campos `enabled` (booleano), `deposit_id` (string com o ID
   numérico exato) e `oauth_secret` (nome do segredo, sem caminho nem versão).
   Manter os tokens apenas no Secret Manager. Para desligar, definir `enabled`
   como `false`. O portal não oferece edição desses parâmetros.
4. Entrar no portal com uma pessoa liberada para o STORE e consultar os
   saldos por local. Comparar um SKU e sua variação com o saldo físico desse
   mesmo depósito no ERP. Na homologação, conferir no ERP os efeitos de uma
   venda e de um estorno já registrados, consultar novamente após a validade da
   leitura e comparar o horário e o saldo. Uma pessoa sem acesso ao STORE não
   deve conseguir ler nem o saldo já consultado por outra.

## Leitura e falhas

A callable `getLocalShopBalances({ customer_code, stock_id })` autentica a
pessoa e confere a ACL do STORE e a habilitação do depósito local. A função
consulta os códigos da projeção `client_inventory` do estoque e relaciona os
IDs às variantes por `GET /produtos`. Em seguida faz
`GET /estoques/saldos/{idDeposito}` com esses IDs. O valor exibido vem de
`saldoFisicoTotal` desse depósito. O único POST ao Bling é a renovação OAuth
em `/oauth/token`. O navegador recebe apenas códigos, quantidades e data.

O portal pode reaproveitar uma leitura por um minuto. Depois disso, a próxima
consulta atualiza o espelho. Consultas simultâneas compartilham a operação.
Uma venda ou estorno já afeta o saldo do ERP. Consultar o mesmo saldo várias
vezes apenas substitui a leitura anterior.

| Estado devolvido | O que mostrar |
| --- | --- |
| `current` | Saldo físico lido e horário da conclusão. |
| `refreshing` | Consulta em andamento. Se houver, valores e data da última leitura. |
| `unavailable` | Falha temporária, de autenticação ou de permissão no provedor. Preservar a última leitura completa e seu horário. O servidor permite nova tentativa após 30 segundos. |
| `not_configured` | Integração desligada, configuração incompleta ou segredo ainda não cadastrado. Exibir sem saldo nem data. |

Um item sem correspondência não recebe saldo zero. A primeira indisponibilidade
deixa o saldo sem informação. A troca do depósito invalida o espelho anterior.
Se o ERP revogar a autorização, a equipe deve autorizar novamente o aplicativo
e atualizar a versão do segredo.

Documentação oficial do Bling: [referência da API](https://developer.bling.com.br/referencia),
[OAuth e escopos](https://developer.bling.com.br/aplicativos) e
[URL da API v3](https://developer.bling.com.br/migracao-url).
