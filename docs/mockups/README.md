# Mockups v3 da plataforma Dute

Identidade visual do app único, aprovada pelo Leonardo em 19/10/2026. O canvas
com as 14 telas fica em https://claude.ai/artifact/KzkB7KUsJFB1fKAVsMPWse
(privado); os arquivos `*.dc.html` desta pasta são as fontes de cada tela.

| Tela | Arquivo |
|---|---|
| Login | `Main.dc.html` |
| Início | `Inicio.dc.html` |
| TV da sala de operações (`/tv`) | `TVSala.dc.html` |
| Operação (kanban do dia) | `Operacao.dc.html` |
| Nova OS | `OSNova.dc.html` |
| Detalhe da OS | `OSDetalheV2.dc.html` |
| Impressão da OS (A4, via operacional) | `OSImpressao.dc.html` |
| Financeiro | `Financeiro.dc.html` |
| Relatórios | `Relatorios.dc.html` |
| Clientes | `Cadastros.dc.html` |
| Portal do cliente | `Portal.dc.html` |
| Campo: OS do dia | `CampoV2.dc.html` |
| Campo: detalhe da OS | `CampoDetalhe.dc.html` |
| Campo: concluir | `CampoConcluir.dc.html` |

As telas do Comercial, aprovadas em 20/10/2026, ficam na página "Comercial ·
orçamentos e contratos" do mesmo canvas. O desenho está em
`docs/plataforma/fase-6-comercial.md`.

| Tela | Arquivo |
|---|---|
| Comercial · orçamentos | `ComFila.dc.html` |
| Montar orçamento | `ComOrcamento.dc.html` |
| Aprovar no celular | `ComAprovarCelular.dc.html` |
| PDF do orçamento (A4) | `ComDocumento.dc.html` |
| Clientes e prospects | `ComClientes.dc.html` |
| Contrato | `ComContrato.dc.html` |
| Autorizações de faturamento | `ComAutorizacoes.dc.html` |
| Medição mensal | `ComMedicaoMensal.dc.html` |

A página "Operação · demandas e OS" do canvas traz a proposta "Demanda: do
pedido ao faturamento", feita entre 17 e 19/10/2026 e recuperada para o
repositório em 23/10/2026 (até então só existia no canvas). As premissas e as
nove perguntas "para validar com a operação" estão nas notas da página e em
`docs/plataforma/alinhamento-comercial-operacao.md`, seção 2.5.

| Tela | Arquivo |
|---|---|
| Fluxo da demanda | `OpFluxo.dc.html` |
| Nova demanda direta (paraquedas) | `OpDemandaNova.dc.html` |
| Comercial · fila (versão da proposta) | `ComOrcamentos.dc.html` |
| Armazenagem · pedido de saída com entrega Dutelog | `WmsExpedicao.dc.html` |
| Operação · hoje (kanban) | `OpHoje.dc.html` |
| Operação · agenda da semana | `OpAgenda.dc.html` |
| Operação · demandas | `OpDemandas.dc.html` |
| Demanda planejada (várias OS) | `OpDemanda.dc.html` |
| Planejar OS a partir do saldo | `OpOSPlanejar.dc.html` |
| OS em execução (escritório) | `OpOS.dc.html` |
| Campo · minhas OS (líder) | `Campo2Hoje.dc.html` |
| Campo · OS em execução | `Campo2Execucao.dc.html` |
| Campo · incluir item executado | `Campo2IncluirItem.dc.html` |
| Campo · concluir com assinatura | `Campo2Concluir.dc.html` |
| Campo · OS de vistoria | `Campo2Vistoria.dc.html` |
| Revisão interna da OS | `OpRevisao.dc.html` |
| Comercial · aditivo de orçamento | `ComAditivo.dc.html` |
| Comercial · orçamento da execução (paraquedas) | `ComMedicao.dc.html` |

A página "Shell por módulo · 23/10" registra as decisões de UX e UI de
23/10/2026 (um shell por módulo na v3, seletor de módulo no topo da barra,
Início por módulo, cards da entrada com contadores, Clientes por módulo, fila
do dia com "Para planejar", celular por módulo). As telas são interativas: o
seletor abre no clique.

| Tela | Arquivo |
|---|---|
| Entrada · cards com contadores | `ModEntrada.dc.html` |
| Comercial · Início (shell v3, seletor no topo) | `ModComInicio.dc.html` |
| Operação · Início (shell v3, seletor no topo) | `ModOpInicio.dc.html` |
| Operação · Hoje (Para planejar, agendar, agendadas, execução, revisão) | `ModOpHoje.dc.html` |
| Operação · Clientes (locais, só leitura) | `ModOpClientes.dc.html` |
| Armazenagem · barra de hoje, só ganha o seletor | `ModWms.dc.html` |
| Celular · Comercial (Guilherme, um módulo) | `ModCelularCom.dc.html` |
| Celular · Operação (seletor no cabeçalho) | `ModCelularOp.dc.html` |

