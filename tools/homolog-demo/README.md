# Dados de demonstração de dute-homolog

Em **Actions → seed-homolog → Run workflow**, Davi seleciona a branch `main` e a ação. A opção inicial, `simular`, lista os caminhos do manifesto sem consultar o Firestore. As opções `popular` e `apagar` usam a identidade federada de homologação.

## Pela linha de comando

Na raiz do monorepo, prepare os módulos de domínio com Node 22 e pnpm 9.

```sh
pnpm install --frozen-lockfile
pnpm build:homolog-demo
```

Simule a carga. O plano usa dados sintéticos locais e pode ser consultado sem credenciais.

```sh
GCLOUD_PROJECT=dute-homolog node tools/homolog-demo/semear.mjs --confirmo-homolog
```

O argumento opcional `--dry-run` explicita o comportamento padrão. A variável `GCLOUD_PROJECT` e a confirmação são obrigatórias inclusive na simulação. Para aplicar o plano, use credenciais de aplicação (ADC) com acesso ao Firestore de homologação e acrescente `--aplicar`.

```sh
GCLOUD_PROJECT=dute-homolog pnpm seed:homolog --confirmo-homolog --aplicar
```

Para conferir a limpeza e depois aplicá-la, use os comandos abaixo. O atalho `clean:homolog` chama o mesmo script com `--apagar`.

```sh
GCLOUD_PROJECT=dute-homolog pnpm clean:homolog --confirmo-homolog
GCLOUD_PROJECT=dute-homolog pnpm clean:homolog --confirmo-homolog --aplicar
```

## O que conferir no app

O cliente fictício `DEMO-IRIS` tem acesso a Armazenagem, Operação e Financeiro. O Comercial também exibe dois prospects fictícios.

| Demanda | O que conferir                                                                                                                                     |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `05001` | Proposta fechada, em `para_planejar`, com saldo para planejar.                                                                                     |
| `05002` | A OS agendada usa o escopo fechado da RV0. Um aditivo em rascunho (RV1) mantém a oportunidade em `em_montagem`. Há também OS aberta e em execução. |
| `05003` | A execução validada aparece em `a_faturar`.                                                                                                        |

Os três colaboradores (motorista, ajudante e montador) aparecem no cadastro compartilhado da Operação e do RH. O Financeiro tem duas faturas manuais da série `DEMO`, vinculadas às competências de armazenagem de outubro e novembro de 2026. O registro dessas faturas dispensa a Omie. Em Eventos, o rascunho `DEMO-Mostra Boreal` prevê oito peças do estoque do cliente e mantém a reserva em zero.

Os nomes usam `DEMO-`. As fichas que exigem chaves numéricas ou derivadas recebem IDs estáveis no formato do módulo. As demandas ficam abaixo do primeiro número emitido pelo contador. Cada documento recebe o marcador `demoSeed = "DEMO-seed-homolog"`.

A carga e a limpeza conferem os caminhos do manifesto em uma única transação. Repetir a carga cria apenas os documentos ausentes. A limpeza só apaga documentos do manifesto com o marcador deste seed. Se um caminho pertencer a outro registro, a transação inteira é interrompida.

## Testes locais

`pnpm test:seed-homolog` compila os domínios e testa as travas, o plano e os vínculos entre os módulos. Com Firebase CLI e Java 21 disponíveis, `pnpm test:homolog-demo:emulador` executa o ciclo de carga e limpeza e testa colisões no Firestore local, no projeto isolado `demo-seed-homolog`.
