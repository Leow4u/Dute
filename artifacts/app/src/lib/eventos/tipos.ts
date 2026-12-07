import type { OrigemDoFeito, StatusDaEdicao, TipoDeMomento } from "@workspace/dominio";

/**
 * Os tipos da edição do evento no app (docs/superpowers/specs/2026-11-26-eventos-design.md,
 * "A edição, campo a campo"): o espelho das entradas e da leitura de
 * functions/wms/src/domain/eventos/edicao.ts. As telas das partes seguintes
 * importam daqui, sem cópia.
 */

export type { StatusDaEdicao, TipoDeMomento } from "@workspace/dominio";

/** Um momento do cronograma como a tela o manda: o `id` só no momento já gravado (o patch funde por ele). */
export type MomentoPrevisto = {
  id?: string;
  tipo: TipoDeMomento;
  /** Só no tipo outro. */
  rotulo?: string | null;
  /** AAAA-MM-DD */
  data: string;
  /** HH:MM; pode ir vazia no rascunho (decisão 12 da spec): a da entrega no local é exigida no envio. */
  hora?: string | null;
  ate?: string | null;
  local?: string | null;
  observacao?: string | null;
};

export type ItemDaEdicao = {
  sku_code: string;
  client_item_code?: string | null;
  product_name: string;
  /** O servidor copia de client_inventory; o que vai aqui só vale sem o campo lá. */
  size?: string | null;
  category?: string | null;
  quantity: number;
};

/** A coleta no cliente: quantidade 0 é sem coleta. O valor declarado vai ao documento de preço, nunca à edição. */
export type Coleta = {
  onde?: string | null;
  quantidade: number;
  valor_declarado_cents?: number | null;
};

export type Onde = {
  local?: string | null;
  endereco?: string | null;
  contato?: { nome?: string | null; telefone?: string | null } | null;
};

/** O conteúdo de um patch: o campo presente troca o gravado inteiro; o ausente fica. */
export type ConteudoDaEdicao = {
  label?: string | null;
  onde?: Onde | null;
  cronograma?: MomentoPrevisto[];
  itens?: ItemDaEdicao[];
  coleta?: Coleta | null;
  observacoes?: string | null;
  /** Só a coordenação, de confirmado a separado. */
  separar_ate?: string | null;
  /** O nome e a descrição da capa, mudados depois do nascimento. */
  evento?: { name?: string; description?: string | null };
};

/** A criação: um evento existente (`event_id`) ou um novo, pelo nome. */
export type CriarEdicao = {
  idempotency_key: string;
  customer_code?: string;
  event_id?: string | null;
  name?: string | null;
  description?: string | null;
  origem_edicao_id?: string | null;
  patch?: ConteudoDaEdicao;
};

export type PatchDaEdicao = { id: string; expected_edicao: number; customer_code?: string; patch: ConteudoDaEdicao };

export type EnviarEdicao = { id: string; expected_edicao: number; idempotency_key: string; customer_code?: string };

export type CancelarEdicao = { id: string; idempotency_key: string; motivo?: string | null; customer_code?: string };

export type ArquivarEvento = { event_id: string; idempotency_key: string; customer_code?: string };

export type ActorRef = { uid: string; name: string | null; role: string };

export type FeitoDoMomentoView = {
  inicio: string;
  fim: string | null;
  observacao: string | null;
  origem: OrigemDoFeito;
  registrado_por: ActorRef | null;
  registrado_em: string | null;
  corrigido_em: string | null;
};

export type MomentoView = {
  id: string;
  tipo: TipoDeMomento;
  rotulo: string | null;
  /** `hora` null quando a pessoa não a deu; a da entrega no local é exigida no envio. */
  previsto: { data: string; hora: string | null; ate: string | null; local: string | null; observacao: string | null };
  feito: FeitoDoMomentoView | null;
};

