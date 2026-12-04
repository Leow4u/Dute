import { livreParaOCliente } from "../../functions/wms/lib/domain/areas-de-passagem.js";
import { formatSkuCode } from "../../functions/wms/lib/domain/catalog-codes.js";
import { clientProfileProjection } from "../../functions/wms/lib/domain/customer-profile.js";
import {
  ConteudoDaEdicaoSchema,
  problemaParaEnviar,
  viewDaEdicao,
} from "../../functions/wms/lib/domain/eventos/edicao.js";
import { clientScopedInventoryId } from "../../functions/wms/lib/domain/operations.js";
import { normalizePosition } from "../../functions/wms/lib/domain/warehouse-positions.js";
import { iris } from "./comercial-financeiro.mjs";

const cliente = iris.data.customer_code;
const instante = new Date("2026-12-01T12:00:00Z");

function documento(colecao, id, campos) {
  return {
    database: "(default)",
    path: `${colecao}/${id}`,
    data: {
      ...campos,
      id,
      customer_code: cliente,
      created_at: instante,
      updated_at: instante,
    },
  };
}

const perfil = clientProfileProjection(iris.data.id, iris.data, {});
const posicao = normalizePosition({
  aisle: "DEMO",
  shelf: 1,
  sequence: 1,
  length_m: 2,
  depth_m: 1,
  height_m: 1,
  customer_code: cliente,
  status: "active",
});
const sku = formatSkuCode(perfil.sku_prefix, 1);
const codigoDoItem = "DEMO-ESTANDARTE";
const produto = "DEMO-Estandarte de papel";
const categoria = "Cenografia";
const item = {
  sku_code: sku,
  client_item_code: codigoDoItem,
  product_name: produto,
};
const catalogo = {
  cod_cliente: codigoDoItem,
  cod_cliente_key: codigoDoItem,
  produto,
  category: categoria,
  categoria,
  status: "active",
  archived: false,
};
const saldo = {
  ...item,
  location_id: posicao.code,
  qty_on_hand: 24,
  qty_reserved: 0,
};
const disponibilidade = livreParaOCliente([saldo]);

const evento = "DEMO-MOSTRA-BOREAL";
const edicao = "ced_de00000000000001";
const nomeDoEvento = "DEMO-Mostra Boreal";
const conteudo = ConteudoDaEdicaoSchema.parse({
  label: "DEMO-Edição de verão",
  onde: {
    local: "DEMO-Pavilhão das Nuvens",
    endereco: "DEMO-Alameda de Papel, 1",
  },
  cronograma: [
    {
      id: "mo_de000001",
      tipo: "entrega_no_local",
      data: "2027-02-17",
      hora: "08:00",
    },
    { id: "mo_de000002", tipo: "evento", data: "2027-02-18", hora: "10:00" },
    {
      id: "mo_de000003",
      tipo: "retorno_ao_estoque",
      data: "2027-02-19",
      hora: "14:00",
    },
  ],
  itens: [{ ...item, category: categoria, quantity: 8 }],
});
const autor = {
  uid: "DEMO-seed-homolog",
  name: "DEMO-Equipe Íris",
  role: "cliente",
};
const rascunho = viewDaEdicao(edicao, {
  ...conteudo,
  event_id: evento,
  customer_code: cliente,
  event_name: nomeDoEvento,
  status: "rascunho",
  edicao: 1,
  cronograma: conteudo.cronograma.map(({ id, tipo, rotulo, ...previsto }) => ({
    id,
    tipo,
    rotulo,
    previsto,
  })),
  itens_total: conteudo.itens.length,
  pecas_total: conteudo.itens.reduce(
    (total, linha) => total + linha.quantity,
    0,
  ),
  created_by: autor,
  updated_by: autor,
});
// O rascunho passa pelas regras de conteúdo e cronograma, sem enviá-lo nem reservar estoque.
const problema = problemaParaEnviar(rascunho);
if (problema) throw new Error(`Edição DEMO inválida: ${problema}`);

export const armazenagemEventos = [
  documento("client_profiles", iris.data.id, perfil),
  documento("warehouse_positions", posicao.code, posicao),
  documento("products", codigoDoItem, {
    ...catalogo,
    estoque_btg: saldo.qty_on_hand,
    num_skus: 1,
  }),
  documento("skus", sku, {
    ...catalogo,
    sku_code: sku,
    sku_code_key: sku,
    cod_btg: sku,
    estoque_atual: saldo.qty_on_hand,
    estoque_disponivel: disponibilidade.qty_available,
    estoque_reservado: saldo.qty_reserved,
  }),
  documento("stock_balances", `bal_${cliente}__${sku}__${posicao.code}`, {
    ...saldo,
    qty_available: disponibilidade.qty_available,
    status: "available",
  }),
  documento("client_inventory", clientScopedInventoryId(cliente, sku), {
    ...item,
    ...disponibilidade,
    qty_on_hand: saldo.qty_on_hand,
    qty_reserved: saldo.qty_reserved,
    category: categoria,
    status: "active",
    published_at: instante,
  }),
  documento("client_events", evento, {
    name: nomeDoEvento,
    description: null,
    status: "active",
    editions_count: 1,
    last_edition_id: edicao,
    last_edition_label: rascunho.label,
    created_by: autor,
    updated_by: autor,
    archived_at: null,
    archived_by: null,
  }),
  documento("client_event_editions", edicao, rascunho),
  documento("client_event_prices", edicao, {
    edition_id: edicao,
    event_id: evento,
    valor_declarado_cents: null,
    fechado_cents: null,
    fechado_observacao: null,
    fechado_por: null,
    fechado_em: null,
    documentos: [],
  }),
];
