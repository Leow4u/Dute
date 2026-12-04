// O cadastro publicado aparece no seletor da Armazenagem. O portal e os Eventos
// consultam as projeções do mesmo cliente pelo customer_code.
const cliente = "DEMO-AURORA";
const instante = new Date("2026-12-01T12:00:00Z");
const perfil = {
  customer_code: cliente,
  name: "DEMO-Ateliê Aurora",
  sku_prefix: "DEMO",
  operation_template: "uniformes",
  modules: ["wms"],
  portal_status: "active",
  status: "active",
  archived: false,
};

function documento(colecao, id, campos) {
  return {
    database: "(default)",
    path: `${colecao}/${id}`,
    data: {
      id,
      customer_code: cliente,
      created_at: instante,
      updated_at: instante,
      ...campos,
    },
  };
}

const prateleira = "DEMO-01";
const sku = "DEMO-000001";
const codigoDoItem = "DEMO-ESTANDARTE";
const produto = "DEMO-Estandarte de papel";
const categoria = "Cenografia";
const quantidade = 24;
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
  qty_on_hand: quantidade,
  qty_reserved: 0,
  qty_available: quantidade,
};

const evento = "DEMO-MOSTRA-BOREAL";
// A ficha aceita este formato também para os caminhos dos anexos da edição.
const edicao = "ced_de00000000000001";
const nomeDoEvento = "DEMO-Mostra Boreal";
const nomeDaEdicao = "DEMO-Edição de verão";
const autor = {
  uid: "DEMO-seed-homolog",
  name: "DEMO-Equipe Aurora",
  role: "cliente",
};
const pecasDoEvento = 8;
function momento(id, tipo, data, hora) {
  return {
    id,
    tipo,
    rotulo: null,
    previsto: { data, hora, ate: null, local: null, observacao: null },
    feito: null,
  };
}

export const armazenagemEventos = [
  documento("customers", cliente, {
    ...perfil,
    code: cliente,
    stage: "cliente",
  }),
  documento("client_profiles", cliente, perfil),
  documento("client_access", cliente, {
    modules: perfil.modules,
    portal_ativo: true,
  }),
  documento("warehouse_positions", prateleira, {
    code: prateleira,
    aisle: "DEMO",
    shelf: 1,
    sequence: 1,
    length_m: 2,
    depth_m: 1,
    height_m: 1,
    status: "active",
  }),
  documento("products", codigoDoItem, {
    ...catalogo,
    estoque_btg: quantidade,
    num_skus: 1,
  }),
  documento("skus", sku, {
    ...catalogo,
    sku_code: sku,
    sku_code_key: sku,
    cod_btg: sku,
    estoque_atual: quantidade,
    estoque_disponivel: quantidade,
    estoque_reservado: 0,
  }),
  documento("stock_balances", `bal_${cliente}__${sku}__${prateleira}`, {
    ...item,
    ...saldo,
    location_id: prateleira,
    status: "available",
  }),
  documento("client_inventory", `cinv_${cliente}__${sku}`, {
    ...item,
    ...saldo,
    qty_receiving: 0,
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
    last_edition_label: nomeDaEdicao,
    created_by: autor,
    updated_by: autor,
    archived_at: null,
    archived_by: null,
  }),
  // O rascunho pode ser consultado na agenda interna e no portal. O cliente
  // ainda não o enviou, portanto não há pedido, separação nem reserva de saldo.
  documento("client_event_editions", edicao, {
    event_id: evento,
    event_name: nomeDoEvento,
    label: nomeDaEdicao,
    status: "rascunho",
    edicao: 1,
    origem_edicao_id: null,
    onde: {
      local: "DEMO-Pavilhão das Nuvens",
      endereco: "DEMO-Alameda de Papel, 1",
      contato: { nome: null, telefone: null },
    },
    cronograma: [
      momento("mo_de000001", "entrega_no_local", "2027-02-17", "08:00"),
      momento("mo_de000002", "evento", "2027-02-18", "10:00"),
      momento("mo_de000003", "retorno_ao_estoque", "2027-02-19", "14:00"),
    ],
    itens: [
      {
        ...item,
        category: categoria,
        size: null,
        quantity: pecasDoEvento,
        foi: null,
        voltou: null,
        avariadas: null,
        nao_voltaram: null,
        observacao: null,
      },
    ],
    itens_total: 1,
    pecas_total: pecasDoEvento,
    coleta: { onde: null, quantidade: 0, voltou: null, distribuidos: null },
    equipe: {
      estoquistas: null,
      do_cliente: null,
      veiculo: null,
      contato_no_local: null,
    },
    observacoes: null,
    observacoes_dutelog: null,
    documentos: [],
    fotos: [],
    separar_ate: null,
    pedido: null,
    retorno: null,
    enviada_em: null,
    confirmada_em: null,
    fechada_em: null,
    cancelada_em: null,
    cancelada_por: null,
    cancelamento_motivo: null,
    created_by: autor,
    updated_by: autor,
  }),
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