export type ItemView = {
  sku_code: string;
  client_item_code: string | null;
  product_name: string;
  size: string | null;
  category: string | null;
  quantity: number;
  foi: number | null;
  voltou: number | null;
  avariadas: number | null;
  nao_voltaram: number | null;
  observacao: string | null;
};

export type DocumentoView = {
  id: string;
  caminho: string;
  nome: string;
  tipo: string;
  tamanho: number;
  origem: "cliente" | "dutelog";
  momento_id: string | null;
  registrado_por: ActorRef | null;
  registrado_em: string | null;
};

export type FotoView = {
  id: string;
  caminho: string;
  momento_id: string | null;
  legenda: string | null;
  instante: string | null;
  registrado_por: ActorRef | null;
  registrado_em: string | null;
};

export type VolumeView = {
  numero: number;
  unidades: number;
  peso_kg: number | null;
  itens: Array<{ client_item_code: string | null; product_name: string; size: string | null; quantidade: number }>;
};

export type PedidoView = {
  adotado_em?: string | null;
  adotado_por?: ActorRef | null;
  request_id: string | null;
  request_number: string | null;
  order_id: string | null;
  order_number: string | null;
  separado_em: string | null;
  lacre: string | null;
  volumes_total: number | null;
  volumes: VolumeView[];
  entregue_em: string | null;
  entregue_por: ActorRef | null;
  comprovante: string | null;
  cancelado_em: string | null;
};

export type RetornoView = {
  chegou_em: string | null;
  registrado_por: ActorRef | null;
  registrado_em: string | null;
  observacao: string | null;
  return_id: string | null;
  sem_estoque?: boolean;
};

/** A edição como o servidor a devolve: os carimbos em ISO e o ausente em null. */
export type EdicaoView = {
  id: string;
  customer_code: string;
  event_id: string;
  event_name: string;
  label: string | null;
  status: StatusDaEdicao;
  edicao: number;
  origem_edicao_id: string | null;
  onde: { local: string | null; endereco: string | null; contato: { nome: string | null; telefone: string | null } };
  cronograma: MomentoView[];
  itens: ItemView[];
  itens_total: number;
  pecas_total: number;
  coleta: { onde: string | null; quantidade: number; voltou: number | null; distribuidos: number | null };
  observacoes: string | null;
  observacoes_dutelog: string | null;
  documentos: DocumentoView[];
  fotos: FotoView[];
  equipe: { estoquistas: string | null; do_cliente: string | null; veiculo: string | null; contato_no_local: string | null };
  /** Na raiz, nunca em `pedido`. */
  separar_ate: string | null;
  pedido: PedidoView | null;
  retorno: RetornoView | null;
  enviada_em: string | null;
  confirmada_em: string | null;
  fechada_em: string | null;
  cancelada_em: string | null;
  cancelada_por: ActorRef | null;
  cancelamento_motivo: string | null;
  created_by: ActorRef | null;
  created_at: string | null;
  updated_by: ActorRef | null;
  updated_at: string | null;
};

export type ResultadoDoSalvar = { id: string; edicao: number; created: boolean; edition: EdicaoView };
export type ResultadoDoEnvio = { id: string; status: "enviado"; request_id: string | null; edition: EdicaoView };
export type ResultadoDoCancelamento = { id: string; resultado: "excluida" | "cancelada" };
export type ResultadoDoArquivamento = { event_id: string; changed: boolean };

// Os arquivos da edição (parte 3): o espelho de functions/wms/src/domain/eventos/arquivos.ts.

export type OrigemDoDocumento = "cliente" | "dutelog";

/** O documento como a callable o grava: o `id` é o nome do arquivo sem a extensão; o tipo e o tamanho vêm do bucket. */
export type DocumentoDaEdicao = {
  id: string;
  caminho: string;
  nome: string;
  tipo: string;
  tamanho: number;
  origem: OrigemDoDocumento;
  momento_id: string | null;
  registrado_por: ActorRef;
  registrado_em: string;
};

