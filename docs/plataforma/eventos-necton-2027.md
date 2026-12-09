# B2B Conference Necton 2027

Em 24/11/2026, a BTG enviou o pedido do evento pelo portal. A edição
histórica permite reunir o que já está registrado nesse pedido e em
Devoluções. A especificação identifica o evento de 28 e 29/01/2027 no Hotel
Unique. Datas de execução, quantidades, volumes e comprovantes vêm dos
registros operacionais. [Decisão 8 do projeto](../superpowers/specs/2026-11-26-eventos-design.md)

## Registro em homologação

| Data | Projeto e banco | Conferência | Resultado |
| --- | --- | --- | --- |
| 03/12/2026 | `dute-homolog`, Firestore `(default)` | Quatro solicitações, dois pedidos, nenhuma edição e nenhuma devolução. O pedido da Necton de 24/11 não apareceu. | Vínculo e retorno reais pendentes. A conferência foi somente de leitura. |

Quando os documentos estiverem disponíveis, registre aqui a data e o
responsável, o número do pedido, a edição, a devolução, o commit publicado
e a conferência dos movimentos. A demonstração nos emuladores usa dados
fictícios. [Capturas da agenda, retorno e portal](../mockups/eventos-adocao/README.md)

## Registro pela operação

1. No portal de Uniformes da BTG, Cristiane confere se já existe a edição
   2027 de **B2B Conference Necton**. Se precisar abri-la, usa **Novo evento**,
   preenche Hotel Unique, endereço, contato e observações e anexa o layout
   disponível. O roteiro prevê sete momentos entre 28/01 e 02/02/2027 e uma
   coleta de 2.190 peças no cliente. Cristiane confere essas previsões com o
   pedido antes de preenchê-las. Envia a edição com os
   itens do estoque em branco para aproveitar o pedido existente. Se houver
   um vínculo prévio, confira o número na ficha antes de prosseguir.
2. Na agenda da Armazenagem, Guilherme abre **Para confirmar** e **Adotar
   pedido**. Confere a solicitação de saída da BTG de 24/11 pelo número e
   pelas quantidades. Depois da adoção, confere na ficha os itens que saíram,
   os volumes, o lacre e a entrega, conforme o estágio real do pedido.
3. Em **Devoluções**, a equipe localiza o recebimento já registrado, confere
   a referência, o cliente, os itens, as quantidades e as avarias. Na ficha
   da edição entregue, abre **Registrar o retorno ao estoque**, marca **Sem
   mexer no estoque**, escolhe essa devolução e informa o que voltou por
   SKU. A chegada conserva a data e a hora do recebimento original. A coleta
   no cliente é conferida separadamente. Ao confirmar, a edição
   passa a **Retornado**. Confira que os saldos e os movimentos do pedido
   continuam os mesmos e que a ficha aponta para o recebimento original.
4. No portal do cliente, abra a edição e confira **Pedido adotado** em
   **O que aconteceu**, o romaneio quando houver volumes e **O que foi e o que
   voltou**. Os momentos, fotos, equipe, preço e fechamento seguem as etapas
   da ficha à medida que a operação tem os respectivos registros.

## Registro em produção

Os Eventos entraram em produção em 03/12/2026. [Registro da publicação](../deploy-functions-manual.md#publicação-dos-eventos-em-03122026)

Na consulta de 06/12/2026, a solicitação da BTG enviada em 24/11 gerou o
**PED-0003 · Evento Necton Conference**, aprovado em 04/12. O pedido
reservava a única unidade do **MAT-014 · Espelho** na posição **A-04**. A
separação estava planejada, com zero unidades separadas, sem volumes e sem
edição vinculada. A consulta preservou o pedido e o estoque.

O vínculo depende da conferência das datas e da edição que deve receber o
pedido e de autorização para a alteração em produção. O registro de um retorno
depende da identificação do recebimento correspondente em Devoluções.
