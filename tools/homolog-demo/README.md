# Dados de demonstração de dute-homolog

Em **Actions → seed-homolog → Run workflow**, Davi seleciona a branch `main` e a ação. A opção inicial, `simular`, lista os caminhos do manifesto sem consultar o Firestore. As ações `popular`, `usuarios` e `apagar` usam a identidade federada de homologação. Execute `popular` antes de `usuarios`, pois o vínculo de Campo depende do cadastro de Lira.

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

O cliente fictício `DEMO-IRIS` tem acesso a Armazenagem, Operação e Financeiro. O cadastro contém o CNPJ sintético `11.222.333/0001-81`, utilizado na emissão simulada da Omie. A tabela Comercial da Íris, vigente desde 01/12/2026, contém quatro serviços da LPU. O Comercial também exibe dois prospects fictícios.

| Demanda | O que conferir                                                                                                                                     |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `05001` | Proposta fechada, em `para_planejar`, com saldo para planejar.                                                                                     |
| `05002` | A OS agendada usa o escopo fechado da RV0. Um aditivo em rascunho (RV1) mantém a oportunidade em `em_montagem`. Há também OS aberta e em execução. |
| `05003` | A execução validada aparece em `a_faturar`.                                                                                                        |

Os três colaboradores (motorista, ajudante e montador) aparecem no cadastro compartilhado da Operação e do RH. O Financeiro tem duas faturas manuais da série `DEMO`, vinculadas às competências de armazenagem de outubro e novembro de 2026. O registro dessas faturas dispensa a Omie. Em Eventos, o rascunho `DEMO-Mostra Boreal` prevê oito peças do estoque do cliente e mantém a reserva em zero.

Os nomes usam `DEMO-`. As fichas que exigem chaves numéricas ou derivadas recebem IDs estáveis no formato do módulo. As demandas ficam abaixo do primeiro número emitido pelo contador. Cada documento recebe o marcador `demoSeed = "DEMO-seed-homolog"`.

A carga e a limpeza conferem os caminhos do manifesto em uma única transação. Repetir a carga cria os documentos ausentes e corrige o campo fiscal `document` da Íris já marcada como DEMO. As demais edições no cadastro são preservadas. A limpeza só apaga documentos do manifesto com o marcador deste seed. Se um caminho pertencer a outro registro, a transação inteira é interrompida.

## Contas de demonstração

A ação `usuarios` provisiona cinco contas verificadas no Firebase Auth. Os endereços usam `demo.<papel>@dutelog.com.br`, com os papéis `owner`, `interno`, `financeiro`, `campo` e `cliente`. O cliente acessa `DEMO-IRIS`. Campo entra como Lira de Papel e vê as OS DEMO em que está escalada.

Na primeira execução, o runner gera as senhas e guarda o mapa JSON de e-mail para senha no segredo `DEMO_SENHAS` do Secret Manager de `dute-homolog`. A repetição recupera as mesmas credenciais e completa o que faltar no Auth e no Firestore. A limpeza de dados atua sobre o manifesto do Firestore. As contas de login, seus perfis e o segredo têm ciclo de vida separado.

Ao final de `popular` e de `usuarios`, o workflow roda `node tools/homolog-demo/verificar.mjs --projeto dute-homolog --etapa <ação>` com a credencial federada e exige que as verificações da ação passem. Em seguida, executa o diagnóstico geral com `node tools/homolog-demo/verificar.mjs --projeto dute-homolog`. As linhas `FALTA` desse relatório identificam pré-requisitos gerais pendentes, inclusive os que dependem de outro ambiente de execução.

## Testes locais

`pnpm test:seed-homolog` compila os domínios e testa as travas, o plano e os vínculos entre os módulos. Com Firebase CLI e Java 21 disponíveis, `pnpm test:homolog-demo:emulador` testa a carga, a limpeza e o provisionamento de contas no Firestore e no Auth locais, com um cofre em memória, no projeto isolado `demo-seed-homolog`.
