# Manual do portal do cliente

Para o login de papel `cliente`, da empresa cliente da Dutelog. As telas
mostram só rótulos, dados e ações; o que elas não explicam está aqui. O
desenho e o registro ficam em `docs/plataforma/fase-4-financeiro.md` (as OS,
as NFs e os avisos), `fase-2-nucleo.md` (os módulos contratados) e
`fase-5-memoria.md` (os itens parados e o Agent Dute).

**Só a empresa do login.** O convite liga o login a um cliente
(`customer_code`). O portal lê e grava só por ele, e as regras e as callables
recusam o dado de outro cliente.

**Valores.** A OS não tem preço: nem a OS nem o comprovante mostram valor. O
cliente vê o valor das próprias faturas (a fatura mensal, as NFs dos serviços
com o valor de cada demanda e o "A pagar", em Faturas e em Minhas OS) e o
valor de custo do próprio estoque, base do seguro.

## Entrar

- **O acesso é por convite**, feito em Configuração (`owner` e `admin`): na
  página do cliente (Clientes › o cliente, seção "Portal do cliente",
  "Convidar", já com o cliente) ou em Pessoas e acessos (aba Clientes,
  "Convidar pessoa", escolhendo o cliente), para o cliente cadastrado (não
  prospect), sem arquivo, com o portal ligado (não "Sem portal") e com a
  sigla do SKU; a BTG passa sempre. **"Enviar convite"** agenda o envio
  automático, normalmente na próxima rodada da fila (a cada 5 minutos), e
  também copia o link para compartilhar. A situação do e-mail aparece na
  linha do convite, na página do cliente e na busca de Pessoas e acessos;
  pelas ações do convite ("…"), é possível copiar o link ou **"Reenviar
  convite por e-mail"** (enquanto não houver outro envio agendado). Falhas
  temporárias têm novas tentativas automáticas. Convites revogados ou já
  aceitos não são enviados. Na homologação, só endereços `@dutelog.com.br`
  recebem; os demais ficam como "E-mail não enviado".
  "E-mail enviado" indica que o provedor aceitou o envio; não confirma a
  entrega na caixa do destinatário. O reenvio respeita intervalo de um minuto.
  "Aceitar convite" pede o "Nome" e a "Senha" (6 caracteres ou mais);
  o e-mail vem do convite. Depois, a pessoa confirma o e-mail pelo link que
  chega na caixa dela e clica "Já confirmei"; só então entra, com "Entrar".
  "Reenviar e-mail" manda o link de novo, e o convite continua valendo
  enquanto o e-mail não é confirmado.
- **O cliente arquivado ou "Sem portal"** (Configurações › Clientes) tem o
  portal desligado. A pessoa continua com o login, mas, ao entrar, vê só a
  tela "Portal desligado", com o nome do cliente, o e-mail dela e "Sair".
  Os pedidos, o Agent Dute e o "Solicitar OS" respondem "O portal do seu
  cliente está desligado.". O convite pendente desse cliente também não vale
  mais. O portal volta quando o cadastro volta a ter portal.
- **"Entrar"** pede o e-mail e a senha. "Esqueci minha senha" manda o e-mail
  de recuperação ao endereço digitado no campo; sem ele, a tela pede o
  e-mail.
- **Onde o portal começa:** com a armazenagem no contrato, no Início; sem ela
  e com a Operação, em Minhas OS. O cliente só com as faturas vê "Nenhum
  módulo liberado".

## O menu

