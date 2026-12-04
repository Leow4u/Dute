# Dados de demonstração da homologação

Em **Actions → seed-homolog → Run workflow**, selecione a branch `main` e a ação `popular` ou `apagar`. O workflow usa a identidade federada de homologação e o banco Firestore padrão do projeto `dute-homolog`.

Para executar pela raiz do monorepo, use Node 22, pnpm 9 e credenciais de aplicação (ADC) com acesso ao Firestore de homologação.

```sh
pnpm install --frozen-lockfile
GOOGLE_CLOUD_PROJECT=dute-homolog pnpm seed:homolog
```

Para apagar os documentos da demonstração, execute o comando de limpeza.

```sh
GOOGLE_CLOUD_PROJECT=dute-homolog pnpm clean:homolog
```

## O que aparece no app

| Módulo        | Dados para conferir                                                                                                                                    |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Operação e RH | Demanda `05001` com três OS (aberta, agendada e em execução), dois veículos e dois colaboradores no cadastro compartilhado com o RH.                   |
| Comercial     | Dois prospects e suas oportunidades, uma proposta em rascunho e outra para aprovação.                                                                  |
| Financeiro    | Duas faturas da série `DEMO`, com demandas e revisões para abrir o demonstrativo. A carga grava os títulos diretamente no Firestore e dispensa a Omie. |
| Armazenagem   | Cliente `DEMO-AURORA`, posição `DEMO-01` e 24 unidades do SKU `DEMO-000001` disponíveis em estoque.                                                    |
| Eventos       | Na agenda interna, abra o rascunho `DEMO-Mostra Boreal`. A edição prevê oito peças do estoque desse cliente e mantém a reserva em zero.                |

Todos os documentos recebem `demoSeed = "DEMO-seed-homolog"`. Nomes e títulos exibem o prefixo `DEMO`. As fichas que exigem chaves numéricas ou derivadas usam IDs estáveis no formato do módulo. A numeração das demandas fica abaixo do primeiro número emitido pelo contador.

A carga e a limpeza verificam os caminhos do manifesto em uma única transação. Repetir a carga cria somente os documentos ausentes e preserva edições. Repetir a limpeza após a remoção resulta em zero exclusões. Se um caminho estiver ocupado por um documento sem o marcador deste seed, a operação inteira é interrompida. Documentos criados à parte pela aplicação ficam fora da limpeza.
