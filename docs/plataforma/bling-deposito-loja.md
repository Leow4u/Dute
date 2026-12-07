# Consulta ao depósito da loja no Bling

O portal do BTG mostra o saldo **físico** do depósito da loja, com a data da
última leitura completa. Uma venda, um estorno ou uma movimentação da loja é
registrada pela equipe no ERP. A saída física do depósito local é registrada
na Dutelog e independe da disponibilidade do Bling.

## Conectar pelo STORE em homologação

1. Em **Estoque → Gerenciar estoques**, a administração abre **Depósito local** do STORE do BTG, habilita o depósito e escolhe quem pode gerenciar a conexão. A pessoa precisa ter acesso ao STORE. Ver saldos, fazer pedidos e operar o depósito continuam com suas permissões próprias.
2. No portal do cliente, essa pessoa abre **Estoque → STORE** e toca em **Conexões**, ao lado do título. No painel, seleciona **Bling → Conectar**. O navegador abre a página oficial do Bling. O responsável pela conta da loja autoriza o aplicativo a consultar produtos, depósitos e estoques.
3. O Bling devolve a pessoa ao STORE na mesma guia. O servidor confere a autorização e a permissão atual. Escolha o depósito da **loja física** e um produto com o mesmo código comercial e variação nos dois sistemas. Teste a leitura e confirme o vínculo. O teste aceita um saldo real igual a zero.
4. Com o STORE vinculado ao LOCAL, o acesso aos dois estoques permite comparar os saldos com a loja. Quem só tem acesso ao LOCAL pode consultar os recebimentos, as reposições e o saldo do depósito no prédio do BTG. A administração escolhe quais dessas pessoas também podem movimentá-lo. Para validar a leitura do Bling, compare um SKU e tamanho com o mesmo depósito no ERP e confira a data após uma venda ou estorno já registrado.

A conexão pertence ao estoque e é independente da pessoa que autorizou. O primeiro provedor disponível é o Bling, no STORE do BTG. O catálogo e os pedidos permanecem disponíveis durante a configuração. O portal retorna ao mesmo estoque tanto no computador como no celular.

## Preparar o aplicativo e os segredos da homologação

Faça esta configuração uma vez no projeto `dute-homolog`:

- Cadastre o aplicativo no Bling e selecione permissões de consulta para os produtos, depósitos e saldos necessários. Cadastre o endereço HTTPS de retorno **exatamente** como `https://dute-app-368642218894.southamerica-east1.run.app/portal/estoque`.
- No Secret Manager, crie `bling-connection-app`. Adicione uma versão JSON com os campos `client_id` e `client_secret` fornecidos pelo Bling. A autenticação inicial usa o código retornado pelo provedor e a renovação usa o refresh token.
- Crie o segredo `bling-shop-oauth-btg-store` para receber as versões de tokens do STORE. As referências privadas no Firestore identificam a versão pertencente a cada autorização. Conexões manuais pré-existentes continuam usando seu segredo original até a troca ou desconexão.
- Confira a conta **de execução das funções** na configuração das Cloud Functions de homologação. Conceda a ela `secretmanager.versions.access` em `bling-connection-app`. Em `bling-shop-oauth-btg-store`, conceda `secretmanager.versions.access`, `secretmanager.versions.add` e `secretmanager.versions.destroy` para leitura, rotação e descarte. Restrinja os vínculos aos respectivos segredos. A criação dos dois segredos é feita pela administração do projeto.

O ensaio de estoque em homologação registra os metadados visíveis desses dois segredos, o estado do depósito local e a quantidade de pessoas indicadas para gerenciar conexões. A confirmação do acesso real da loja depende do consentimento de uma pessoa autorizada no Bling e da leitura de um SKU do depósito escolhido.

## Leitura e falhas

A callable `getLocalShopBalances({ customer_code, stock_id })` autentica a
pessoa e confere a ACL do STORE, a habilitação do depósito e, quando há um estoque de destino vinculado, o acesso a esse destino. A função
consulta os códigos da projeção `client_inventory` do estoque e relaciona os
IDs às variantes por `GET /produtos`. Em seguida faz
`GET /estoques/saldos/{idDeposito}` com esses IDs. O valor exibido vem de
`saldoFisicoTotal` desse depósito. O conector também consulta os depósitos disponíveis em `GET /depositos`. As chamadas POST ao Bling trocam ou renovam credenciais em `/oauth/token`. O navegador recebe apenas códigos, quantidades e data.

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
Se o ERP revogar a autorização, a pessoa responsável pode reconectar a conta pelo STORE.

Documentação oficial do Bling: [referência da API](https://developer.bling.com.br/referencia),
[OAuth e escopos](https://developer.bling.com.br/aplicativos) e
[URL da API v3](https://developer.bling.com.br/migracao-url).