| Item | O que tem | Pede no contrato |
|---|---|---|
| Agent Dute | O assistente: consulta e monta rascunhos de pedido e de envio. | Armazenagem |
| Início | Pedidos em andamento, envios a caminho, o estoque e as faturas. | Armazenagem (sem ela, sai do menu) |
| Estoque | Os itens com o saldo; o pedido nasce aqui. | Armazenagem |
| Eventos | As edições de cada evento, do planejamento ao retorno. Veja o fluxo de cada ambiente em Eventos. | Armazenagem, no modelo Uniformes |
| Envios para a Dutelog | Os avisos da mercadoria que o fornecedor entrega no armazém. | Armazenagem |
| Pedidos | Os pedidos do estoque e a entrega de cada um. | Armazenagem |
| Minhas OS | As OS da empresa, o comprovante e o "Solicitar OS". | Operação |
| Faturas | As NFs dos serviços e as faturas mensais. | Faturas (`financeiro`) |
| Documentos | O que a Dutelog publicou, as notas dos avisos e as faturas fechadas. | Armazenagem |

- **Os módulos contratados** ficam no cadastro do cliente na Dutelog
  (Configurações › Clientes): Armazenagem, Operação e Financeiro (as
  faturas). Cadastro sem o campo vale armazenagem e faturas.
- **O modelo de operação** do cadastro também tira telas: Mobiliário não tem
  Eventos; Insumos internos não tem portal, e a conta de cliente criada nele
  vê só o Início.
- **Sem a armazenagem**, o Início sai do menu e o portal começa em Minhas OS.
  O endereço de uma tela fora do contrato volta ao começo do portal.
- **No celular**, a barra de baixo leva até 4 telas (Início, Pedidos, Estoque
  e Agent Dute, quando existem) e "Mais". O sino ("Avisos"), onde a Operação
  está liberada, fica no pé do menu, ao lado da conta, e no topo do celular.

## Início

Cada seção só aparece com a tela dela no contrato.

- **"Pergunte ao Agent Dute"** abre o agente numa conversa nova com a
  pergunta. Abaixo, até 2 respostas de rotina ainda não abertas neste
  navegador ("… chegou").
- **"Pedir itens do estoque"** mostra as peças disponíveis; antes da contagem
  inicial, "Disponível depois da contagem inicial", sem ação. **"Avisar um
  envio"** abre o aviso.
- **"Pedidos em andamento"**: até 4, com a etapa; o recusado fica 7 dias, com
  o motivo. **"Envios a caminho"**: até 3, com o dia da chegada.
- **"Seu estoque"**: "Valor do estoque" (custo, base do seguro ad valorem),
  "Disponível", "Reservado em pedidos" e "Abaixo do mínimo". O disponível é só
  o que já está na prateleira: o que acabou de chegar, ou voltou de um pedido
  cancelado, entra depois que a Dutelog guarda, e só então pode ser pedido.
- **"Faturas"**: o mês anterior ("Em fechamento" até a Dutelog emitir) e a
  fatura mais recente antes dele.

## Estoque

A busca é por nome ou código. "Situação": "Todos", "Com saldo", "Abaixo do
mínimo", "Sem saldo" e "Arquivados"; "Ordenar": "Mais relevantes", "Maior
saldo", "Menor saldo" e "Nome: A-Z"; a exibição em "Cards" ou "Lista".
"Abaixo do mínimo" vale só para o item com o mínimo na ficha.

- **"Adicionar"** põe no pedido até o "Disponível para pedido"; o que já está
  no pedido conta.