A página "Portal · gênero no cartão do estoque" tem canvas próprio (privado,
https://claude.ai/artifact/2NH76ezJdQkmF6ZvDrCBtZ): a proposta de 23/10/2026
para o Estoque do portal mostrar o que é feminino e o que é masculino sem
depender de ler o nome. As telas seguem o visual do WMS
(`docs/sistema-visual.md`), não a v3, porque o Estoque do portal ainda é tela
do WMS.

O Leonardo aprovou a opção A em 23/10/2026, e ela está no app: chip com
símbolo e cor no canto direito da foto (FEM rosa, MASC azul-petróleo), na linha
do tipo quando o cartão não tem foto, ao lado do nome na lista e junto do tipo
no detalhe. Sem gênero, sem chip. O gênero sai do nome que o cartão mostra
(`productGender` em `artifacts/app/src/lib/portal-stock.ts`), não do campo
Gênero do cadastro: a Contagem pré-preenche esse campo pelo prefixo do código
(A.01 vira Masculino), e a polo feminina A.01.0805.002 tem esse prefixo. O
filtro por gênero da prancha principal ficou fora; entra se o Leonardo pedir.

| Tela | Arquivo |
|---|---|
| Estoque · cartões com o chip de gênero (A, aprovada) | `PortalEstoqueGenero.dc.html` |
| Alternativas: A suave, B sólido, C só na linha de apoio | `PortalEstoqueGeneroAlternativas.dc.html` |
| Estoque · lista | `PortalEstoqueGeneroLista.dc.html` |

A página "Portal · Estoque no celular" tem canvas próprio (privado,
https://claude.ai/artifact/6A71eDbVNzN48CyVQiEJda), aprovado pelo Leonardo em
23/10/2026. No celular, a barra de busca e filtros ocupava quatro linhas presas
no topo, e com o título também preso sobrava um terço da tela para os
produtos. Na proposta, só a busca e o botão de filtros (com a contagem do que
está ativo) ficam presos; situação, tipo, ordem, cards ou lista e agrupar
tamanhos vão para o painel "Filtros", e o que está ativo aparece em etiquetas
acima da lista. O título rola junto com a lista em todas as telas do cliente
no celular. As telas seguem o visual do WMS e medem 390 × 710, a área útil do
Safari no print que motivou a mudança. No app, os botões de situação e ordem
usam o `Chip` do sistema (selecionado em tinta), não o azul do mockup.

| Tela | Arquivo |
|---|---|
| Hoje (igual ao print) | `PortalEstoqueCelularHoje.dc.html` |
| Proposta, interativa (busca, filtros, cards ou lista) | `PortalEstoqueCelular.dc.html` |
| Proposta rolando a lista | `PortalEstoqueCelularRolando.dc.html` |
| Proposta com o painel Filtros aberto | `PortalEstoqueCelularFiltros.dc.html` |

A parte 8.4 do RH (as datas de admissão e de desligamento) tem canvas próprio
(privado, https://claude.ai/artifact/P3dXT4G48unzy3tCK3whM1), aprovado pelo
Leonardo em 26/10/2026 com as quatro recomendações: as datas no banco
`dute-rh`, gravadas só pelo `rh`; o desligamento independente do cadastro da
Operação; o próprio sem admissão na planilha se está ativo; "Sem admissão" em
Pessoas e na Exportação, fora do "Precisa de você"
(`docs/plataforma/fase-8-rh.md`, "Alinhamento da parte 8.4"). No app, os links
da lista "Sem data de admissão" seguem os das outras telas v3 (sublinhados, na
cor do texto), não o azul do mockup.

| Tela | Arquivo |
|---|---|
| RH · ficha com as datas do vínculo (interativa: o formulário abre e fecha) | `RhFichaVinculo.dc.html` |
| RH · Pessoas com as datas e o "Sem admissão" | `RhPessoasVinculo.dc.html` |
| RH · Exportação com quem está sem admissão | `RhExportacaoVinculo.dc.html` |
| RH · planilha de colaboradores de setembro de 2026 | `RhPlanilhaVinculo.dc.html` |

A página "Recebimento com caixas" não tem canvas: as onze telas foram
enviadas na conversa em duas versões, e a versão 2 foi aprovada pelo Leonardo
em 01/11/2026, junto com as treze decisões de
`docs/plataforma/recebimento-com-caixas.md` (seção 6). As telas da Armazenagem
seguem o shell v3 (menu da Armazenagem, cliente ativo BTG, Guilherme, Operação
WMS); a do portal segue a identidade do portal; o e-mail segue o molde dos
e-mails de convite e de confirmação (`convite-email-template.ts`). As fontes
são estáticas (sem interação). O que cada tela muda em relação ao app de hoje,
pelas decisões:

| Tela | Arquivo | O que muda |
|---|---|---|
| Armazenagem · Registrar chegada avulsa | `WmsChegadaAvulsa.dc.html` | Volumes na NF e volumes recebidos; "Ler itens da nota" pré-preenche as linhas, com revisão (decisão 4); custo unitário da NF por linha, informado pela operação (decisão 12); o selo "Conferência por caixa" para o cliente cujo modelo pede caixa (decisão 1). |
| Armazenagem · Ficha da chegada por caixa | `WmsRecebimentoCaixa.dc.html` | Conferência por caixa no computador da bancada (decisão 11): "Iniciar caixa", as linhas da NF dentro da caixa, vários tamanhos na mesma caixa (decisão 3), a coluna "Custo NF", "Marcar falta" e "Concluir entrada" só com toda linha tratada e toda caixa fechada. Atualizada para a parte 5 em 03/11/2026: a caixa sem prateleira não trava mais a entrada (decisão 14), e "Concluir entrada" desligado diz o que falta, na frase do servidor (a caixa em conferência, a linha sem falta marcada). |
| Armazenagem · Fechar caixa e onde guardar | `WmsRecebimentoFecharCaixa.dc.html` | Medidas e peso da caixa do fornecedor, como chegou (decisão 2); "pode virar de lado" e "pode empilhar"; a prateleira sugerida pelo motor, com as alternativas; "Confirmar destino", "Não cabe aqui" e "Imprimir etiqueta" antes de levar a caixa (decisão 6). |
| Armazenagem · Receber, a fila | `WmsReceberFila.dc.html` | A chegada fica em "Recebidas, por guardar" até a última guarda ("0 de 2 caixas guardadas", decisão 5); "Para guardar" lista uma guarda por caixa, com o destino. Atualizada para a parte 5 em 03/11/2026: a caixa sem prateleira entra com o selo "sem prateleira" (decisão 14), e a guarda por linha aberta no Estoque (parte 7e) aparece na mesma lista. |
| Armazenagem · Guarda da caixa | `WmsGuardaCaixa.dc.html` | A guarda é da caixa inteira: destino, conteúdo, "Concluir guarda em B-02", "Não cabe aqui" e a timeline (caixa fechada, destino confirmado, etiqueta impressa). |
| Armazenagem · Guarda da caixa no celular | `WmsGuardaCaixaCelular.dc.html` | A mesma guarda no celular, que é onde a equipe guarda (decisão 11). |
| Etiqueta da caixa do recebimento | `WmsEtiquetaCaixaRecebimento.dc.html` | A etiqueta de caixa de hoje com a origem "Recebimento · NF 48.230" e o conteúdo da caixa. |
| Armazenagem · Mapa | `WmsMapaRecebimento.dc.html` | A prateleira mostra a caixa do recebimento guardada e a reservada (destino confirmado, por guardar), com a origem e o conteúdo. |
| Portal · Estoque | `PortalEstoqueRecebimento.dc.html` | "Disponível para pedido" só do que está na prateleira e "Em recebimento" separado, sem pedido (decisão 10); o sino com "Chegou produto novo", itens e quantidades, sem caixa nem posição (decisão 7). |
| E-mail ao cliente · Chegou produto novo | `EmailProdutoNovo.dc.html` | HTML na identidade da Dutelog (decisão 13), enviado quando a última caixa da chegada é guardada; itens, quantidades e total, sem valor; botão "Ver estoque no portal". |
| Armazenagem · Estoque, guardar o saldo parado numa área (decisão 16, parte 7e, aprovado em 02/11/2026) | `WmsEstoqueGuardar.dc.html` | Na ficha do item, o saldo numa área de passagem (em âmbar) ganha "Guardar", só para a coordenação; o diálogo mostra o livre na área, o que está em guardas abertas e o que está sem guarda, pede a quantidade e o motivo, e "Abrir a guarda" cria a guarda em Receber › Para guardar. |
| Armazenagem · Posições, encaixotar o saldo sem caixa | `WmsEncaixotarSaldo.dc.html` | Correção pontual (decisão 9), para owner, admin e coordenação: pelo painel da prateleira com saldo sem caixa, "Registrar caixa com o saldo" com medidas, motivo e etiqueta; a ação some quando esse saldo acaba. |

A parte 5 (a ficha da chegada por caixa, a fila do Receber e a guarda da
caixa no computador e no celular) ganhou em 03/11/2026 a atualização das duas
telas acima e as seis telas abaixo, com as decisões 14, 15, 17, 21 e 24 e o
que a parte 4 grava, aprovadas pelo Leonardo no mesmo dia, com a guarda da
caixa dentro da parte 5. As recusas usam as frases do servidor; a da guarda com o `RECEBIMENTO` curto
(decisão 24) sai como aviso na própria guarda, sem tela própria. As telas de
01/11 que não mudaram (fechar a caixa, a guarda com destino no computador e
no celular) valem como estão.

| Tela | Arquivo | O que mostra |
|---|---|---|
| Armazenagem · Marcar falta na linha da NF | `WmsRecebimentoFalta.dc.html` | O diálogo do "Marcar falta" (decisão 17, parte 4c): o que a NF pede, o que está nas caixas e a falta da linha; o motivo (falta ou avaria) e o detalhe. A marca vale para o que estava nas caixas. |
| Armazenagem · Caixa fechada sem prateleira livre | `WmsRecebimentoSemPrateleira.dc.html` | A zona sem prateleira livre que caiba a caixa: ela fica fechada e sem prateleira, e a entrada se conclui assim mesmo (decisão 14). |
| Armazenagem · Ficha pronta para concluir | `WmsRecebimentoConcluir.dc.html` | "Concluir entrada" ligado com uma caixa sem prateleira e a falta marcada na linha; a divergência pede a justificativa, como na entrada por linha. |
| Armazenagem · Guarda da caixa sem prateleira | `WmsGuardaCaixaSemPrateleira.dc.html` | A caixa sem prateleira ganha o destino na guarda (parte 4g): a sugestão, "Confirmar destino", "Não cabe aqui" e "Concluir guarda" desligado até o destino. |
| Armazenagem · Não cabe aqui na guarda | `WmsGuardaNaoCabe.dc.html` | O único jeito de trocar o destino confirmado (decisão 15, parte 4h): o motivo e "Liberar B-02". A reserva sai, a coordenação é avisada (decisão 21) e a caixa volta à guarda sem prateleira. |
| Armazenagem · Guarda da caixa sem prateleira no celular | `WmsGuardaCaixaCelularSemPrateleira.dc.html` | A mesma escolha do destino no celular, onde a equipe guarda (decisão 11); confirmado o destino, a tela é a `WmsGuardaCaixaCelular`. |

A aba Recebidos do Receber ganhou em 06/11/2026 dois grupos, "Chegadas" e
"Guardas", no lugar da lista única: a chegada de uma caixa e a guarda dela
encerram juntas, com a mesma quantidade, e lado a lado pareciam o mesmo
registro repetido. A fonte é estática e segue o shell v3 da Armazenagem, com
os dados da tela de 05/11/2026 que motivou a mudança.

| Tela | Arquivo | O que muda |
|---|---|---|
| Armazenagem · Receber, a aba Recebidos | `WmsReceberRecebidos.dc.html` | "Chegadas" lista a chegada com a entrada concluída e todas as caixas guardadas; "Guardas" lista a guarda concluída, de caixa ou de linha, com onde ficou. Cada grupo do mais recente ao mais antigo, até 12 por fila. |

A página "FIFO por data" não tem canvas: as duas telas das partes 5 e 6 de
`docs/plataforma/fifo-por-data.md` foram enviadas na conversa e aprovadas
pelo Leonardo em 03/11/2026, com a prateleira de data mais antiga primeiro na
ficha interna. A do portal segue a
identidade do portal; a da Armazenagem, o shell v3 (Estoque › Itens, cliente
ativo BTG, Guilherme, Operação WMS). As fontes são estáticas e os números
fecham entre as duas: 16 peças de 22/10/2026 em B-05, 30 de 30/10/2026 e 60 de
03/11/2026 em B-02, 10 reservadas.

| Tela | Arquivo | O que muda |
|---|---|---|
| Portal · Estoque, detalhe do produto | `PortalEstoqueDatas.dc.html` | A seção "Por data de entrada": uma linha por data, "desde DD/MM/AAAA" e as peças, da mais antiga para a mais nova (seção 3.3). Só o que está nas prateleiras, sem prateleira nem caixa; o "Em recebimento" segue sem data. "desde" é a data de entrada e não se confunde com o "sem movimento há N dias" do aviso "Itens parados". |
| Armazenagem · Estoque › Itens, ficha do item | `WmsItemDatas.dc.html` | "Onde está" ganha a data: uma linha por prateleira e data, com a quantidade, e a prateleira de data mais antiga primeiro (seção 3.4). A linha mais antiga de cada prateleira é a sobra da caixa aberta. `RECEBIMENTO` e `EXPEDICAO` seguem sem data, e o que as entradas não cobrem aparece como "sem data". A lista não muda. |

A página "Agent Dute · Painel" tem canvas próprio (privado,
https://claude.ai/artifact/P5Jyf1DNAp9FnLxCjpTMZK), aprovado pelo Leonardo em
04/11/2026 com as cinco respostas registradas em
`docs/plataforma/fase-5-memoria.md` ("O painel do Agent Dute na v3"). O
painel antigo tinha doze blocos, quase todos sem ação, e o aviso da caixa
antiga não fechava. Na proposta, o painel fica só com o que o agente propõe e
uma pessoa decide: as linhas do agente no "Precisa de você" da Armazenagem (o
alerta de itens parados e as anotações e os playbooks para aprovar), a
anotação decidida ali mesmo e, ao lado, o que vale no agente. A alternativa
com o rascunho de aviso ao cliente ficou de fora (pergunta 2). As telas
seguem o shell v3 da Armazenagem (cliente ativo BTG, Leonardo). No app, a
origem da anotação segue o texto do Conhecimento ("Na conversa da equipe com
Guilherme · 03/11").

| Tela | Arquivo |
|---|---|
| Agent Dute · Painel (interativo: "Aprovar" e "Recusar" tiram a anotação e baixam os contadores) | `AgentePainel.dc.html` |
| Agent Dute · Painel sem nada para decidir | `AgentePainelVazio.dc.html` |
| Armazenagem · Início com as decisões do agente | `AgenteInicioArmazenagem.dc.html` |

A página "Portal · detalhe do produto" tem canvas próprio (privado,
https://claude.ai/artifact/Ny4uPp8m8nwQLxRJXV5utA), aprovado pelo Leonardo em
04/11/2026: as correções 1 a 10 do diagnóstico do painel "Detalhe do produto"
do Estoque do portal, que não rolava e deixava o "Adicionar ao pedido" fora da
tela nos notebooks e no celular. As telas seguem o visual do WMS
(`docs/sistema-visual.md`), como o resto do Estoque do portal. Nenhuma regra de
negócio muda: os números, as frases dos avisos e o que pode ser pedido são os
de antes. `PortalDetalheFundoDesktop` e `PortalDetalheFundoCelular` são a
vitrine atrás do painel, importada pelas outras telas. O que não aparece na
tela (o `@container` no rodapé, a descrição que nunca aparecia e os testes)
está nas notas do canvas e em `estoque.test.tsx` e `estoque-gaveta.test.tsx`.

| Tela | Arquivo | O que muda |
|---|---|---|
| Hoje | `PortalDetalheHoje.dc.html` | O painel como estava: sem rolagem, o botão fora da tela. |
| Com saldo (1 a 4) | `PortalDetalhe.dc.html` | Cabeçalho numa linha (título e fechar, sem o olho), corpo que rola e rodapé fixo com o contador e "Adicionar ao pedido"; a foto inteira num quadro de 200 px; "Disponível para pedido" e "No pedido", sem "Sobra após este pedido" nem "Quantidade selecionada"; com saldo, sem aviso. |
| Tamanhos no detalhe (6) | `PortalDetalheTamanhos.dc.html` | Os botões de tamanho do card, com o disponível de cada um; no tamanho sem foto, a foto da família. |
| Depois de adicionar (9) | `PortalDetalheAdicionado.dc.html` | O painel fica aberto: "10 peças adicionadas ao pedido" e "Ver pedido" no rodapé, e o contador volta a 1. |
| Notebook, rolando (1) | `PortalDetalheNotebook.dc.html` | Em 1366 × 680, o corpo rola e o rodapé com a ação fica à vista. |
| Sem saldo (5) | `PortalDetalheSemSaldo.dc.html` | "Avisar reposição" e "Arquivar" no rodapé; o aviso de sem saldo no tom dele; sem foto, o quadro de 132 px com a sigla e o tipo. |
| Pelo teclado (7) | `PortalDetalheTeclado.dc.html` | O painel é um diálogo com o nome do produto: ao abrir, o foco vai para "Fechar detalhe"; o Tab fica dentro; Esc fecha; ao fechar, o foco volta ao card. |
| Avisos e selo (5 e 9) | `PortalDetalheEstados.dc.html` | O aviso só onde informa (em recebimento, sem saldo, tudo no pedido, estoque baixo), cada um no seu tom e ícone, sem o brilho da IA; o selo "Baixo estoque" com o ícone de queda; o selo de situação uma vez, na linha do tipo. |
| Hoje no celular | `PortalDetalheCelularHoje.dc.html` | O painel em tela cheia, sem rolagem. |
| Celular (8) | `PortalDetalheCelular.dc.html` | O painel sobe de baixo, com até 88% da altura (`dvh`), e o rodapé com a ação. |
| Celular, rolando (8) | `PortalDetalheCelularRolando.dc.html` | O corpo rola; o cabeçalho e o rodapé ficam. |

A página "Carregamento na Armazenagem" não tem canvas: as telas foram
enviadas na conversa em 06/11/2026, junto com o diagnóstico de
`docs/plataforma/diagnostico-carregamento.md`, e aprovadas pelo Leonardo no
mesmo dia, com as seis recomendações (seção 7 do diagnóstico): spinner com
rótulo nas listas, o que deixa de fora a opção B do skeleton em Pedidos.
Seguem o shell v3 da Armazenagem (cliente ativo
BTG; Guilherme na operação, Leonardo no Faturamento). As fontes são
estáticas; no navegador, o spinner gira e o skeleton pulsa, e os dois param
com `prefers-reduced-motion`. "Hoje" mostra o app como está; o resto é
proposta. O spinner é um anel com o arco, desenhado no `Spinner`, no lugar
do `Loader2` e do `RefreshCw` girando de hoje (pergunta 5, aprovado).

| Tela | Arquivo | O que mostra |
|---|---|---|
| As peças | `WmsCarregandoPecas.dc.html` | O spinner (16, 22 e 30 px), o bloco "Carregando…", "Sem conexão", o botão em ação, o skeleton, o erro na leitura, o erro na atualização, o progresso e a demora com o tempo limite. |
| Abertura | `WmsCarregandoAbertura.dc.html` | A marca e o spinner no lugar da tela branca, enquanto o perfil chega. |
| Abertura sem conexão | `WmsCarregandoAberturaSemConexao.dc.html` | Depois de 3 s sem rede, "Sem conexão" abaixo do spinner, que continua esperando. |
| Chegada avulsa, hoje | `WmsCarregandoChegadaHoje.dc.html` | Com o catálogo ainda carregando, a linha diz "Identificação pendente" e oferece "Cadastrar como novo" para um produto que existe. |
| Chegada avulsa | `WmsCarregandoChegada.dc.html` | A linha diz "Verificando" e o editor, "Verificando o catálogo…"; sem "Cadastrar como novo" e sem contar zero no resumo. |
| Chegada avulsa, o catálogo não veio | `WmsCarregandoChegadaErro.dc.html` | "Não consegui carregar o catálogo." com "Tentar de novo"; a linha fica "Sem catálogo" e o produto novo continua bloqueado. |
| Pedidos, hoje | `WmsCarregandoPedidosHoje.dc.html` | A leitura falhou e as três filas dizem "Nenhum pedido para…". |
| Pedidos, erro na leitura | `WmsCarregandoPedidosErro.dc.html` | "Não consegui carregar os pedidos." com "Tentar de novo", no lugar das filas. |
| Pedidos, primeira leitura (opção A) | `WmsCarregandoPedidosSpinner.dc.html` | O spinner com o rótulo no lugar da lista (pergunta 1). |
| Pedidos, primeira leitura (opção B, não escolhida) | `WmsCarregandoPedidosSkeleton.dc.html` | O skeleton das três filas, com os títulos que a tela já conhece (pergunta 1). |
| Pedidos, a linha em andamento | `WmsCarregandoPedidosAprovando.dc.html` | Só a linha aprovada gira e diz "Aprovando…"; as outras continuam livres. |
| Pedidos, Separado | `WmsCarregandoSeparado.dc.html` | O diálogo fica aberto com "Voltar" desligado, e as etapas Separação e Embalagem mostram onde está. |
| Faturamento, emitir a fatura | `WmsCarregandoEmitir.dc.html` | A confirmação espera a emissão com "Emitindo…" e "Cancelar" desligado. O fundo segue a v3, que o Faturamento do app ainda não tem. |
| Estoque › Itens, hoje | `WmsCarregandoEstoqueHoje.dc.html` | Antes dos saldos, toda linha diz "Sem endereço". |
| Estoque › Itens | `WmsCarregandoEstoque.dc.html` | O endereço em skeleton até os saldos chegarem; saldo e disponível já vêm do SKU. |
| Estoque › Itens, fotos do item | `WmsCarregandoFotos.dc.html` | "Enviando 3 de 4" com o progresso, as fotos já enviadas e as que passaram de 4. |
| Receber, a atualização falhou | `WmsCarregandoReceberAtualizar.dc.html` | A lista de 10:42 fica na tela, com "Não consegui atualizar" e "Tentar de novo". |

A página "Carregamento v2" tem canvas próprio (privado,
https://claude.ai/artifact/CLb5KjWymnMA7yM2ZNctm1), feito em 12/11/2026
depois de o Leonardo achar o carregamento "mega simples": a prancha "Hoje",
as três direções (A · Marca em movimento, B · Silêncio premium e C · Galpão
em primeiro lugar) e a recomendada, aprovada "como recomendado" no mesmo dia
(decisões em `docs/plataforma/diagnostico-carregamento.md`, seção 10; regra
em `docs/sistema-visual.md`, "Carregamento"). A recomendada é a C com a caixa
chanfrada da A como indicador único, em tinta. As fontes abaixo são as dela;
os PNG da marca são os uploads do canvas (`/_blob/`). As pranchas rodam em
laço, só com CSS, e param com `prefers-reduced-motion`.

| Tela | Arquivo | O que mostra |
|---|---|---|
| As peças | `WmsCarregandoV2Pecas.dc.html` | Os nove momentos com a régua de tempo: o indicador nos quatro tamanhos e fundos, a lista com a forma final, o botão nos cinco estados, a linha em andamento, a abertura, a operação longa, o segundo plano, o "Reconectando…" e o Agent Dute. |
| Pedidos | `WmsCarregandoV2Pedidos.dc.html` | A tela inteira em laço de 12 s: a primeira leitura, os dados chegando, "Aprovando…" só na linha 1042, "Aprovado", o toast e a linha mudando de grupo. |
| Celular | `WmsCarregandoV2Celular.dc.html` | Pedidos no celular: a caixa de 20 px no botão, a barra de 6 px na linha, o toast embaixo e o "Reconectando…" na linha de estado. |
| Abertura | `WmsCarregandoV2Abertura.dc.html` | A abertura preta com os PNG da marca e o trilho chanfrado, "Sem conexão" aos 3 s, a demora aos 10 s e a saída para o Início. |

A página "Catálogo · nome sem tamanho" tem canvas próprio (privado,
https://claude.ai/artifact/KsF8UuJqi2akHLxDaiMCWw), feito em 06/11/2026 para
o Leonardo avaliar a padronização do nome do produto: hoje cada tamanho é um
cadastro, o nome foi digitado à mão em cada um e ficou com o tamanho no fim
("… p", "… m", "… - XG"), o gênero sem padrão ("masculino" e "masculina") e
MAIÚSCULAS misturadas. A proposta: o nome é o mesmo nos tamanhos da família,
o tamanho vai para o campo Tamanho (preenchido pelo fim do código do cliente)
e as telas que mostravam só o nome passam a mostrar o tamanho ao lado
("Polo Masculino Piquet Preto · XG"), com o código do cliente na linha de
apoio. As pranchas "hoje" reproduzem o app como está; nas "proposta" só o
nome e o lugar do tamanho mudam. O portal segue o visual do WMS
(`docs/sistema-visual.md`); a Armazenagem, o shell v3 (o Catálogo e a
Contagem ainda não têm a v3 no app). As fontes são estáticas. Decisões do
Leonardo em 06/11/2026, nas notas do canvas: tamanho fora do nome; gênero
como etiqueta, sempre "Masculino" ou "Feminino", sem concordar com a peça
("Polo Masculino", "Calça Social Masculino"); inicial maiúscula em cada
palavra ("Polo Masculino Piquet Preto"), conectivos em minúscula; só esses
ajustes e os erros de digitação que a planilha apontar.

| Tela | Arquivo | O que mostra |
|---|---|---|
| Portal · Estoque, hoje | `NomePortalEstoqueHoje.dc.html` | O card da família com o XG escolhido: o título vira o nome daquele tamanho, "Polo masculino piquet preto - XG"; ao lado, a azul-marinho em MAIÚSCULAS e a arpoador "feminino". |
| Portal · Estoque, proposta | `NomePortalEstoque.dc.html` | Os mesmos cards com o nome igual em todos os tamanhos; o tamanho só nos botões. |
| Portal · detalhe do produto | `NomePortalDetalhe.dc.html` | O código completo, o nome sem tamanho e o XG escolhido no grupo "Tamanho"; as aria-labels do contador levam o tamanho. |
| Portal · Seu pedido | `NomePortalPedido.dc.html` | Duas linhas da mesma polo em tamanhos diferentes, distinguidas por "· GG" e "· XG" e pelo código. |
| Portal · Meus pedidos | `NomePortalMeusPedidos.dc.html` | A tabela de itens ganha a coluna Tamanho. |
| Armazenagem · Pedidos, itens hoje | `NomeWmsPedidosHoje.dc.html` | A lista de itens de hoje: posição, SKU interno e o nome como está. |
| Armazenagem · Pedidos, itens com o tamanho | `NomeWmsPedidos.dc.html` | Nome com o tamanho em negrito e, na linha de apoio, o código do cliente e o SKU. |
| Armazenagem · Separado | `NomeWmsSeparado.dc.html` | A conferência do separado com o tamanho e a posição em cada linha. |
| Armazenagem · Receber | `NomeWmsReceber.dc.html` | A fila "Para guardar" com o conteúdo da caixa por tamanho. |
| Armazenagem · Catálogo, editar produto | `NomeWmsCatalogo.dc.html` | A família na tabela com o mesmo nome; no diálogo, o nome digitado com "XG" no fim é recusado e o tamanho fica no campo Tamanho. |
| Armazenagem · Contagem, tamanho novo | `NomeWmsContagem.dc.html` | O código de um tamanho novo de uma família existente pré-preenche nome, categoria, gênero, grupo, cor e Tamanho. |
| Planilha de revisão (passo 1) | `NomePlanilhaRevisao.dc.html` | A ilustração da planilha para a avaliação: nome hoje, nome proposto, motivo, tamanho e a decisão por linha. O CSV de verdade tem as colunas do README de `tools/padronizar-nomes` e não acrescenta cor nem aponta digitação. |

A parte 6 do recebimento com caixas (a etiqueta da caixa do recebimento) tem
canvas próprio (privado, https://claude.ai/artifact/WqvC91v2bcZLVUQjHoucG2),
feito em 06/11/2026 a partir do caso do mesmo dia e aprovado pelo Leonardo
em 07/11/2026 com as cinco respostas abaixo (decisões 28 a 32 do runbook): a chegada avulsa por caixa terminou sem lugar para imprimir a etiqueta,
e a etiqueta aberta pelo Mapa saiu "Manual", com "Conteúdo a lançar na
contagem", porque a tela de Etiquetas e o Mapa só leem o conteúdo da sessão
de abertura, e a caixa do recebimento guarda o dela em `lines[]`. As pranchas
seguem o shell v3 da Armazenagem (cliente ativo BTG, Guilherme, Operação WMS)
e partem das telas das partes 4 e 5 que estão na `main`; em cada uma só a
etiqueta muda. As fontes são estáticas; os dados são os de uma chegada de
três caixas (CX-000225, CX-000226 e CX-000227, NF 48.377) e os nomes seguem o
padrão de 06/11/2026 ("Polo Masculino Piquet Preto · G"). As perguntas para o
Leonardo estão na nota do canvas e abaixo da tabela. O código entrou em
07/11/2026 (PR 587, partes 6a a 6c do runbook), e o que ficou diferente das
pranchas está registrado na parte 6 do runbook.

| Tela | Arquivo | O que muda |
|---|---|---|
| Armazenagem · Receber, revisar entrada | `WmsEtiquetaRecebimentoRevisao.dc.html` | Depois de "Confirmar destino", a caixa ganha "Etiqueta" na lista das caixas da chegada, com "etiqueta impressa 14:32" na linha, e a ficha ganha "Etiquetas da chegada"; a caixa sem prateleira fica sem a ação. |
| Estoque › Etiquetas, as etiquetas da chegada | `WmsEtiquetaRecebimentoEtiquetas.dc.html` | A tela de hoje aberta pela chegada: volta ao Receber, as caixas com destino confirmado ou guardadas (hoje só a guardada), a origem "Recebimento · NF 48.377" e o conteúdo da própria caixa; a caixa sem prateleira é nomeada no aviso, sem etiqueta. O aviso de hoje sobre o conteúdo da abertura sai. |
| Armazenagem · Guarda da caixa | `WmsEtiquetaRecebimentoGuarda.dc.html` | A ficha da guarda ganha "Imprimir etiqueta" ao lado de "Não cabe aqui" e a timeline aprovada em 01/11 (caixa fechada, destino confirmado, etiqueta impressa), que a parte 5f deixou para cá. |
| Armazenagem · Guarda com a etiqueta desatualizada | `WmsEtiquetaRecebimentoReimpressao.dc.html` | Depois de "Não cabe aqui" e do novo destino, o cartão do destino diz "Etiqueta impressa com B-09" com "Imprimir etiqueta", e a reimpressão entra na timeline; a fila diz "etiqueta com B-09". |
| Armazenagem · Guarda concluída | `WmsEtiquetaRecebimentoGuardada.dc.html` | Em Recebidos › Guardas › Ver, a ficha mostra "Guardada em B-09" e a única ação é "Imprimir etiqueta": é por aqui que as caixas de 06/11 ganham a etiqueta com o conteúdo. |
| Armazenagem · Mapa | `WmsEtiquetaRecebimentoMapa.dc.html` | A ficha da prateleira lê o conteúdo da caixa do recebimento e diz a origem ("Recebimento · NF 48.377 · 06/11/2026", "Abertura · 06/11/2026"), com "Etiqueta" por caixa; o "Conteúdo ainda não lançado" e o "manual" saem das caixas do recebimento. |
| Armazenagem · Guarda da caixa no celular | `WmsEtiquetaRecebimentoCelular.dc.html` | A mesma guarda no celular, com a etiqueta desatualizada em âmbar e "Imprimir etiqueta" (pergunta 1). |
| Etiqueta da caixa do recebimento, hoje | `WmsEtiquetaRecebimentoHoje.dc.html` | A etiqueta como saiu em 06/11/2026: "Manual", "Conteúdo a lançar na contagem." e as unidades certas. |
| Etiqueta da caixa do recebimento, proposta | `WmsEtiquetaRecebimentoEtiqueta.dc.html` | A mesma etiqueta com "Recebimento · NF 48.377 · 06/11/2026" e o conteúdo da caixa, uma linha por tamanho, com o código do cliente e o SKU. Substitui a `WmsEtiquetaCaixaRecebimento` de 01/11, que trazia o nome em maiúsculas com o tamanho no fim. |

Perguntas e respostas do Leonardo (07/11/2026):

1. O celular imprime? A guarda no celular ganha "Imprimir etiqueta" (abre a
   tela de Etiquetas no navegador do celular) ou só a bancada imprime?
   Resposta: sim, os dois.
2. "Etiqueta impressa" vira evento: a tela de Etiquetas registra, ao clicar
   em "Imprimir / Salvar PDF", a caixa e a posição impressas (depois,
   "reimpressa"). É o registro do clique, não da impressora, até o ZPL.
   Proposta: sim, por uma callable pequena do WMS, porque é o que alimenta a
   timeline, a fila e o aviso da etiqueta desatualizada. Resposta: sim.
3. "Etiquetas da chegada" leva só as caixas com destino confirmado ou
   guardadas; a caixa fechada sem prateleira (decisão 14) é nomeada no aviso
   e imprime na guarda, quando ganha o destino. Resposta: sim.
4. A origem na etiqueta e no Mapa: "Recebimento · NF 48.377" e, sem NF,
   "Recebimento · AVL-7C21A9F0"; "Abertura" e "Manual" seguem como hoje.
   Resposta: sim.
5. O nome na etiqueta segue o padrão de 06/11 ("Polo Masculino Piquet Preto ·
   G"), com o código do cliente e o SKU; a caixa de antes do passo 3 sai com
   o nome que o catálogo tiver. Resposta: sim.

As caixas CX-000225 e CX-000226 de 06/11 não precisam de nada: com a parte
6, a etiqueta delas sai pelo Mapa ou por Recebidos › Guardas, com o conteúdo.

A página "Configuração · Clientes" não tem canvas: é a proposta de
09/11/2026, feita no mesmo dia em que o Leonardo recusou a lista com ficha
(lista à esquerda, ficha à direita) do PR 589, e **aprovada por ele em
11/11/2026**. A tela vira galeria de cartões (um por cliente, com a sigla do
nome numa cor do próprio cliente, o modelo, o pacote, o selo do portal e os
números) e cada cliente ganha a própria página, com as seções Operação,
Armazém, Portal do cliente, Contrato e Avisos por e-mail em cartões, cada uma
com o próprio "Editar" no lugar. A Configuração inteira aparece na v3 (barra
preta, Manrope, o vermelho só na ação principal). As fontes são estáticas e os
dados, fictícios (o cliente Dutelog, de Insumos internos, não existe no
cadastro).

| Tela | Arquivo |
|---|---|
| Configuração · Clientes, a galeria | `ConfigClientes.dc.html` |
| Configuração · a página do cliente (BTG) | `ConfigCliente.dc.html` |
| A página com o Contrato em edição no lugar | `ConfigClienteEditar.dc.html` |
| A página com o menu de mais ações aberto | `ConfigClienteMenu.dc.html` |
| Celular · a lista | `ConfigClientesCelular.dc.html` |
| Celular · a página do cliente | `ConfigClienteCelular.dc.html` |

No app (11/11/2026), o que ficou diferente das pranchas
(`docs/multicliente-modelos-de-operacao.md`, "A tela de Clientes"): sem o
"último acesso" das pessoas (o dado não existe), sem "Chaves da API" no menu
de mais ações (a chave é pessoal, não do cliente), a faixa de números com a
sigla no lugar do "primeiro SKU gerado", o "Pessoas e acessos" como link na
linha das pessoas e o "Editar" no cabeçalho do Portal (a situação do portal
se muda ali), e a página do arquivado só para leitura. O conteúdo das outras
seções da Configuração segue o visual de antes; só a barra e o cabeçalho
passaram para a v3.

A página "Configuração · Pessoas e acessos" não tem canvas: é a proposta de
11/11/2026, **avaliada pelo Leonardo no mesmo dia**, com as respostas abaixo,
e **no app desde então** (o que ficou diferente está depois das respostas).
Antes, a tela é uma tabela
só, com a equipe e as pessoas dos clientes misturadas, a aba "Arquivados" e o
diálogo "Entender os perfis". Na proposta, a tela ganha duas abas. "Equipe
Dutelog" é a lista da equipe, com o perfil e a situação; "Arquivados" vira
uma situação do filtro, ao lado de Todos, Ativos e Convites pendentes, e o
"Perfil" estreita a lista. "Clientes" é só um índice: uma linha por cliente
com portal, com as pessoas e os convites pendentes contados, e a linha leva à
página do cliente. Cada cliente tem a própria tela, a página dele: o "Portal
do cliente" lista as pessoas, com "Reenviar", o menu de cada uma e os
arquivados do cliente, e o "Convidar" sai do cabeçalho da página para essa
seção. A busca acha qualquer pessoa, da equipe ou de um cliente, e diz onde
ela está. O convite muda conforme o lugar: o da equipe lista os perfis com os
módulos que cada um abre (no lugar do "Entender os perfis"); o do portal,
aberto na página do cliente, já vem com o cliente e o perfil Cliente e mostra
as telas do portal (pelo "Convidar pessoa" da aba Clientes, o mesmo convite
pede o cliente). A proposta é só de tela: os convites, os perfis e as
callables continuam os de hoje. As fontes são estáticas e os dados, fictícios.

A primeira versão das pranchas, do mesmo dia, empilhava na aba Clientes as
pessoas de todos os clientes. O Leonardo perguntou se seria uma tela única
para todos e escolheu uma tela por cliente, com a aba Clientes como índice.

| Tela | Arquivo |
|---|---|
| Pessoas e acessos · a equipe | `ConfigPessoasEquipe.dc.html` |
| Pessoas e acessos · o índice dos clientes | `ConfigPessoasClientes.dc.html` |
| A busca, na equipe e nos clientes | `ConfigPessoasBusca.dc.html` |
| Convidar para a equipe, com os módulos de cada perfil | `ConfigPessoasConvite.dc.html` |
| Convidar para o portal, na página do cliente | `ConfigPessoasConviteCliente.dc.html` |
| A página do cliente com as pessoas do portal | `ConfigClientePessoas.dc.html` |
| Celular · o índice dos clientes | `ConfigPessoasCelular.dc.html` |
| Celular · a página do cliente com as pessoas | `ConfigClientePessoasCelular.dc.html` |

Decidido pelo Leonardo em 11/11/2026: cada cliente tem a própria tela, a
página dele, e a aba Clientes é só o índice.

Perguntas e respostas do Leonardo (11/11/2026):

1. "Arquivados" como situação do filtro da equipe e, no cliente, no fim da
   lista das pessoas, no lugar da aba própria? Resposta: ok.
2. O convite da equipe mostra os módulos de cada perfil, e o "Entender os
   perfis" sai? Resposta: sim.
3. A busca mostra a equipe e os clientes numa lista só, com a coluna "Onde"?
   Resposta: pode ser.

No app (11/11/2026, `docs/multicliente-modelos-de-operacao.md`, "Pessoas e
acessos"), o que ficou diferente das pranchas: a situação "Acesso removido"
sai sem a data (a lista não traz quando o acesso foi removido); no celular o
"Reenviar" fica só no menu da pessoa; o índice mostra o código embaixo do
nome quando ele é diferente do nome; o filtro "Perfil" lista só os perfis
que a equipe tem; e "Enviar convite" substitui "Criar convite e enviar
e-mail", sem a frase de explicação do diálogo.

A página "Separação e expedição" tem canvas próprio (privado,
https://claude.ai/artifact/EUrq7Fwu9Xt4BpGRiz1mJz), feito em 10/11/2026 a
partir do primeiro pedido depois da zeragem (PED-0001, com 116 linhas e 3.335
un., e PED-0002) e das decisões do Leonardo do mesmo dia
(`docs/plataforma/separacao-com-caixas.md`, seção 3). **As páginas 1 e 2
foram aprovadas pelo Leonardo em 10/11/2026**, com as respostas abaixo
(decisões 10 a 15 do roteiro). A página 3, da etiqueta com todos os produtos,
foi **aprovada no mesmo dia, com o logo original da Dutelog no lugar da
palavra** (decisão 16). Quando
as pranchas foram feitas, "Separado" pedia o lacre e confirmava todas as
linhas de uma vez, num volume só; a lista saía na ordem do carrinho, sem a
caixa; a caixa aberta ficava com a etiqueta do que entrou; e não havia
etiqueta de expedição. A página 1 está no código desde 10/11/2026 (abaixo);
o resto continua assim até as partes 2 a 6. Os
pedidos da BTG levam de 3 a 4 dias para separar. As pranchas seguem o shell v3
da Armazenagem com o menu de quem opera (cliente ativo BTG, Guilherme,
Operação WMS); o Mapa segue a prancha de 06/11 (`WmsEtiquetaRecebimentoMapa`).
As fontes são estáticas. As linhas de B-09 são as do PED-0001; as outras
linhas, as caixas e os volumes são ilustrativos, e os números fecham entre as
telas (42 volumes, 31 caixas inteiras, 23 abertas, 4 vazias). O celular da
página 2 mostra o caminho com uma diferença (avaria); as outras telas, o
caminho sem diferença. No canvas, a primeira prancha se chama `Main.dc.html`;
aqui, `WmsSepararLista.dc.html`. Os diálogos "Outra caixa" e "Separar menos"
importam a `WmsSepararBancada` como fundo.

Página 1, a lista de separação (parte 1, só leitura, para antes de 16/11):

| Tela | Arquivo | O que muda |
|---|---|---|
| Armazenagem · Pedidos, itens por prateleira | `WmsSepararLista.dc.html` | "Ver itens" agrupa as linhas por prateleira, na ordem de caminhada, com os itens e as unidades de cada uma; a linha troca a posição pela caixa onde o item está; o pedido ganha "Imprimir lista". "Separado" fica como hoje. |
| Lista de separação impressa (A4) | `WmsSepararListaImpressa.dc.html` | O pedido, o cliente, o destino e o prazo; as linhas por prateleira com o quadrado para marcar, o produto, o código, a caixa, a quantidade e "Separado" em branco. |
| Armazenagem · Pedidos no celular | `WmsSepararListaCelular.dc.html` | A mesma lista no celular, com "Imprimir lista" ao lado de "Esconder itens" (os botões do pedido vêm depois das 116 linhas). |

A página 1 está no código desde 10/11/2026 (PR 590, partes 1a, 1b e 1c;
registro em `docs/plataforma/separacao-com-caixas.md`, seção 5.1). O que a
tela tem de diferente das pranchas:

- "Imprimir lista" abre a tela Pedidos › Lista de separação, com a folha e o
  botão "Imprimir" (a impressão do navegador, como as Etiquetas e a OS).
- A prancha da folha desenha só a primeira página. Nas outras, o cabeçalho da
  tabela se repete, a prateleira com até 12 linhas não se divide entre duas
  folhas e o rodapé ("PED-0001 · página 2 de 5") sai em todas, no Chrome e no
  Edge.
- O cabeçalho da folha usa o logo da Dutelog, como a OS impressa; o nome
  comprido quebra a linha em vez de cortar.
- A caixa da linha vem do conteúdo de entrada: é exata até o primeiro pedido
  separado e, depois dele, pode citar uma caixa que já esvaziou, até a parte
  3 baixar a caixa.

Página 2, separar com caixa e volumes (partes 2 a 5):

| Tela | Arquivo | O que mostra |
|---|---|---|
| Armazenagem · Separar, a bancada do pedido | `WmsSepararBancada.dc.html` | "Separar" abre o pedido: o progresso salvo ("10 de 116 itens", "em separação desde 10/11"), as linhas por prateleira com a caixa sugerida ("12 de CX-000027", "esvazia", "inteira"), "Separar" por linha, "Levar a caixa" na caixa que sai inteira, "Desfazer" na linha separada e o "⋯" com "Outra caixa" e "Separar menos". Ao lado, o volume aberto com o peso e "Fechar volume", os volumes fechados com "Etiqueta" e as "Etiquetas para trocar" das caixas abertas. "Concluir separação" desligado diz quantos itens faltam. |
| Armazenagem · Separar, outra caixa | `WmsSepararOutraCaixa.dc.html` | "De qual caixa saiu?": as caixas da prateleira que têm o item, com a origem, a data e o saldo, e a quantidade tirada de cada uma; a soma fecha com a linha. |
| Armazenagem · Separar, separar menos | `WmsSepararMenos.dc.html` | Quem opera registra o separado a menos, com o motivo ("Falta" ou "Avaria") e o detalhe. |
| Armazenagem · Separar, concluir | `WmsSepararConcluir.dc.html` | Com todas as linhas separadas, "Concluir separação" mostra os volumes, as caixas inteiras, abertas e vazias, e pede o "Número do lacre", um por pedido. |
| Armazenagem · Pedido separado | `WmsSepararConcluido.dc.html` | Os 42 volumes com o conteúdo, as unidades, o peso e "Etiqueta"; "Etiquetas dos volumes" e "Romaneio"; as "Etiquetas para trocar" que sobraram e as caixas vazias, já encerradas. |
| Armazenagem · Pedidos, Para entregar | `WmsSepararParaEntregar.dc.html` | O pedido em separação mostra o progresso e "Continuar"; o separado mostra os volumes e o lacre, com "Etiquetas dos volumes", "Romaneio" e o aviso das etiquetas de caixa por trocar. "Entregue" não muda. |
| Armazenagem · Separar no celular | `WmsSepararCelular.dc.html` | A mesma bancada no celular: o progresso, o volume aberto, a linha com diferença ("separado 1 de 2 · Avaria") e "1 linha com diferença". |
| Etiqueta da caixa aberta | `WmsSepararEtiquetaCaixa.dc.html` | A etiqueta de hoje com o saldo da caixa e "saldo em 12/11/2026"; a origem e a data de entrada ficam, e o peso sai. |
| Etiqueta do volume | `WmsSepararEtiquetaVolume.dc.html` | O pedido, "12 de 42", o cliente, o destino, a data, o peso, o conteúdo com o código do cliente e as unidades. Sem caixa, posição nem valor. |
| Romaneio (A4) | `WmsSepararRomaneio.dc.html` | O conteúdo completo de cada volume, com a quantidade e o peso; o lacre e o total de volumes. Sem caixa, posição nem valor. |
| Armazenagem · Mapa | `WmsSepararMapa.dc.html` | Depois do pedido: a caixa aberta com o saldo, as caixas que saíram em "Saíram desta prateleira" e "Posições ocupadas" contando só a prateleira com caixa com saldo. |

Da página 2, as partes 2, 3, 4 e 5 estão no código desde 10/11/2026 (registro
em `docs/plataforma/separacao-com-caixas.md`, seção 5.1): a bancada com o
progresso, "Separar", "Desfazer", "Separar menos" e "Concluir separação" com
o lacre, a fila com "Separar"/"Continuar" e o selo "em separação desde", o
celular; da parte 3, a caixa de cada linha, "Outra caixa", "Etiquetas para
trocar", a etiqueta da caixa aberta e o Mapa depois do pedido; e, da parte
4, os volumes na bancada, "Levar a caixa", a etiqueta do volume, o romaneio,
o pedido separado e "Para entregar" com os volumes e o lacre. O que a tela
tem de diferente das pranchas:

- O volume aberto que ainda não tem nada aparece como o seguinte, vazio
  ("Volume 13 · aberto · 0 un."), com "Fechar volume" desligado: ele abre na
  próxima linha separada.
- Com mais de uma caixa saindo inteira na mesma linha, o botão diz "Levar as
  caixas".
- No celular, a lista dos volumes fechados e as "Etiquetas para trocar" vêm
  depois das linhas; o volume aberto, em cima, fecha sem peso, como na
  prancha.
- O desfazer que muda o número ou o conteúdo de um volume fechado avisa que
  a etiqueta dele precisa sair de novo (a prancha não mostra esse caso).
- Em "Para entregar", o pedido com a entrega definida mantém "Entrega" ou
  "Alterar entrega" entre "Romaneio" e "Entregue", e o "⋯" de "Cancelar
  pedido"; no celular, "Etiquetas dos volumes" e "Romaneio" ficam atrás de
  "Ver volumes".
- No pedido separado, o volume sem peso mostra só as unidades, e o volume de
  antes desta parte aparece sozinho, com todos os itens.
- O romaneio e a lista impressa trazem o logo da Dutelog no cabeçalho, no
  lugar da palavra, e o rodapé de cada página sai pela margem da impressão.
- Com diferença registrada, a bancada mostra "1 linha com diferença" também
  no computador (a prancha só mostra no celular).
- "Outra caixa" só aparece na linha com mais de uma caixa na prateleira, e a
  quantidade de cada caixa pode ser digitada.
- "Etiquetas para trocar" lista as cinco primeiras caixas e "Ver as N
  caixas"; no celular, vem depois das linhas.
- No Mapa, a caixa mantém a ficha de hoje (o conteúdo em linhas, as medidas e
  o volume) e ganha o estado, o saldo e "saldo em"; "Saíram desta prateleira"
  mostra as dez saídas mais recentes, com o volume na caixa que virou volume
  ("inteira em 11/11/2026 · PED-0001, volume 11").
- A etiqueta da caixa aberta escreve "Abertura 22/10/2026", sem o ponto do
  meio, como a etiqueta de hoje.

Página 3, a etiqueta com todos os produtos (parte 6, vale para todas as
etiquetas de caixa e de volume):

| Tela | Arquivo | O que mostra |
|---|---|---|
| Etiqueta da caixa, hoje | `WmsEtiquetaTodosHoje.dc.html` | A caixa com nove produtos imprime quatro e "+ 5 produto(s) no sistema". |
| Etiqueta da caixa, todos os produtos | `WmsEtiquetaTodosCaixa.dc.html` | A mesma caixa em duas etiquetas do mesmo tamanho: a primeira com até cinco produtos e "etiqueta 1 de 2"; a de continuação com o código, a posição, "etiqueta 2 de 2" e os outros produtos. As unidades da caixa nas duas. |
| Etiqueta do volume, todos os produtos | `WmsEtiquetaTodosVolume.dc.html` | O volume de dez produtos em duas etiquetas: a primeira com o pedido, "20 de 42" e "etiqueta 1 de 2"; a de continuação com o pedido, o volume e "etiqueta 2 de 2". |

A página 3 foi aprovada em 10/11/2026 com o pedido do logo: as pranchas da
caixa e do volume (e as duas etiquetas da página 2, `WmsSepararEtiquetaCaixa`
e `WmsSepararEtiquetaVolume`) trazem o logo original da Dutelog no rodapé, no
lugar da palavra; a prancha "hoje" fica como o retrato de antes. A etiqueta
da caixa e a de posição estão no código desde 10/11/2026 (parte 6, registro
em `docs/plataforma/separacao-com-caixas.md`, seção 5.1). O que a etiqueta
real tem de diferente da prancha: no rolo da Zebra o logo sai em preto, e a
etiqueta de posição ganhou o logo também.

Perguntas e respostas do Leonardo (10/11/2026), também nas notas do canvas:

Página 1, aprovada como está:

1. A lista já sai com a caixa de cada item, lida do conteúdo de entrada da
   caixa, sem baixa? Resposta: sim.
2. A lista impressa leva "Separado" em branco, para anotar a quantidade
   quando for diferente? Resposta: sim.

Página 2:

1. A caixa que sai inteira vira o volume, sem reembalar ("Levar a caixa")?
   Resposta: sim.
2. Como o pedido leva dias, a etiqueta do volume sai ao fechar cada volume
   ("Volume 12"), sem o total, e o lote com o total ("Volume 12 de 42") só
   depois de concluir. Resposta: sim.
3. A etiqueta do volume mostra até quatro produtos e "+ n no romaneio", ou o
   cliente precisa de todos os produtos na etiqueta? Resposta: ele precisa de
   todos os produtos, e isso vale para todas as etiquetas do sistema. O
   formato escolhido é o de várias etiquetas do mesmo tamanho (página 3); a
   etiqueta maior, em A6, ficou de fora.
4. Quem opera registra "Separar menos", e só a coordenação conclui o pedido
   com diferença, como hoje? Resposta: sim.
5. O peso do volume é opcional ao fechar? Resposta: sim.

Página 3, aprovada:

1. Pedido do Leonardo: o logo original da Dutelog nas etiquetas. Resposta:
   entra no rodapé, no lugar da palavra, em todas as etiquetas.

A página 4 do mesmo canvas, "4 · Dividir em volumes", é o desenho de
11/11/2026 para a linha que não cabe num volume
(`docs/plataforma/separacao-com-caixas.md`, seção 11). As perguntas foram
respondidas pelo Leonardo no mesmo dia (decisões 27 a 30 do roteiro), e as
pranchas, atualizadas com as respostas, foram **aprovadas por ele em
11/11/2026**. A página
parte da linha "Polo Masculino Piquet Preto · M" do PED-0001: 95 un., 54 da
CX-000218 e 41 da CX-000219, sem caixa de expedição para todas. A prateleira
A-07 e os outros números são ilustrativos e fecham entre as pranchas. Os
diálogos são interativos: todas as linhas se editam, a última também, e a
soma sempre fecha (mexeu numa linha, a última acompanha; mexeu na última, a
de cima acompanha); "Mais um volume", a lixeira e o peso mudam os volumes e
o botão.

| Tela | Arquivo | O que mostra |
|---|---|---|
| Armazenagem · Separar, o "⋯" da linha | `WmsDividirBancada.dc.html` | "Dividir em volumes" como primeiro item do "⋯" da linha por separar, antes de "Outra caixa" e "Separar menos". |
| Armazenagem · Separar, dividir em volumes | `WmsDividirVolumes.dc.html` | O diálogo pronto para confirmar: o volume 16 com 54 un. e o peso, que fecha, e o volume 17 com o resto, 41 un., que fica aberto; "Mais um volume" e "Separar em 2 volumes". |
| Armazenagem · Separar, depois de dividir | `WmsDividirSeparada.dc.html` | O aviso "Volume 16 fechado", o volume 16 fechado com "Etiqueta", o 17 aberto com as 41 un. e a linha com as caixas e os volumes embaixo dos códigos. |
| Armazenagem · Separar, volume aberto já com itens | `WmsDividirComItens.dc.html` | O volume 16 já tinha 35 un.: "tem 35 un. · fecha com 55 un.", o 17 com 54 un. e a lixeira, o 18 com o resto; "Separar em 3 volumes". |
| Armazenagem · Separar no celular, dividir | `WmsDividirCelular.dc.html` | O mesmo diálogo no celular, sem peso (decisão 17), com os botões de 44 px. |
| Armazenagem · Separar, na linha já separada | `WmsDividirNaSeparada.dc.html` | A linha já separada inteira no volume aberto, com "Dividir em volumes" ao lado de "Desfazer" (decisão 30). |

As respostas da página 4 estão nas notas do canvas e no roteiro (seção 11.6).

A página "Etiqueta na folha A4" tem canvas próprio (privado,
https://claude.ai/artifact/De4od2rngTGXkcmbJrjhmQ), feito em 11 e 12/11/2026
a partir do pedido do Leonardo de imprimir a etiqueta na impressora comum do
escritório, em folha A4 (ele imprimia uma etiqueta de 101,6 × 50,8 mm por
folha), e **aprovado por ele em 12/11/2026**. As decisões, na ordem: a caixa
e o volume em etiqueta deitada; quatro por folha (a primeira versão tinha uma
por folha, a segunda duas); o logo maior, a posição menor e a quantidade e o
nome do produto maiores; folha comum, não adesiva, presa na caixa com fita só
nas bordas, também para as prateleiras; saem a saída "Folha A4, dez por
folha" e o "Pular etiquetas usadas"; o rolo Zebra fica como está. Uma
revisão independente mediu as pranchas com o Manrope e com a métrica da Segoe
UI: cinco produtos cabem por etiqueta mesmo com os nomes mais longos do
catálogo e quantidades de quatro dígitos, e as linhas de corte caem no lugar.
As fontes são estáticas. A CX-000138 (o conteúdo do acerto de 03/11/2026) é
um caso real, com as medidas, o peso e os SKUs ilustrativos; a CX-000142, a
CX-000028, os volumes 20 e a chegada AVL-7C21A9F0 (CX-000225 a CX-000227)
vêm das pranchas aprovadas; os volumes 19 e 21 são ilustrativos. No canvas,
a primeira prancha se chama `Main.dc.html`; aqui, `EtiquetaA4Tela.dc.html`.

| Tela | Arquivo | O que mostra |
|---|---|---|
| Estoque › Etiquetas, a chegada com três caixas | `EtiquetaA4Tela.dc.html` | "Saída" com "Folha A4" e "Rolo Zebra", sem "Pular etiquetas usadas"; a contagem "2 etiquetas · 1 folha · 2 caixas"; a folha deitada com as duas etiquetas em cima e as linhas de corte; a CX-000227, sem prateleira, no aviso. |
| Folha A4 com quatro etiquetas de caixa | `EtiquetaA4Caixas.dc.html` | A caixa aberta (CX-000028, "saldo em" embaixo do total), os nomes mais longos (CX-000138, "Polo Masculino Piquet Azul-Marinho · XGG") e a CX-000142 em duas etiquetas completas, com "etiqueta 1 de 2" ao lado do logo. |
| Folha A4 com volumes | `EtiquetaA4Volumes.dc.html` | Os volumes 19 a 21 do PED-0001, com o 20 em duas etiquetas, cada uma com o pedido, o volume e o código de barras; sem caixa, posição nem valor. |
| Estoque › Etiquetas, as prateleiras | `EtiquetaA4Prateleiras.dc.html` | As etiquetas de posição continuam com 101,6 × 50,8 mm, dez por folha em pé, agora com as linhas de corte impressas; a "Saída" aberta. |

No app (12/11/2026), o que ficou diferente das pranchas: a etiqueta imprime
em Segoe UI, como as outras etiquetas (as pranchas usam o Manrope); a prévia
da tela encolhe para caber na largura, em vez da escala fixa da prancha; e a
tela Estoque › Etiquetas ainda não está na `TELAS_DO_WMS_NA_V3`
(`lib/wms-v3.ts`): o conteúdo segue a `EtiquetaA4Tela.dc.html` (a "Saída",
a contagem e a prévia), mas o visual é o das telas do Estoque fora da v3
(`docs/sistema-visual.md`), sem o fundo, a letra e o botão vermelho da v3.

A prancha "Entrada · lobby" (16/11/2026) é a proposta para a tela de entrada
por módulos no formato que o Leonardo pediu ao ver a tela inicial da Omie:
fundo escuro de página inteira com o visual do login (`auth-visual.jpg`), a
saudação em branco e um bloco colorido por módulo, com o ícone, o nome, a
primeira pendência e o contador do "Precisa de você". O que a tela mostra não
muda; muda a forma. Quem tem um módulo só continua indo direto para ele. As
imagens vêm por caminho relativo de `artifacts/app/public`, então a prancha
abre do repositório, não do canvas. Aprovada pelo Leonardo em 16/11/2026, a
recomendada: a entrada do app segue esta prancha, e `ModEntrada.dc.html`
fica como registro da versão anterior.

| Tela | Arquivo | O que mostra |
|---|---|---|
| Entrada · lobby (computador, celular, variante B e a paleta) | `ModEntradaV2.dc.html` | A recomendada em 1440 × 900; o celular em 390 × 844, com os blocos em duas colunas e o último inteiro; a variante B, sem foto, sobre o fundo claro da v3 com a barra preta de hoje; e a paleta: azul da marca `#0054CE`, âmbar `#B45309`, teal `#0F766E`, verde `#15803D` e framboesa `#BE185D`, todos com texto branco acima de 4,5 : 1, ao lado dos tons dos status da v3, que somem sobre a foto. O violeta fica com o Agent Dute e o vermelho com o contador em alerta, que leva um aro branco. |

Decididas em 16/11/2026, com a aprovação: a cor por módulo é a da
recomendada, o fundo é a foto, e a entrada continua só para quem tem dois ou
mais módulos.

A página "Contagem por caixa" tem canvas próprio (privado,
https://claude.ai/artifact/Jxvp5C3SyMCsWhcQTdzFzb), feito em 17/11/2026 a
partir do diagnóstico da Contagem cíclica
(`docs/plataforma/diagnostico-contagem-ciclica.md`), no dia em que a
recontagem geral das caixas da BTG começou. **A direção foi aprovada pelo
Leonardo em 17/11/2026**, com uma decisão: a segunda contagem é da operação,
fora do sistema, e a tela grava só o número já conferido. Cada parte entra
por PR (`docs/plataforma/diagnostico-contagem-ciclica.md`, seção 6): a folha
e o relatório "Caixas × saldo", só de leitura, estão no código desde
17/11/2026 (PR 615, `/estoque/contagem/folha` e `/estoque/contagem/caixas`,
abertos pela Contagem); a rodada, a prateleira caixa a caixa e o celular,
desde 17/11/2026 (PR 625, `/estoque/contagem/rodada` e
`/estoque/contagem/prateleira`, abertos por "Contagem por caixa" na
Contagem), com a rodada da recontagem geral, fixa, no lugar da coleção da
rodada, que vem depois (sem o cartão "Rodada", o "Anteriores" e "Cadastrar caixa"). As pranchas seguem o shell v3 da
Armazenagem com o menu de quem opera (cliente ativo BTG, Guilherme, Operação
WMS). As fontes são estáticas. A-03 e as caixas CX-000010 a CX-000016 vêm das
pranchas da separação; a rodada, as prateleiras e os números são ilustrativos
e fecham entre as telas no que aparece (43 prateleiras, 203 caixas; A-03 com
7 caixas e 450 un.; a folha, impressa antes da rodada, mostra A-02 com caixas
142 e saldo 139, que a contagem das 08:41 acertou; o relatório da rodada
lista as seis prateleiras que ainda divergem).
O que muda em relação à aba de hoje: a contagem é por caixa, dentro de uma
rodada por prateleira; a tela mostra o esperado de cada caixa (o que entrou
menos o que a separação tirou) e a reserva antes de a pessoa digitar; a
diferença aparece antes de gravar; a segunda contagem é da operação, fora do
sistema, e a tela grava só o número já conferido (decisão do Leonardo em
17/11/2026, ao avaliar as pranchas: a primeira versão tinha o estado "aguarda
2ª contagem", a coluna e a ação, que saíram);
"Caixa vazia", "Item fora da lista" e "Cadastrar caixa" (a caixa sem registro)
têm botão; a prateleira com pedido em separação aparece como "em separação ·
PED-0002" e a com guarda aberta como "guarda aberta", para ficarem para o
fim; a folha impressa sai por rua, na ordem de caminhada, com entrou, saiu,
esperado e reserva por caixa, uma linha "Fora da lista" por prateleira e
caixas × saldo; sem "Custo unitário", sem motivo por contagem e sem legenda.
Os selos usam os pares de status da v3 ("em contagem" com o par de
agendada). O cartão "Rodada" diz quem aprova a diferença (qualquer admin,
decidido em 17/11/2026); o aviso ao cliente (pergunta 4 do diagnóstico) ainda
espera o Leonardo. As pranchas passaram por três revisões
independentes (identidade v3, fluxo da recontagem, acessibilidade) antes de
irem ao canvas. As perguntas e as respostas do Leonardo (17/11/2026) estão
na página do canvas: a rodada pode ser geral, por rua ou por item; qualquer
admin aprova a diferença; a data FIFO da peça achada a mais é a da caixa; a
folha e o relatório entram antes da bancada; o ajuste acima do limite grava
na hora e vai para a revisão do admin, sem ficar pendente; e a peça fora da
lista entra sempre (movida de outra caixa da prateleira quando o SKU tem
saldo nela, ou como entrada na prateleira, com a origem dita, quando não
tem). Refinado nas respostas ao PR 618 (17/11/2026): a peça fora da lista
consome primeiro o saldo da prateleira que nenhuma caixa cobre, depois as
outras caixas da prateleira, e só o resto entra como entrada (a sobra num
item da lista também consome antes esse saldo solto); a data FIFO
da peça a mais é a que o FIFO já dá ao conteúdo da caixa. Por isso a
bancada não diz a origem antes de gravar: a linha fora da lista diz só
"fora da lista", e a origem de cada peça a mais aparece na caixa confirmada,
como a resposta do servidor a devolve ("1 do saldo sem caixa", "2 de
CX-000014", "entrada de 2 em A-03"); as duas pranchas da bancada perderam o
"entrada em A-03" no PR 625.

| Tela | Arquivo | O que mostra |
|---|---|---|
| Armazenagem · Contagem, a rodada por prateleira | `WmsContagemRodada.dc.html` | A rodada com começo, motivo e quem grava; as prateleiras por rua com o estado (contada, em contagem, por contar, "conte depois da entrega"); o relatório "Caixas × saldo" ao lado. O cartão "Caixas × saldo" está no código desde 17/11/2026 como a tela `/estoque/contagem/caixas` (PR 615), inteira, com as contagens do dia; a rodada, desde o PR 625 (`/estoque/contagem/rodada`), como a rodada da recontagem geral (o `round_id` fixo, decisão de 17/11/2026), sem o cartão "Rodada" e o "Anteriores", que entraram na entrada da Contagem (PR 630); desde o PR 631 a rodada é o registro de `count_rounds`, e a tela abre a rodada aberta ou, com `?rodada=<id>`, a concluída, só leitura. |
| Armazenagem · Contagem, a prateleira caixa a caixa | `WmsContagemPrateleira.dc.html` | A-03 com sete caixas: as duas confirmadas em uma linha, com "Contar de novo"; a em contagem, com a diferença antes de gravar e o item fora da lista; as por contar; "Caixa sem registro"; o rodapé com o saldo gravado da prateleira. No código desde o PR 625 (`/estoque/contagem/prateleira?posicao=A-03`), sem "Caixa sem registro", que espera a porta do servidor. |
| Armazenagem · Contagem no celular | `WmsContagemCelular.dc.html` | Uma caixa por vez, campo de 48 px, "Confirmar caixa" como ação principal e as confirmadas em uma linha. No código desde o PR 625, a mesma tela da bancada. |
| Folha de contagem (A4) | `WmsContagemFolha.dc.html` | A Rua A com as caixas por prateleira: entrou, saiu, esperado e reserva, "Contado" em branco, a linha "Fora da lista" e caixas × saldo por prateleira. No código desde 17/11/2026 (PR 615, `/estoque/contagem/folha?rua=A`), com o cabeçalho reduzido a cliente, rodada, prateleiras, impressa em e por quem: os campos da rodada entram com ela. |
| Armazenagem · Contagem, a entrada (em andamento) | `contagem-entrada/01-em-andamento.png` | Abrir a Contagem mostra as contagens, não as prateleiras: "Em andamento" com o cartão da recontagem geral, "Continuar" para a bancada e "Ver prateleiras" para a Contagem por caixa; "Anteriores" com a linha do inventário de abertura (quando, quem, lançamentos e unidades). Render dos componentes reais, aprovado pelo Leonardo em 18/11/2026. No código desde 18/11/2026 (`/wms/contagem`, na v3); a tela de hoje, com as abas da abertura e da cíclica, passou para `/wms/contagem/abertura`. |
| Armazenagem · Contagem, a entrada sem contagem em andamento | `contagem-entrada/02-iniciar-contagem.png` | "Iniciar contagem" no cabeçalho e "Anteriores" com a recontagem geral concluída e a abertura. Aprovado em 18/11/2026. No código desde 19/11/2026 (PR 631): `count_rounds`, `startCountRound` e `completeCountRound` no WMS, o diálogo do alcance (geral, por rua, por item) no "Iniciar contagem" e "Concluir contagem" no cartão; "Ver" abre a Contagem por caixa da rodada concluída, só leitura. |
| Armazenagem · Contagem, a rodada nova em andamento (emulador) | `contagem-entrada/03-rodada-nova-em-andamento.png` | Foto da tela real no emulador, 19/11/2026 (PR 631): "Contagem geral · 19/11/2026" iniciada pelo diálogo, com a A-01 contada pela bancada (1 de 4 prateleiras, 2 de 5 caixas, 1 com diferença, −2 un.), "Continuar A-02", "Ver prateleiras" e "Concluir contagem"; em "Anteriores", a recontagem geral de 17/11, que virou documento ao concluir. |
| Armazenagem · Contagem, as anteriores com as rodadas (emulador) | `contagem-entrada/04-anteriores-com-as-rodadas.png` | Foto da tela real no emulador, 19/11/2026 (PR 631): sem rodada aberta, "Iniciar contagem" no cabeçalho e "Anteriores" com a contagem geral de 19/11 concluída (período, quem, os números e "Ver"), a recontagem geral de 17/11 e a abertura. |

### Armazenagem · Mover caixa (19/11/2026)

Uma caixa por vez, de uma prateleira para outra, depois da recontagem geral
da BTG. Render dos componentes reais com dados de exemplo, aprovado pelo
Leonardo em 19/11/2026, com as decisões do mesmo dia: movem a coordenação e
quem opera; o sistema sugere a prateleira com o mesmo produto e depois a mais
vazia, e a pessoa pode trocar à mão; o "Mover" fica no Mapa e abre uma página
v3 de uma caixa. Desenho em
`docs/superpowers/specs/2026-11-19-mover-caixa-design.md`.

| Tela | Arquivo | O que mostra |
|---|---|---|
| Estoque › Mapa com o Mover | `mover-caixa/01-mapa.png` | O Mapa de hoje (fora da v3) com "Mover caixa" no cabeçalho e, na ficha da prateleira, "Etiqueta" e "Mover" no rodapé do cartão de cada caixa (os botões novos com contorno). |
| Mover caixa · a sugestão | `mover-caixa/02-sugestao.png` | `/estoque/mapa/mover?caixa=CX-000121`: o campo "Caixa", o cartão da caixa (situação, "em A-01", unidades, itens com o código do cliente, origem, data e medidas) e "Mover para" com a sugestão B-09, o motivo, a frente livre, os selos e "Mover para B-09". |
| Mover caixa · escolher à mão | `mover-caixa/03-escolher.png` | "Escolher prateleira": as prateleiras onde a caixa cabe, as com o mesmo produto primeiro e depois as mais vazias, "Ver as 31 prateleiras", "Não cabe: …" e "Mover para C-02". |
| Mover caixa · movida | `mover-caixa/04-movida.png` | "CX-000121 em B-09", de onde saiu, unidades, hora e quem, "Imprimir etiqueta" e "Mover outra caixa"; "Etiquetas para trocar · 3" no cabeçalho com as caixas movidas sem etiqueta nova. |
| Mover caixa · a recusa | `mover-caixa/05-recusa.png` | A frase do servidor no lugar do "Mover para": o item reservado na prateleira de origem para um pedido. |
| Mover caixa no celular | `mover-caixa/06-celular.png` | Abrir pelo código da caixa, a sugestão, a escolha à mão e a caixa movida, com o botão de 48 px. |
| O Mapa depois, no emulador | `mover-caixa/07-mapa-depois.png` | A tela de verdade contra o emulador (19/11/2026), depois de mover três caixas: a CX-000121 de A-01 para B-09 pela sugestão, e a CX-000140 e a CX-000141 de A-02 para C-02. Mostra "Mover caixa" no cabeçalho e, na ficha da B-09, as duas caixas com "Etiqueta" e "Mover" no rodapé. |
| A caixa movida, no emulador | `mover-caixa/08-movida-emulador.png` | A tela de verdade contra o emulador: "CX-000141 em C-02", de onde saiu, as unidades, a hora e quem moveu, com "Etiquetas para trocar · 2" no topo (as caixas movidas ainda sem etiqueta nova). |

### Armazenagem · Quem fez e por quê na ficha e no Histórico (28/11/2026)

A ficha do item e o Histórico do Estoque liam o `responsavel` do razão de
antes das Functions, que nenhuma Function grava, e não diziam o motivo.
Passaram a ler o `actor` e os vínculos do movimento pela mesma regra de
Relatórios › Movimentações (`quemFezOMovimento` e `motivoDoMovimento`, em
`artifacts/app/src/lib/reports.ts`). Render dos componentes reais com dados
de exemplo; entra na `main` com o OK do Leonardo.

| Tela | Arquivo | O que mostra |
|---|---|---|
| Estoque › Itens, a ficha do item | `estoque-quem-e-motivo/01-ficha.png` | Os "Últimos movimentos" com o tipo e o motivo ("Pedido PED-0043", "Ajuste: Achado na conferência", "Guarda RECEBIMENTO → B-02"), quem fez e quando; a mudança de prateleira só com o rótulo, sem caixa nem prateleira. |
| Estoque › Histórico | `estoque-quem-e-motivo/02-historico.png` | As colunas "Motivo" e "Operador" no fim da tabela, com o pedido, a mudança de prateleira com as prateleiras, o ajuste, a contagem, a guarda e o recebimento. |
| Estoque › Histórico no celular | `estoque-quem-e-motivo/03-historico-celular.png` | O motivo e quem fez na linha de detalhes de cada cartão. |

## Regras da v3

- Menu lateral preto `#161616` com logo branco; item ativo com marcador
  vermelho. Desde 23/10/2026 cada módulo tem o próprio shell (Armazenagem,
  Comercial, Operação): o menu lista o Início e as telas daquele módulo, o
  nome do módulo no topo da barra é o seletor para trocar de módulo e o logo
  leva à entrada por cards. As telas anteriores, com os seis módulos num menu
  só, valem pelo conteúdo, não pelo menu.
- Conteúdo `#F5F5F3`, cartões brancos com borda `#E5E5E1` e raio 12.
- Vermelho da marca `#E71C23` (hover `#AD0015`) só na ação principal da tela, uma
  por tela, e em alertas. No app ele é o token `--v3-marca` (igual nos dois temas) e,
  no claro, o `--primary` dentro de `.v3`. Links no azul da marca `#0054CE`.
- Fonte Manrope.
- Status (fundo/texto): agendada `#ECE6FA`/`#5B21B6`, em execução
  `#FDF0D5`/`#8A4B00`, concluída `#DDF5E4`/`#14602F`, faturada `#D5F2EF`/`#0E5F58`,
  paga `#E7E7E3`/`#3F403F`, atrasada `#FBE3E4`/`#8E1016`.
- TV da sala em modo escuro, fundo `#0E0E10`. Agent Dute em violeta
  (`#C9B8FB`/`#5B3FC4`).
- Celular: cabeçalho preto e barra inferior com quatro itens.
- Cor por módulo só na entrada (`ModEntradaV2.dc.html`, 16/11/2026): azul da
  marca `#0054CE` na Armazenagem, âmbar `#B45309` na Operação, teal `#0F766E`
  no Comercial, verde `#15803D` no Financeiro e framboesa `#BE185D` no RH, os
  tokens `--modulo-*` de `index.css`. O violeta continua do Agent Dute.
- Sem legendas: só rótulos, dados e ações. Explicação vai para manual em `docs/`.
- Operação e campo nunca veem valores.

A página "Eventos · do portal ao histórico" tem canvas próprio (privado,
https://claude.ai/artifact/H1S2s47XbVPUxvyuxXJ7NQ): a proposta de 24/11/2026,
depois do primeiro evento da BTG no portal (B2B Conference Necton, 28 e
29/01/2027, Hotel Unique), que o "Salvar como evento" do carrinho recusou pelo
limite de 300 caracteres das observações. O Leonardo decidiu em 24/11/2026: o
"Novo evento" nasce na tela Eventos, não no carrinho; o evento é o registro
completo de cada edição (endereço, layout, itens, horários, o que foi, o que
voltou, fotos e preço fechado), para a história do ano seguinte; o Guilherme,
operador WMS, registra tudo pela Armazenagem, e o cliente abre, envia e lê.
Prancha aprovada pelo Leonardo em 25/11/2026. As partes 1 a 11 entraram na
`main` pelos PRs 645, 647, 651, 652, 656, 657, 658, 659, 660, 661 e 662 e
estão em homologação. A parte 12 retirou os modelos antigos ali pelo PR 663.
A parte 13 acrescenta “Adotar pedido” à agenda, o vínculo com Devoluções na
ficha e “Pedido adotado” no histórico do portal. O registro operacional está
no [roteiro da Necton](../plataforma/eventos-necton-2027.md).
As edições entraram em produção em 03/12/2026, na publicação única do
commit `05b8adf9`. [Registro da publicação](../deploy-functions-manual.md#publicação-dos-eventos-em-03122026)
As telas do
portal seguem o visual do WMS, como o Estoque do portal; as da Armazenagem, o
shell v3. As premissas e as três perguntas para decidir (o preço e quem vê
valores, a edição sem a Operação, quem fotografa) estão na nota do canvas.
Ajuste de 25/11/2026, pedido do Leonardo: com 100 itens e 2.000 peças, escolher
item a item dentro do evento não funciona, e a lista não cabe na tela. A escolha
passa a ser no Estoque, no modo "montando o evento", com foto, tamanhos e
saldo; o evento guarda só o resumo e abre a lista inteira em "Ver os N itens";
toda lista longa (no evento, na edição registrada e no retorno da Armazenagem)
mostra poucas linhas, com busca, filtro e "Ver mais".
A seção dos horários do Novo evento chama-se "Cronograma", a palavra do mercado
de eventos (25/11). O desenho aprovado é a spec
`docs/superpowers/specs/2026-11-26-eventos-design.md` (aprovada em 26/11/2026), que
vem antes do plano e de qualquer código; o plano é
`docs/superpowers/plans/2026-11-26-eventos.md` (o índice, com o detalhe de cada
parte em `…-eventos-parte-NN.md`).

| Tela | Arquivo | O que mostra |
|---|---|---|
| Fluxo do evento · quem faz o quê | `EventosFluxo.dc.html` | As sete etapas (rascunho, enviado, confirmado, separado, no evento, retornado, fechado), quem faz cada uma e o que fica registrado; o que já existe (pedido, romaneio, retorno, comprovante, fatura) e o que é novo. Fluxo completo em 02/12/2026 (PRs 645, 647, 657, 658, 659, 660 e 661). |
| Portal · Eventos | `EventosPortalLista.dc.html` | "Novo evento" no topo; um cartão por evento com a etapa da edição, o local, os horários, os itens, as edições de cada ano e "Nova edição a partir de 2026". Lista em 28/11/2026 (PR 652) e nova edição em 02/12/2026 (PR 662). |
| Portal · Novo evento | `EventosPortalNovo.dc.html` | O plano da edição: o evento (ou a edição de um que existe); onde (local, endereço, contato, layout anexo); o cronograma (coleta no cliente, entrega, montagem, evento, desmontagem, retorno, entrega de volta); o que vai do estoque Dutelog só como resumo (100 itens · 2.000 peças, cinco famílias e "Ver os 100 itens", com "Escolher no Estoque"); a coleta no cliente (quantidade, valor declarado, planilha); observações; "Salvar rascunho" e "Enviar para a Dutelog". Formulário em 28/11/2026 (PR 652) e envio com pedido em 30/11/2026 (PR 657). |
| Portal · Estoque, montando o evento | `EventosPortalEstoque.dc.html` | O Estoque de sempre, com foto, tamanhos e saldo, no modo "montando o evento": a faixa com o evento e o total, "Adicionar ao evento" e "Alterar no evento" nos cartões, o filtro "No evento", e o painel "Itens do evento" com busca, poucas linhas, "Ver os 100 itens" e "Voltar ao evento". No código desde 30/11/2026 (PR 656). |
| Portal · os itens do evento | `EventosPortalItens.dc.html` | A lista inteira num diálogo: busca, filtro por tipo, uma linha por família com a quantidade de cada tamanho, "Mostrando 16 de 100 · Ver mais 30", "Escolher mais no Estoque" e "Pronto". No código desde 28/11/2026 (PR 652). |
| Portal · a edição registrada | `EventosPortalEvento.dc.html` | A edição fechada como o cliente a lê: o que foi e o que voltou (busca, "Com diferença" e "Ver os 100 itens"), o preço fechado, as fotos por momento, o que aconteceu com o previsto e o feito, os documentos, as edições e "Nova edição a partir desta". No código desde 02/12/2026 (PR 662). |
| Armazenagem · Eventos | `EventosWmsLista.dc.html` | A agenda da Armazenagem: para confirmar, próximos, em andamento e para fechar, com o "separar até" de cada edição. Agenda desde 01/12/2026 (PR 658), com preço e fechamento em 02/12/2026 (PR 661). |
| Armazenagem · Evento, o Guilherme registra | `EventosWmsFicha.dc.html` | A ficha da edição no evento: cada momento com o previsto e o feito, "Registrar fim", o retorno ao estoque com o que voltou e a avaria por item (busca, "Com diferença", "Os outros 96 voltaram iguais" e "Ver mais"), o preço fechado, as fotos, os documentos, a equipe e o histórico. Ficha desde 01/12/2026 (PR 659), com retorno e preço em 02/12/2026 (PRs 660 e 661). |
| Portal · Novo evento, a falta de saldo no formulário | `eventos-portal-novo/01-falta-de-saldo-no-formulario.png` | A linha "Falta saldo em N itens: …" sob "O que vai · do estoque Dutelog", com o nome e o tamanho de cada item, o que vai no evento e o disponível (as três primeiras faltas). Render da tela real com dados sintéticos, aprovado pelo Leonardo em 28/11/2026 ("Pode ficar assim"). No código desde a parte 4 dos Eventos (PR 652). |
| Portal · os itens do evento, a falta de saldo | `eventos-portal-novo/02-falta-de-saldo-nos-itens.png` | A mesma linha sob o resumo do diálogo "Itens do evento", e o campo do tamanho que falta marcado (`aria-invalid`). Aprovado com a anterior em 28/11/2026. |
| Portal · Novo evento, o cronograma numa janela de 1280 px | `eventos-portal-novo/03-cronograma-1280.png` | Com o menu do portal e o resumo ao lado, a seção é estreita: quatro colunas (Momento, Data, Hora, Até) e a Observação na linha de baixo, sob Data, Hora e Até, com "Observação" no campo vazio. A grade segue a largura da seção, não a da janela: de 31rem a 48rem assim, a partir de 48rem as cinco colunas da prancha, abaixo a grade do celular; a Observação fica com 356 px de 1024 a 1536 px de janela. Render da tela real com dados sintéticos, recortado na área do conteúdo (o menu, de 292 px, fica fora). O layout foi aprovado pelo Leonardo em 28/11/2026 ("Aprovar"), nas fotos do emulador. No código desde a parte 4 dos Eventos (PR 652). |
| Portal · Novo evento, o cronograma numa janela de 1920 px | `eventos-portal-novo/04-cronograma-1920.png` | Com 48rem ou mais de seção, as cinco colunas da prancha, com "Observação" no cabeçalho e o campo vazio sem o texto. Aprovado com a anterior em 28/11/2026. |
| Portal · Estoque, montando o evento, numa janela de 1440 px | `eventos-portal-estoque/01-modo-1440.png` | A faixa com o evento e o total. Nos cartões, o contador fica em cima do "Adicionar ao evento" ou do "Alterar no evento" (a prancha os põe lado a lado), com o "No evento · N". O número do "Itens do evento" do cabeçalho tem borda no lugar do véu da prancha, que dava 4,03:1. A coluna "Itens do evento" tem a linha da falta, e o nome de cada linha corta antes do tamanho ("Pufe Redon… · M"); ela corta embaixo antes de rolar. Render da tela real com dados sintéticos, recortado na área do conteúdo (o menu, de 292 px, fica fora). Aprovado pelo Leonardo em 30/11/2026 ("Aprovar"). No código desde a parte 5 dos Eventos (PR 656). |
| Portal · Estoque, montando o evento, numa janela de 1366 px | `eventos-portal-estoque/02-modo-1366.png` | A coluna mostra quatro das seis linhas antes de rolar. O "Voltar ao evento" dela fica abaixo da dobra; o da faixa fica à vista. Aprovado com a anterior em 30/11/2026. |
| Portal · Estoque, a Lista montando o evento | `eventos-portal-estoque/03-lista-1366.png` | Na Lista, sem a coluna lateral: o painel abre na gaveta. Na célula "Evento", o contador fica em cima da ação. A tabela cabe em 1366 px, também com a barra de rolagem do Windows e um código XGG. Aprovado com a anterior em 30/11/2026. |
| Portal · Estoque, a Lista com um item sem saldo fora do evento | `eventos-portal-estoque/04-lista-zerado-1366.png` | O "Avisar reposição" fica em cima do "Arquivar", na largura da pilha. Aprovado com a anterior em 30/11/2026. |
| Portal · Estoque, o detalhe de um item do evento | `eventos-portal-estoque/05-detalhe-1440.png` | O "No evento" no lugar do "No pedido". O "Alterar no evento" fica ativo, como na prancha; o toque com o mesmo número não grava. Aprovado com a anterior em 30/11/2026. |
| Portal · Estoque, a gaveta "Itens do evento" gravando | `eventos-portal-estoque/06-gaveta-gravando-1024.png` | Abaixo do xl, com a gravação do painel a caminho: a linha "Gravando no evento…" no rodapé, em cima do "Voltar ao evento", e o X esmaecido. Aprovado com a anterior em 30/11/2026. |
| Portal · Estoque, montando o evento, no celular | `eventos-portal-estoque/07-celular-390.png` | A faixa e a barra de baixo "Evento · 100 itens · 2.000 peças", que abre o painel. Aprovado com a anterior em 30/11/2026. |
| Armazenagem · Eventos, a agenda numa janela de 1440 px | `eventos-wms-agenda/01-agenda-1440.png` | O filtro Próximos: "Para confirmar" com a edição enviada ("Separar até" na proposta e "Confirmar") e "Próximos" com a confirmada e o rascunho do cliente. Os grupos sem a frase de legenda, o filtro com as contagens e a busca. Até a parte 8, "Ver pedido" no lugar de "Abrir". Render da tela real com dados sintéticos (parte 7 dos Eventos). Aprovado pelo Leonardo em 01/12/2026. |
| Armazenagem · Eventos, a agenda numa janela de 1366 px | `eventos-wms-agenda/02-agenda-1366.png` | A mesma tela, sem rolar. Aprovado pelo Leonardo em 01/12/2026, com a anterior. |
| Armazenagem · Eventos, Em andamento | `eventos-wms-agenda/03-em-andamento-1440.png` | A edição no evento com o começo registrado ("Evento começou") e a sem ele ("Entregue no local", até a parte 8). Aprovado pelo Leonardo em 01/12/2026, com a anterior. |
| Armazenagem · Eventos, Para fechar | `eventos-wms-agenda/04-para-fechar-1440.png` | A edição retornada, "Retornou" e "voltaram". Aprovado pelo Leonardo em 01/12/2026, com a anterior. |
| Armazenagem · Eventos, o diálogo Confirmar a edição | `eventos-wms-agenda/05-confirmar-1440.png` | O "Separar até" começa na véspera da entrega no local. Aprovado pelo Leonardo em 01/12/2026, com a anterior. |
| Armazenagem · Eventos, Fechados | `eventos-wms-agenda/06-fechados-1440.png` | A cancelada sem "Ver pedido" e as colunas alinhadas na linha sem ação. Aprovado pelo Leonardo em 01/12/2026, com a anterior. |
| Armazenagem · Eventos, no celular | `eventos-wms-agenda/07-celular-390.png` | As linhas empilhadas e o filtro em duas linhas. Aprovado pelo Leonardo em 01/12/2026, com a anterior. |
| Armazenagem · Eventos, o Mais do celular | `eventos-wms-agenda/08-celular-mais-390.png` | Eventos fica no Mais, e a barra não muda. Aprovado pelo Leonardo em 01/12/2026, com a anterior. |
| Armazenagem · Início, o evento para confirmar | `eventos-wms-agenda/09-inicio-1440.png` | "1 evento para confirmar" no Precisa de você e "Eventos 1" no menu. Aprovado pelo Leonardo em 01/12/2026, com a anterior. |
| Armazenagem · Eventos, lendo | `eventos-wms-agenda/10-carregando-1440.png` | O título, o filtro com os blocos e "Carregando as edições…" (carregamento v2). Aprovado pelo Leonardo em 01/12/2026, com a anterior. |
| Armazenagem · Eventos, a falha | `eventos-wms-agenda/11-falha-1440.png` | "Não foi possível carregar as edições." e "Tentar de novo", com o "—" nas contagens. Aprovado pelo Leonardo em 01/12/2026, com a anterior. |
| Armazenagem · Evento, a ficha no evento (1440 px) | `eventos-wms-ficha/01-ficha-no-evento-1440.png` | A edição momento a momento, com o previsto e o feito, o momento em curso com o marcador vermelho, as fotos mais recentes, os documentos, a equipe, o onde e o histórico. Sem o retorno e o preço (partes 9 e 10). Render da tela real com dados sintéticos (parte 8 dos Eventos). Aprovado pelo Leonardo em 01/12/2026. |
| Armazenagem · Evento, a ficha no evento (1366 px) | `eventos-wms-ficha/02-ficha-no-evento-1366.png` | Aprovado pelo Leonardo em 01/12/2026, com a anterior. |
| Armazenagem · Evento, a ficha do rascunho | `eventos-wms-ficha/03-ficha-rascunho-1440.png` | Só os dados e Anexar. Aprovado pelo Leonardo em 01/12/2026, com a anterior. |
| Armazenagem · Evento, a ficha enviada | `eventos-wms-ficha/04-ficha-enviado-1440.png` | Anexar e os Editar do previsto e de Onde. Aprovado pelo Leonardo em 01/12/2026, com a anterior. |
| Armazenagem · Evento, registrar o momento | `eventos-wms-ficha/05-registrar-1440.png` | Aprovado pelo Leonardo em 01/12/2026, com a anterior. |
| Armazenagem · Evento, registrar a entrega | `eventos-wms-ficha/06-entrega-1440.png` | Quem levou, a placa e quem recebeu: a remessa sai e chega pela ficha. Aprovado pelo Leonardo em 01/12/2026, com a anterior. |
| Armazenagem · Evento, retirar a foto | `eventos-wms-ficha/07-retirar-foto-1440.png` | Só a coordenação retira. Aprovado pelo Leonardo em 01/12/2026, com a anterior. |
| Armazenagem · Evento, a ficha para quem opera | `eventos-wms-ficha/08-ficha-wms-1440.png` | Sem a lixeira nas fotos. Aprovado pelo Leonardo em 01/12/2026, com a anterior. |
| Armazenagem · Evento, a ficha no celular | `eventos-wms-ficha/09-celular-390.png` | Aprovado pelo Leonardo em 01/12/2026, com a anterior. |
| Armazenagem · Evento, lendo | `eventos-wms-ficha/10-carregando-1440.png` | Aprovado pelo Leonardo em 01/12/2026, com a anterior. |
| Armazenagem · Evento, a falha | `eventos-wms-ficha/11-falha-1440.png` | Aprovado pelo Leonardo em 01/12/2026, com a anterior. |
| Armazenagem · Eventos, a agenda com o link da ficha | `eventos-wms-ficha/12-agenda-1440.png` | Abrir em cada linha. Aprovado pelo Leonardo em 01/12/2026, com a anterior. |
| Armazenagem · Eventos, Em andamento com Registrar | `eventos-wms-ficha/12b-agenda-em-andamento-1440.png` | Aprovado pelo Leonardo em 01/12/2026, com a anterior. |
| Armazenagem · Eventos, Para fechar com Fechar edição | `eventos-wms-ficha/12c-agenda-para-fechar-1440.png` | O Fechar edição abre a ficha; o botão é da parte 10. Aprovado pelo Leonardo em 01/12/2026, com a anterior. |
| Armazenagem · Evento, o retorno ao estoque (1440 px) | `eventos-wms-ficha/01-retorno-no-evento-1440.png` | A ficha no evento com o bloco "Registrar o retorno ao estoque" aberto: Chegou em, a busca, os filtros, "Os outros N voltaram iguais", a tabela, a coleta, o rodapé, Fotos do retorno e Confirmar retorno. Render da tela real com dados sintéticos (parte 9 dos Eventos). Aprovado pelo Leonardo em 02/12/2026. |
| Armazenagem · Evento, o retorno ao estoque (1366 px) | `eventos-wms-ficha/02-retorno-no-evento-1366.png` | A tabela cabe sem rolar. Aprovado pelo Leonardo em 02/12/2026, com a anterior. |
| Armazenagem · Evento, o retorno preenchido | `eventos-wms-ficha/03-retorno-preenchido-1440.png` | Voltou, avariadas e observação, a coleta com os distribuídos e a conta do rodapé. Aprovado pelo Leonardo em 02/12/2026, com a anterior. |
| Armazenagem · Evento, o retorno com diferença | `eventos-wms-ficha/04-retorno-filtro-1440.png` | O filtro Com diferença. Aprovado pelo Leonardo em 02/12/2026, com a anterior. |
| Armazenagem · Evento, a edição retornada | `eventos-wms-ficha/05-retornado-1440.png` | O bloco só de leitura "O que voltou ao estoque". Aprovado pelo Leonardo em 02/12/2026, com a anterior. |
| Armazenagem · Evento, o retorno no celular | `eventos-wms-ficha/06-retorno-celular-390.png` | Cada item num cartão, sem rolagem lateral. Aprovado pelo Leonardo em 02/12/2026, com a anterior. |
| Armazenagem · Início, o retorno para registrar | `eventos-wms-ficha/07-inicio-1440.png` | "Retorno do evento para registrar" para quem opera. Aprovado pelo Leonardo em 02/12/2026, com a anterior. |
| Armazenagem · preço e fechamento (parte 10, PR 661) | [Galeria da parte 10](eventos-wms-ficha/parte-10.html) | Quatro capturas em 1440 px com a confirmação e o preço, o bloco “Preço fechado”, o fechamento da edição e a agenda para fechar. |
| Portal · a edição registrada (parte 11, PR 662) | [Galeria da parte 11](eventos-portal-registrado/parte-11.html) | Oito telas em 1440 e 390 px. Ficha, itens e retorno, preço, fotos, romaneio, documentos, nova edição e cancelamento. |
| Portal e Armazenagem · retirada dos modelos antigos (parte 12) | [Galeria da parte 12](eventos-retirada-do-legado/README.md) | Lista de edições, montagem no Estoque, pedido avulso e agenda. Capturas com usuários de teste nos emuladores. |
| Armazenagem e portal · adoção de pedido (parte 13) | [Galeria da parte 13](eventos-adocao/README.md) | Pedido histórico, retorno já recebido em Devoluções e vínculo na ficha do cliente, em computador e celular. |
| Portal · o anel do foco do contador | `eventos-portal-estoque/08-foco-no-contador.png` | O campo do contador com o anel do foco (`ring-2 ring-inset ring-foco`). Vale para todo contador, também na produção; a foto mostra o "Seu pedido" como ele é hoje. Aprovado com a anterior em 30/11/2026. |
| Portal · Estoque, o foco no nome da linha depois do X | `eventos-portal-estoque/09-foco-no-nome-da-linha.png` | Na coluna, depois do X, o foco vai ao nome da linha que ficou no lugar, com o anel do foco. Aprovado com a anterior em 30/11/2026. |
| Portal · Estoque, o 101º item recusado | `eventos-portal-estoque/10-limite-de-100-itens.png` | O botão do cartão fica em erro, e o aviso diz "A edição leva até 100 itens". Nada é gravado. Aprovado com a anterior em 30/11/2026. |

O ajuste manual da fatura (linha avulsa de cobrança, desconto ou crédito no
Fechamento do mês), aprovado em 10/12/2026; só na homologação até o OK do
Leonardo.

| Tela | Arquivo |
|---|---|
| Faturamento · Ajuste manual (Fechamento, diálogo e fatura A4) | `FaturamentoAjusteManual.dc.html` |
