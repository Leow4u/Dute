# Estoques por área e reservas por obra

O perfil **Mobiliário** permite manter vários estoques de um cliente no mesmo galpão. Cada linha identifica o estoque responsável, o produto, sua condição e a posição de guarda. Um mesmo produto pode estar na mesma posição física em duas áreas. O cadastro do produto determina se a equipe recebe por quantidade ou identifica cada peça.

## Preparação por cliente

1. Em **Configurações › Clientes**, confira o modelo Mobiliário, a sigla e o contrato de armazenagem. Em **Estoque › Gerenciar estoques**, use os estoques já cadastrados e crie as áreas que faltam. Atribua consulta ou movimentação às pessoas da conta. A movimentação inclui consulta. **Geral** é interno e recebe os materiais ainda por classificar.
2. Confira as posições ativas da zona do cliente no mapa do armazém. Na bancada de mobiliário, simule a conciliação e revise os impedimentos indicados. Conclua no fluxo original as remessas em execução e os recebimentos ou triagens pendentes.
3. Prepare a conciliação até o lote final. Compare unidades e reservas com o estoque anterior. A ativação relê a origem e exige nova conciliação caso os valores tenham mudado. O histórico de origem fica preservado. Os registros anteriores sem identificação explícita de estoque pertencem ao estoque principal, conforme a regra do WMS. Registros com uma área identificada preservam essa área. Um código de estoque válido que perdeu seu cadastro vai para Geral com a referência de origem.
4. Ative o fluxo para aquele cliente. Confira os saldos por área e atribua eventuais saldos de Geral aos estoques responsáveis. A atribuição mantém o vínculo de uma reserva importada. Materiais vindos do recebimento seguem para a guarda. Para transferir entre estoques depois da classificação, use a transferência de saldo livre.
5. Para clientes que já compartilhavam anexos pelo portal anterior, identifique os arquivos no Storage com URLs de download emitidas e revogue ou rotacione os tokens dos arquivos restritos antes de liberar pessoas com acesso parcial. Alterar as permissões no portal não invalida URLs antigas que alguém já recebeu. As fotos novas de mobiliário são servidas por chamada autenticada.
6. Entre com usuários de cada área. Confira o estoque, a obra e o comprovante de uma retirada com um gestor que consulte ambas e com uma pessoa que consulte apenas uma delas.

## Operação

- **Chegada e guarda.** Informe estoque, produto e obra opcional. Para peça identificada, confira cada unidade, registre foto, conservação e patrimônio ou série quando conhecidos. A etiqueta Dutelog identifica a peça mesmo quando o cliente não fornece patrimônio. Associe a peça, caixa ou palete à posição e registre a área ocupada quando aplicável. A guarda de material apto destinado a uma obra confirma a reserva. Peças em triagem permanecem bloqueadas.
- **Reserva.** Em **Estoque** ou **Obras**, reserve quantidade com a condição pretendida ou um patrimônio determinado. Uma obra pode reunir vários estoques. O pedido de transporte pode ser feito em outra data. O material ainda reservado permanece no galpão.
- **Retiradas.** Solicite os itens de cada etapa. Cada pedido identifica o estoque de origem. Pedidos de áreas distintas podem usar o mesmo identificador de viagem. No despacho, confira as unidades e os patrimônios. A quantidade despachada passa a **Em trânsito**. Na entrega, registre o comprovante. A confirmação consome a reserva expedida sem uma segunda baixa do saldo físico. Cancelar uma retirada antes do despacho restaura a reserva da obra.
- **Serviços.** A devolução referencia a entrega original e passa pela triagem. A manutenção mantém a quantidade bloqueada até a conclusão. O descarte passa por autorização de owner ou admin antes da baixa. O histórico fica vinculado à área responsável.
- **Cobrança.** Vincule os itens aplicáveis à tabela vigente do contrato no Comercial. As unidades disponíveis são peça-dia, posição-dia, viagem despachada e manutenção concluída. O cálculo usa o pico diário de peças e as posições físicas ocupadas no dia. A mesma posição usada por duas áreas conta uma vez, assim como uma viagem que atende dois estoques. Confira a prévia antes de emitir a competência. A visão financeira consolidada do portal exige concessão própria, módulo financeiro e abrangência de todas as áreas da cobrança.

## Verificação do piloto

No ambiente de homologação, use duas áreas e uma obra. Guarde 20 cadeiras em Gestão de Espaços e 10 em Predial na mesma posição. Reserve 8 de Gestão de Espaços e um monitor específico de Predial. Entregue 5 cadeiras na primeira viagem. Confira 12 cadeiras disponíveis e 3 reservadas em Gestão de Espaços, 10 cadeiras em Predial e o monitor identificado. Na segunda viagem, entregue o restante e confira os dois comprovantes, a ausência de nova baixa e a prévia das viagens. Reconcilie o físico por área, produto e posição antes de ampliar o piloto.

Após a ativação, a bancada por área é a origem das novas movimentações. Os fluxos antigos preservam o histórico do cliente. Em caso de divergência, interrompa a movimentação do cliente, confira os registros de origem, as alocações, o material em trânsito e as operações concluídas antes de corrigir o saldo. Desligar manualmente o marcador com operações já realizadas faria o portal voltar aos saldos anteriores à ativação.

## Integração

A consulta autenticada `GET /api/v1/armazenagem/mobiliario` aceita uma chave pessoal com escopo `armazenagem:ler` e o filtro opcional `stock_id`. O cliente vem da conta da pessoa. A resposta em `data` inclui os estoques autorizados, saldos, obras e operações associados. Uma obra compartilhada mostra somente os registros visíveis àquela pessoa. Na aplicação, as escritas passam por `mutateFurnitureInventory` com cliente, ação, dados e chave de idempotência. Uma repetição da mesma operação devolve o resultado original após revalidar o acesso.