/** A foto como a callable a grava: sempre de um momento; o instante é o da entrada ou o do registro. */
export type FotoDaEdicao = {
  id: string;
  caminho: string;
  momento_id: string;
  legenda: string | null;
  instante: string;
  registrado_por: ActorRef;
  registrado_em: string;
};

/** O arquivo já subiu: a callable confere no bucket. O cliente manda o an_, a Dutelog o dc_. */
export type AnexarDocumento = { edition_id: string; customer_code?: string; arquivo: string; nome: string; momento_id?: string; idempotency_key: string };
export type TirarDocumento = { edition_id: string; customer_code?: string; documento_id: string; idempotency_key: string };
/** Só a Dutelog fotografa; `instante` em ISO com fuso. */
export type AnexarFoto = { edition_id: string; arquivo: string; momento_id: string; legenda?: string; instante?: string; idempotency_key: string };

export type ResultadoDoAnexo = { id: string; edicao: number; documento: DocumentoDaEdicao; documentos: number };
export type ResultadoDaRetirada = { id: string; edicao: number; documentos: number };
export type ResultadoDaFoto = { id: string; edicao: number; foto: FotoDaEdicao; fotos: number };
/** Só a coordenação retira a foto anexada por engano (eventos, parte 8); o arquivo fica no bucket. */
export type RetirarFoto = { edition_id: string; foto_id: string; idempotency_key: string };
export type ResultadoDaRetiradaDaFoto = { id: string; edicao: number; fotos: number };

// A confirmação (parte 7): o espelho de functions/wms/src/domain/eventos/confirmacao.ts.

/**
 * Só a coordenação confirma; sem `separar_ate` (ausente ou `null`), o servidor grava o padrão: a véspera da entrega no local ou, sem ela, a do evento.
 * O `preco` só de quem escreve valores (parte 10): o servidor recusa o do interno.
 */
export type ConfirmarEdicao = { id: string; expected_edicao: number; separar_ate?: string | null; return_buffer_days?: number; preco?: Preco; idempotency_key: string };
export type AdotarPedido = { edition_id: string; request_id: string; idempotency_key: string };
type ResumoDeEventoOperacional = { id: string; type: string; severity: string; entity_type?: string; entity_id?: string | number; customer_code?: string };
export type ResultadoDaAdocao = {
  ok: true;
  edition_id: string;
  request_id: string;
  order_id: string | null;
  status: StatusDaEdicao;
  itens: number;
  pecas: number;
  events: ResumoDeEventoOperacional[];
};
/** Com pedido, `order_id` e `order_number` são os do pedido que a aprovação criou; sem pedido, `null`. */
export type ResultadoDaConfirmacao = {
  id: string;
  status: "confirmado";
  separar_ate: string | null;
  order_id: string | null;
  order_number: string | null;
  edition: EdicaoView;
};

// O registro dos momentos e a equipe (parte 8): o espelho de functions/wms/src/domain/eventos/momentos.ts e equipe.ts.

/** O que a ficha leva à entrega do pedido: a remessa sai e chega pela ficha; a hora vem do pedido. */
export type EntregaDoMomento = { quem_levou: string; placa: string; quem_recebeu?: string | null };

/** `inicio` e `fim` em ISO com fuso; a correção leva `corrigir` e a versão lida. A entrega com pedido não leva início nem fim. */
export type RegistrarMomento = {
  edition_id: string;
  momento_id: string;
  inicio?: string | null;
  fim?: string | null;
  observacao?: string | null;
  entrega?: EntregaDoMomento;
  corrigir?: boolean;
  expected_edicao?: number;
  idempotency_key: string;
};

/** Os passos da remessa que esta chamada rodou. */
export type PassosDaEntrega = { dispatched: boolean; delivered: boolean };

