// A ficha do RH e a escala da Operação compartilham collaborators no banco padrão.
// Os IDs seguem os formatos aceitos pelas rotas das fichas e pelas APIs de domínio.
const demanda = "05001";
const cliente = {
  customer_code: "DEMO-IRIS",
  customer_name: "DEMO-Ateliê Íris de Papel",
};
const abertura = "2026-12-01T12:00:00.000Z";
const autor = "DEMO-seed-homolog";

function documento(colecao, id, dados) {
  return {
    database: "(default)",
    path: `${colecao}/${id}`,
    data: {
      id,
      created_at: new Date(abertura),
      updated_at: new Date(abertura),
      ...dados,
    },
  };
}

function colaborador(id, nome, funcao, papel, cpf) {
  return documento("collaborators", id, {
    nome,
    funcao,
    cpf,
    papeis: [papel],
    telefone: null,
    cnh: null,
    vinculo: "proprio",
    empresa: null,
    usuario_uid: null,
    usuario_email: null,
    ativo: true,
    edicao: 1,
  });
}

// CPFs sintéticos calculados a partir das bases sequenciais 000000001 e 000000002.
const pessoas = [
  colaborador(
    "col_de00000000000001",
    "DEMO-Lira de Papel",
    "Motorista",
    "motorista",
    "00000000191",
  ),
  colaborador(
    "col_de00000000000002",
    "DEMO-Nilo de Tinta",
    "Líder de equipe",
    "lider",
    "00000000272",
  ),
];

function veiculo(id, placa, tipo, modelo, capacidade_kg, capacidade_m3) {
  return documento("vehicles", id, {
    placa,
    tipo,
    modelo,
    capacidade_kg,
    capacidade_m3,
    dono: "proprio",
    empresa: null,
    revisao_em: null,
    ativo: true,
    edicao: 1,
  });
}

const frota = [
  veiculo(
    "vei_de00000000000001",
    "ZZZ0D01",
    "VUC",
    "DEMO-Baú Aquarela",
    1800,
    12,
  ),
  veiculo(
    "vei_de00000000000002",
    "ZZZ0D02",
    "Van",
    "DEMO-Furgão Origami",
    900,
    8,
  ),
];

const item = {
  id: "ln_de00000000000001",
  lpu_item_id: null,
  codigo: null,
  item: "DEMO-Transporte de caixas cenográficas",
  descricao: "DEMO-Transporte de caixas cenográficas",
  servico: null,
  unidade: "UN",
  origem_local: null,
  destino_local: null,
};

const equipe = pessoas.map(({ data }) => ({
  colaborador_id: data.id,
  nome: data.nome,
  papel: data.papeis[0],
  vinculo: data.vinculo,
  empresa: null,
  no_app: false,
  usuario_uid: null,
}));

function etapaRegistrada(etapa, instante) {
  return {
    etapa,
    instante,
    canal: "escritorio",
    meio: "telefone",
    informado_por: pessoas[1].data.id,
    registrado_por: { uid: autor, role: "interno" },
    registrado_em: instante,
  };
}

const etapas = [
  etapaRegistrada("saida_patio", "2026-12-03T11:00:00.000Z"),
  etapaRegistrada("carregamento", "2026-12-03T11:40:00.000Z"),
];

function ordem(seq, status, dia, veiculo, registros = []) {
  const numero = `${demanda}-${String(seq).padStart(2, "0")}`;
  return documento("service_orders", numero, {
    numero,
    demanda,
    seq,
    status,
    customer_code: cliente.customer_code,
    cliente_nome: cliente.customer_name,
    tipo: "servico",
    escopo_rv: null,
    itens: [{ ...item, planejado: "4" }],
    servicos: ["transporte"],
    locais: { origem: null, destino: null },
    janela: dia ? { data: dia, inicio: "08:00", fim: "12:00" } : null,
    equipe: dia ? equipe : [],
    equipe_uids: [],
    veiculos: veiculo
      ? [
          {
            veiculo_id: veiculo.id,
            placa: veiculo.placa,
            tipo: veiculo.tipo,
            modelo: veiculo.modelo,
            dono: veiculo.dono,
            empresa: null,
          },
        ]
      : [],
    instrucoes: "DEMO-Conferir os volumes cenográficos no ateliê.",
    edicao: 1 + registros.length,
    etapas: registros,
    updated_at: new Date(registros.at(-1)?.registrado_em ?? abertura),
    cancelamento: null,
    atualizado_por: { uid: autor, role: "interno" },
  });
}

const ordens = [
  ordem(1, "em_execucao", "2026-12-03", frota[0].data, etapas),
  ordem(2, "agendada", "2026-12-04", frota[1].data),
  ordem(3, "aberta", null, null),
];

export const operacaoRh = [
  ...pessoas,
  ...frota,
  documento("demands", demanda, {
    numero: demanda,
    ...cliente,
    titulo: "DEMO-Transferência das caixas do ateliê",
    entrada: "direta",
    aberta_pela: "operacao",
    canal: "telefone",
    tipo: "planejada",
    tipo_calculado: "planejada",
    contrato_id: null,
    cobranca: "por_demanda",
    recebida_em: abertura,
    pedido_em: abertura,
    executar_ate: "2026-12-10T15:00:00.000Z",
    execucao: {
      datas: [],
      de: null,
      ate: null,
      a_definir: true,
      visita_tecnica: null,
    },
    etapa: "para_planejar",
    etapa_desde: abertura,
    marcos: [{ etapa: "para_planejar", em: abertura, por_uid: autor }],
    escopo_rv: null,
    escopo: [],
    itens_pedidos: [{ ...item, quantidade: "12" }],
    os_numeros: ordens.map(({ data }) => data.numero),
    perda: null,
    cancelamento: null,
    schema_version: 1,
  }),
  ...ordens,
];