- **Detalhe do produto** (a foto ou o nome, no card; o nome ou a seta, na
  lista): o painel rola, e o contador com "Adicionar ao pedido" fica sempre no
  rodapé (sem saldo, "Avisar reposição" e "Arquivar"). Mostra "Disponível para
  pedido" e "No pedido", os tamanhos da família como no card (o tamanho sem
  foto usa a foto da família) e um aviso só quando ele informa algo: em
  recebimento, sem saldo, tudo no pedido ou estoque baixo. Depois de
  "Adicionar ao pedido", o painel continua aberto e confirma ("10 peças
  adicionadas ao pedido", com "Ver pedido"), para pedir outro tamanho sem
  reabrir. Esc e o clique fora fecham. No celular, o painel sobe de baixo.
- **"Em recebimento"**: as peças que chegaram e ainda não foram guardadas na
  prateleira. Aparecem na coluna da Lista, no card ("24 em recebimento") e
  no detalhe do produto, mas não entram no pedido; passam ao disponível
  depois da guarda. O produto só com peças chegando leva o selo "Em
  recebimento".
- **"Por data de entrada"**, no detalhe do produto: quantas peças da
  prateleira entraram em cada dia ("desde 22/10/2026 · 16 peças"), da mais
  antiga para a mais nova. A Dutelog separa primeiro as mais antigas. "sem
  data" são peças de antes do primeiro registro de entrada. O "Em recebimento" não entra aqui. A data de entrada
  não é a do aviso "Itens parados", que conta os dias sem movimento do item.
- **"Seu pedido"**: "Nome do pedido (opcional)", até 120 caracteres;
  "Entregar em", obrigatório; "Para quando", de agora em diante (no passado,
  o carrinho avisa antes de enviar); "Observações". O pedido fica salvo no
  aparelho, por login ("Salvo neste aparelho"), até o envio.
- **"Enviar pedido para a Dutelog"** reserva as peças na hora. Faltando saldo,
  o servidor recusa: "Saldo insuficiente para o SKU … Disponível: …;
  solicitado: …". O pedido ganha o número da sequência do cliente (PED-0001)
  e a tela abre Pedidos. Um pedido leva até 100 itens de separação (um
  produto em duas posições são dois): acima, o carrinho avisa antes de enviar
  ("Divida em mais de um pedido"). Durante o inventário de abertura
  ("Inventário inicial em andamento"), o envio espera.
- **Montando o evento** (homologação). Na edição, “Escolher no Estoque” abre a
  faixa com o nome e o total. Use “Adicionar ao evento” ou “Alterar no evento”
  nos cartões. O filtro “No evento” mostra a seleção. No painel “Itens do evento”,
  confira “Ver os N itens” e use “Voltar ao evento”. Seu pedido avulso fica
  guardado separadamente.
- **Item sem saldo:** "Avisar reposição" manda à Dutelog a solicitação
  "Reposição: …", que não aparece em Pedidos nem em Envios. "Arquivar" (só
  sem saldo e sem reserva) leva o item a "Arquivados"; "Devolver à vitrine"
  desfaz. Se o saldo voltar, o item volta sozinho.

## Pedidos

| Etapa | O que quer dizer |
|---|---|
| Pedido feito | Enviado. No Início, "Aguardando confirmação" e, confirmado, "Confirmado pela Dutelog". |
| Em separação | O armazém separa e confere. |
| Saiu para entrega | Expedido, com a transportadora e a placa quando publicadas. |
| Entregue | Entregue; o "Comprovante de entrega" aparece quando a Dutelog publica. |

- **"Cancelar pedido"** vale enquanto a Dutelog não confirmou: pede a
  confirmação ("Cancelar PED-0001?", "Cancelar pedido" ou "Manter") e devolve
  as peças reservadas ao estoque. Confirmado, só falando com a Dutelog.
- **"Recusado"**: as peças voltam, e o motivo aparece quando a Dutelog informa.
- **"Cancelado"** pela Dutelog: o pedido aprovado que a Dutelog cancelou mostra
  "cancelado pela Dutelog" e a data, e "Cancelado pela Dutelog" nas
  atualizações, sem o motivo.
- **"Ver itens"** abre o pedido: "Itens" ("Código", "Produto", "Peças"; sem
  código, "código a definir") e "Atualizações da Dutelog", a mais recente antes.

## Eventos

Eventos atende clientes com Armazenagem e modelo Uniformes. Na homologação,
cada evento guarda a história das suas edições. Na produção, o portal ainda
usa os modelos salvos pelo carrinho do Estoque. Quem está em produção pode
editar um modelo e preparar um pedido com ele. A publicação das edições em
produção está pendente. [Instruções para os modelos da produção](https://github.com/Leow4u/Dute/blob/9e1b4cae3e70c302af88ae04061c149909648c6d/docs/manual-portal.md#eventos)

**Na homologação**, abra Eventos. Cada cartão mostra a edição mais recente e
as anteriores. Busque pelo nome ou local e filtre por “Próximos”, “Em
andamento”, “Fechados” ou “Todos”.

1. Escolha **Novo evento** e informe o nome. O rascunho começa a ser salvo
   no servidor. Confira a indicação “Salvo” ou use “Salvar rascunho”. Se outra
   aba alterou a edição, recarregue antes de continuar. “Excluir rascunho”
   retira a edição enquanto ela ainda é rascunho.
2. Em **Onde**, preencha local, endereço e contato, e anexe o layout se houver.
   O **Cronograma** reúne coleta no cliente, entrega no local, montagem, evento,
   desmontagem, retorno ao estoque e entrega de volta. “Outro momento” acrescenta
   uma etapa. Para enviar, informe a data do evento. Com itens do estoque, a
   entrega no local precisa de data e hora e o retorno ao estoque, de data.
   Com coleta no cliente, informe a data da coleta. Se incluir uma entrega
   no local numa edição só de coleta, ela também precisa da hora. Nos outros
   momentos a hora é opcional. O rascunho guarda o plano incompleto.
3. Em **O que vai · do estoque Dutelog**, use “Escolher no Estoque” e volte ao
   resumo. “Ver os N itens” abre a lista completa. Em **O que vai · coleta no
   cliente**, informe quantidade, local e valor declarado, se houver, e anexe
   a planilha. Acrescente as observações da edição.
4. Use **Enviar para a Dutelog**. Com itens do estoque, o envio confere o saldo,
   reserva as peças e gera o pedido vinculado. Se faltar saldo, ajuste os itens
   indicados. Uma edição só de coleta segue para confirmação sem pedido. Para
   desistir enquanto estiver enviada, abra a ficha, escolha “Cancelar” e confirme
   “Cancelar edição”. A reserva do pedido, quando houver, é liberada.

A partir de **Enviado**, a ficha mostra o status e o pedido vinculado. A
coordenação confirma, o fim da separação marca “Separado” e a entrega marca
“No evento”. Na edição só de coleta, registrar a entrega no local ou o momento do
evento marca “No evento”. A equipe registra o retorno e a coordenação fecha a edição.
Em “O que aconteceu”, confira o previsto e o feito. “Pedido adotado” indica
quando a Dutelog vinculou um pedido que já existia. Em “O que foi e o que
voltou”, consulte as quantidades e o filtro “Com diferença”. Abra as fotos de
cada momento, os documentos, a proposta e o preço fechado quando disponíveis.
“PDF da edição” imprime a ficha. “Romaneio” abre a folha imprimível com o
conteúdo dos volumes quando o pedido tem volumes registrados na separação.

**Nova edição a partir desta** cria um rascunho do mesmo evento e guarda a
referência à edição de origem. Aproveita local e contato, itens, coleta, valor
declarado e observações. Os momentos aparecem com as datas em branco para
preencher. Pedido, execução, retorno, fotos, documentos e preço fechado
pertencem à edição anterior.

**Limites do formulário.** O nome tem até 120 caracteres, a descrição 300,
o local 160, o endereço 300, o nome do contato 120 e o telefone 40. A
observação de cada momento admite 300 caracteres e as observações da edição,
2.000. São até 100 itens, com quantidade inteira de 1 a 1.000.000 por item,
12 momentos (até cinco “Outro momento”), 200 fotos e 20 documentos por
edição. A legenda da foto tem até 60 caracteres. O aviso indica qual campo
corrigir.

## Envios para a Dutelog

O aviso não mexe no estoque: o saldo entra só com a conferência na chegada.

- **"Avisar um envio"** começa pela nota: "Anexar nota" (PDF ou imagem, até
  15 MB cada, até 8; o scan grande é reduzido no navegador). A primeira nota
  vai ao Agent Dute ("Ler nota"), que preenche "Fornecedor", "NF ou pedido
  (opcional)" e "Observações (opcional)" onde estão vazios e sugere os itens;
  a pessoa confere e escolhe. "Colar itens da planilha" aceita código e
  quantidade por linha.
- **Pede** o "Fornecedor" e ao menos um item; "Chega em" é opcional. O código
  fora do estoque é produto novo e pede o nome; sem código, o item vira
  "código a definir". Código repetido não vale: "Junte as quantidades numa
  linha só." "Enviar aviso" dá o número da sequência do cliente (ENV-0001).
- **As etapas** são "Avisado", "Confirmado pela Dutelog" e "Chegou no
  armazém". "Cancelar aviso" só vale em "Avisado".
- **O que chegou** mostra o recebido contra o avisado ("118 de 120 peças") e
  as linhas diferentes.

## Minhas OS

As OS da empresa, ao vivo: as da demanda do Comercial, as da solicitação do
portal e as da entrega do WMS. Os números: "Em execução", "Agendadas" (com as
para agendar), "Concluídas" e, com as faturas no contrato, "A pagar" (o saldo
das NFs abertas).

| Situação | O que quer dizer |
|---|---|
| Para agendar | A OS existe e ainda não tem data. |
| Agendada | Tem a data ("hoje" ou o dia) e a janela. |
| Em execução | A equipe registrou a primeira etapa. |
| Concluída | Concluída no local; a revisão da Dutelog é interna. A OS reaberta pela Dutelog volta a "Em execução" e perde o comprovante até concluir de novo. |
| Cancelada | Cancelada antes de começar; sem andamento. |

- **A ordem:** em execução, agendadas pela data e para agendar; depois as
  concluídas e as canceladas, a mais recente primeiro. A busca acha número,
  serviço ou endereço. A vistoria aparece como "Vistoria" e não tem
  comprovante.
- **A NF da demanda** vem em cada OS: "NF 1234 · Vence em 7 dias".
- **O painel da OS** mostra o andamento ("Pedido recebido", "Agendada", "Em
  execução" com a última etapa e a hora, "Concluída"), "Data", "Origem",
  "Destino", "Motorista" (nome e placa), "Recebimento" (quem assinou e
  quando), "Faturamento" e, na concluída, "Comprovante".
- **Fica de fora** o que é interno: a revisão, as ocorrências, as presenças, a
  equipe além do motorista, os itens previstos e as fotos fora as do final.

## O comprovante

Abre pelo "Comprovante" da OS concluída ou pelo aviso "OS … concluída". É o
papel A4 "Comprovante de execução", sem valor: o número, o serviço e
"Concluída em"; "Cliente" e "Demanda"; "Data e janela" e "Motorista e
veículo"; "Origem" e "Destino"; os "Itens" com o "Feito"; o "Recebimento",
com a assinatura, o nome e o cargo, ou "Sem aceite no local"; as
"Fotos do final". "Baixar PDF" usa a impressão do navegador e leva só o
papel. A OS concluída antes de a conclusão listar as fotos do final sai sem
elas; a não concluída diz "A OS … ainda não tem comprovante."

## Solicitar OS

"Solicitar OS" fica em Minhas OS, com a Operação no contrato e liberada no
ambiente. O formulário começa em "Transporte / frete", amanhã às 08:00.

| Campo | Regra |
|---|---|
| "Tipo de serviço" | "Transporte / frete", "Armazenagem / movimentação", "Serviço em campo" ou "Mudança / transporte dedicado". |
| "Data" e "Horário" | De São Paulo; depois de agora e até 365 dias à frente. |
| "Origem" | De 3 a 160 caracteres. |
| "Destino" | Opcional, até 160 caracteres. |
| "O que será feito" | De 3 a 1000 caracteres. |
| "Anexar nota fiscal ou documento" | Até 3 arquivos, PDF, JPG, PNG ou WEBP, até 10 MB cada. |

- **"Enviar solicitação"** sobe os anexos e grava a solicitação; repetir uma
  tentativa que falhou não cria outra. Saiu: "Solicitação enviada".
- **Na Dutelog**, a solicitação cai em Para planejar da Operação e no Início
  dela, e nunca vira demanda nem OS sozinha. Quem coordena usa "Atender", que
  abre a demanda direta com o cliente, o canal Portal, quando chegou e o nome
  do login que pediu, ou "Recusar", com o motivo (5 a 300 caracteres) que o
  cliente lê.

| Em "Solicitações" | O que quer dizer |
|---|---|
| "Aguardando a Dutelog" | Recebida, sem decisão. |
| "Em planejamento" | Virou a demanda ("Demanda 10050"); sai da lista quando a primeira OS dela aparece em Minhas OS. |
| "Não atendida" | Recusada; o motivo fica 30 dias na lista. |

## Faturas

- **"NFs dos serviços"** (com as faturas no contrato, quando há), com o "A
  pagar" no topo: as que esperam pagamento primeiro, pelo vencimento; depois
  as pagas, a mais recente primeiro. Cada NF traz "Emitida … · vence …", cada
  demanda com o título e o valor, a armazenagem do mês que entrou nela
  ("Armazenagem 09/2026 · R$ …"), o saldo (com pagamento parcial, "de R$ …"
  ao lado) e a situação: "Vence hoje", "Vence amanhã", "Vence em N dias",
  "Vencida há N dias" ou "Paga em …". Vencida é a NF com saldo e vencimento
  antes de hoje. A NF cancelada sai do portal.
- **A fatura mensal** (só a emitida ou paga): o mês com a variação "vs mês
  anterior", "Média mensal", "Acumulado" do ano, "Pedidos entregues", "Gasto
  por mês" ("6 meses" ou "12 meses") e "Para onde vai o dinheiro", por
  serviço. A tabela "Faturas" diz "Paga em …" ou "A pagar"; "Ver fatura" abre
  o documento, com "Imprimir / Salvar PDF".
- **"Gerar relatório"** abre o extrato das faturas mensais, dos últimos 3
  meses até a fatura mais recente ("De" e "até" mudam o período): "Baixar
  planilha" (XLSX) e "Salvar PDF". As NFs dos serviços não entram nele.

## Documentos

"Publicados pela Dutelog" (contratos e comprovantes que ela libera para a
conta), "Suas notas fiscais (anexadas nos avisos de envio)" e "Faturas" (as
fechadas). A busca acha nome, PED-, ENV- ou o número da NF, e o "Tipo de
documento" filtra quando há mais de um.

## Avisos: o sino e o e-mail

| Aviso | Quando | Abre | Pede no contrato |
|---|---|---|---|
| "OS 10045-01 agendada" | A OS ganha a data; o texto traz os serviços e a janela. | Minhas OS | Operação |
| "OS 10045-01 em execução" | A primeira etapa ("desde 09:35"). | Minhas OS | Operação |
| "OS 10045-01 concluída" | A conclusão no local. | O comprovante | Operação |
| "NF 1234 emitida" | O Financeiro registra a NF; o valor e o vencimento. | Faturas | Faturas |
| "Solicitação recebida" | A solicitação enviada pelo portal; o tipo e o dia. | Minhas OS | Operação |
| "2 itens parados no estoque" | A coordenação aprovou o alerta: "Sem movimento há 90 dias ou mais" e até três códigos. | Estoque | Armazenagem |
| "Produtos disponíveis em estoque" | O recebimento foi inteiramente guardado nas prateleiras; inclui a quantidade recebida e códigos dos produtos. Também vale para reposição. | Estoque | Armazenagem |

- **O sino** traz os 20 avisos mais novos da empresa, ao vivo. Novo é o que
  chegou depois da última vez que o login abriu o sino ("Avisos: 2 novos");
  abrir marca tudo como visto, só para aquele login.
- **O prazo:** a rotina roda a cada 5 minutos e pega o evento com mais de 1
  minuto: normalmente o aviso chega em até 6 minutos, sujeito à fila e a
  retentativas. A vistoria, a OS cancelada e os pedidos do armazém não dão aviso.
  No recebimento, cadastrar ou conferir os produtos ainda não dispara o aviso:
  ele espera a última guarda. O texto registra o que foi recebido e guardado;
  o saldo atual para pedido deve ser consultado no Estoque.
- **O e-mail** vai aos contatos ativos do cliente, com e-mail e com o modelo
  marcado. Para avisos de estoque, owner e admin configuram em **Configurações ›
  Clientes › Avisos por e-mail**, mesmo com o Comercial desligado. O cadastro
  compartilhado também fica no Comercial quando esse módulo está disponível.
  A "NF emitida", que leva valor, vai só ao "Gestor do cliente" e ao
  "Financeiro", nunca à "Gerenciadora". Sai de "Dutelog
  <avisos@dutelog.com.br>", com o assunto "… · Dutelog" e o link da tela.
- **Produtos disponíveis em estoque:** pode ser marcado para qualquer papel
  de contato. Começa desmarcado; habilitar depois não reenvia recebimentos
  anteriores. Não há aviso por caixa intermediária, inventário de abertura
  ou entrada manual. Por linha, uma guarda parcial seguida de guarda avulsa
  sem vínculo com o recebimento não gera o aviso de conclusão: é preciso
  comprovar a guarda de toda a quantidade daquele recebimento.
- **No modo somente Armazenagem**, o sino continua disponível e mostra os avisos
  de estoque e de faturas entre os 20 mais recentes. Avisos de OS e solicitações
  de serviço ficam ocultos enquanto essas telas estão desligadas. Cadastrar um
  destinatário de e-mail não cria acesso ao portal; isso continua em Pessoas e acessos.
- **Com o portal desligado** (o cliente arquivado ou "Sem portal"), não sai
  aviso, nem no sino nem por e-mail. O que aconteceu nesse tempo não vira
  aviso quando o portal volta.
- **Sem a chave de envio (`RESEND_API_KEY`) no ambiente**, o e-mail fica só
  registrado na fila e não sai; só o sino recebe.

## Agent Dute

- **Onde:** no menu do cliente com a armazenagem no contrato, na barra do
  Início e pela tecla "/".
- **O que faz:** consulta e responde sobre o estoque, os pedidos, as entregas
  e, com as faturas no contrato, as faturas da empresa. Monta o rascunho do pedido e do aviso de envio, que
  a pessoa confere e manda ("Enviar pedido", "Enviar aviso"), ou abre no
  Estoque e em Envios. Aceita até 3 notas anexadas na conversa.
- **O que não faz:** não envia, não cancela e não muda nada sozinho: "O Agent
  Dute monta pedidos para você conferir; quem envia é você."
- **"Rotinas":** perguntas que o agente responde sozinho no horário marcado
  ("Todo dia", "Dias úteis", "Semanal" ou "Mensal"), até 5. As respostas ficam
  em "Histórico das rotinas" e avisam no Início.

## Minha conta

Em Configuração: "Minha conta" mostra "Nome", "E-mail" e "Perfil" (para mudar,
fale com a administração), a "Aparência" do aparelho (claro, escuro ou
sistema) e "Sair". "Aplicativo no celular" instala o portal como aplicativo.

## Homologação e produção

| Recurso | `dute-homolog` | `dute-prod` |
|---|---|---|
| O menu por módulo contratado, Minhas OS, o comprovante, "Solicitar OS" e o sino | Sim | Sim |
| NFs dos serviços e o aviso "NF emitida" | Sim | Sim |
| Aviso "Itens parados" | Sim | Sim |
| Agent Dute | O do núcleo: lê a Armazenagem, a Operação (sem valor) e as faturas do contrato. | O mesmo |
| E-mail dos avisos | Só registrado | Só registrado |

A produção recebeu os quatro primeiros em 25/10/2026
(`docs/plataforma/lancamento-producao.md`, seção 1). O `dute-btg`, parado
desde o corte da Fase 1, fica de fora de todas as listas.