/** O `feito` é o do momento como está gravado na edição relida. */
export type ResultadoDoRegistro = {
  id: string;
  momento_id: string;
  status: StatusDaEdicao;
  feito: FeitoDoMomentoView;
  entrega: PassosDaEntrega | null;
  edition: EdicaoView;
};

/** A equipe vai inteira; o texto vazio vira null no servidor. */
export type Equipe = { estoquistas: string | null; do_cliente: string | null; veiculo: string | null; contato_no_local: string | null };

/** Sem `observacoes_dutelog`, ficam como estão; com o texto vazio, apagam. */
export type SalvarEquipe = { edition_id: string; expected_edicao: number; equipe?: Equipe; observacoes_dutelog?: string | null };

export type ResultadoDaEquipe = { id: string; edicao: number; edition: EdicaoView };

/** Uma linha do retorno ao estoque (parte 9): o SKU da edição, o que voltou, as avariadas e a observação da linha. */
export type ItemDoRetorno = {
  sku_code: string;
  client_item_code?: string | null;
  voltou: number;
  avariadas: number;
  observacao?: string | null;
};

/** O retorno da edição no evento: a chegada em ISO, uma linha por item que foi e, com coleta, o que voltou dela. */
export type ReceberRetorno = {
  edition_id: string;
  chegou_em: string;
  itens: ItemDoRetorno[];
  coleta?: { voltou: number };
  sem_estoque?: { return_id: string };
  observacao?: string | null;
  idempotency_key: string;
};

/** A guarda de volta de um SKU: sem destino quando a prateleira de origem não recebe mais guarda. */
export type GuardaDoRetorno = { putaway_task_id: string; sku_code: string; quantity: number; destination: string | null };

export type ResultadoDoRetorno = {
  ok: true;
  edition_id: string;
  status: "retornado";
  return_id: string | null;
  itens: number;
  voltaram: number;
  avariadas: number;
  nao_voltaram: number;
  coleta: { voltou: number; distribuidos: number } | null;
  guardas: GuardaDoRetorno[];
  events: ResumoDeEventoOperacional[];
};

// O preço fechado e o fechamento (parte 10): o espelho de functions/wms/src/domain/eventos/preco.ts e do PrecoSchema de edicao.ts.

/** A proposta que já subiu para valores/: o dc_ em PDF ou imagem e o nome como a pessoa o vê. */
export type Proposta = { arquivo: string; nome: string };

/** O preço fechado em centavos; a observação diz o que ele cobre (o vazio vira null no servidor). Nunca vai à edição. */
export type Preco = { fechado_cents: number; fechado_observacao?: string | null; proposta?: Proposta | null };

/** O "Fechar preço" e o "Alterar" da ficha (owner, admin e financeiro), de confirmado a retornado. */
export type FecharPreco = Preco & { edition_id: string; idempotency_key: string };

/** A coordenação fecha a edição retornada. */
export type FecharEdicao = { edition_id: string; idempotency_key: string };

/** O recibo do preço guarda só ids: `proposta` é o id do documento novo, ou null. */
export type ResultadoDoPreco = { id: string; fechado_cents: number; proposta: string | null };

export type ResultadoDoFechamento = { id: string; status: "fechado"; edicao: number };

/** A proposta em client_event_prices.documentos: o `id` é o arquivo sem a extensão; o tipo e o tamanho vêm do bucket. */
export type DocumentoDoPreco = {
  id: string;
  caminho: string;
  nome: string;
  tipo: string;
  tamanho: number;
  registrado_por: ActorRef;
  registrado_em: string;
};

/** O documento de preço como quem lê valores o lê: os carimbos em ISO e o ausente em null. */
export type PrecoView = {
  valor_declarado_cents: number | null;
  fechado_cents: number | null;
  fechado_observacao: string | null;
  fechado_por: ActorRef | null;
  fechado_em: string | null;
  documentos: DocumentoDoPreco[];
};
