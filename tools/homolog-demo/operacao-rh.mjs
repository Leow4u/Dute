import {
  aplicarColaborador,
  aplicarVeiculo,
  COLLABORATORS_COLLECTION,
  interpretarColaborador,
  interpretarVeiculo,
  VEHICLES_COLLECTION,
} from "../../functions/operacao/lib/domain/cadastro.js";
import {
  DEMANDS_COLLECTION,
  etapaDaDemanda,
  escopoDasLinhas,
} from "../../functions/comercial/lib/domain/demanda.js";
import { SaveQuoteInput } from "../../functions/comercial/lib/domain/quotes.js";
import {
  interpretarEtapa,
  registrarEtapa,
} from "../../functions/operacao/lib/domain/execucao.js";
import {
  equipeDaOs,
  fatiaDoSaldo,
  itensSemPreco,
  novaOs,
  problemaParaAbrirOs,
  numeroDaOs,
  saldoDoEscopo,
  SERVICE_ORDERS_COLLECTION,
  veiculosDaOs,
} from "../../functions/operacao/lib/domain/os.js";
import {
  demandaAFaturar,
  iris,
  propostaFechada,
  propostaDeAditivo,
} from "./comercial-financeiro.mjs";

const abertura = "2026-12-01T12:00:00.000Z";
const autor = { uid: "DEMO-seed-homolog", role: "interno" };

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
  const acao = interpretarColaborador({
    action: "create",
    idempotency_key: `DEMO-${id}`,
    nome,
    funcao,
    papeis: [papel],
    cpf,
  });
  return aplicarColaborador(null, acao, id).documento;
}

// Mesma coleção de pessoas lida pelo RH. Os CPFs são calculados a partir de bases sequenciais.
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
    "Ajudante",
    "ajudante",
    "00000000272",
  ),
  colaborador(
    "col_de00000000000003",
    "DEMO-Teo de Giz",
    "Montador",
    "montador",
    "00000000353",
  ),
];

function veiculo(id, placa, tipo, modelo, capacidade_kg, capacidade_m3) {
  const acao = interpretarVeiculo({
    action: "create",
    idempotency_key: `DEMO-${id}`,
    placa,
    tipo,
    modelo,
    capacidade_kg,
    capacidade_m3,
  });
  return aplicarVeiculo(null, acao, id).documento;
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

function fecharProposta(numero, titulo, item, servico, quantidade, preco) {
  const pedido = SaveQuoteInput.parse({
    action: "create",
    request_id: `DEMO-proposta-${numero}`,
    customer_code: iris.data.code,
    titulo,
    entrada: "comercial",
    tipo: "planejada",
    canal: "telefone",
    recebida_em: abertura,
    linhas: [
      {
        origem: "avulso",
        item,
        descricao: item,
        servico,
        quantidade,
        preco,
        unidade: "UN",
        motivo: "DEMO-Serviço cenográfico",
      },
    ],
  });
  const fechamento = "2026-12-02T12:00:00.000Z";
  const dados = {
    numero,
    customer_code: pedido.customer_code,
    customer_name: iris.data.name,
    titulo: pedido.titulo,
    entrada: pedido.entrada,
    tipo: pedido.tipo,
    canal: pedido.canal,
    recebida_em: pedido.recebida_em,
    cobranca: "por_demanda",
    contrato_id: null,
    escopo_origem: "fechamento",
    escopo_rv: 0,
    execucao: {
      datas: [],
      de: null,
      ate: null,
      a_definir: true,
      visita_tecnica: null,
    },
    etapa_desde: fechamento,
    os_numeros: [],
    schema_version: 1,
    created_by: autor.uid,
    updated_by: autor.uid,
    created_at: new Date(abertura),
    updated_at: new Date(fechamento),
  };
  dados.etapa = etapaDaDemanda(dados, {
    tipo_rv: "proposta",
    status: "enviado",
    rv: 0,
  });
  dados.marcos = [{ etapa: dados.etapa, em: fechamento, por_uid: autor.uid }];
  const [orcamento, revisao] = propostaFechada(dados, pedido.linhas[0]);
  dados.escopo = escopoDasLinhas(revisao.data.linhas);
  const problema = problemaParaAbrirOs(dados, orcamento.data);
  if (problema) throw new Error(problema);
  return { dados, orcamento, revisao };
}

const paraPlanejar = fecharProposta(
  "05001",
  "DEMO-Preparação da mostra de papel",
  "DEMO-Montagem de painéis",
  "Montagem",
  "8",
  "40.00",
);
const transferencia = fecharProposta(
  "05002",
  "DEMO-Transferência das caixas do ateliê",
  "DEMO-Transporte de caixas cenográficas",
  "Transporte",
  "12",
  "25.00",
);
const planejada = transferencia.dados;
const escopo = itensSemPreco(transferencia.revisao.data.linhas);
const saldo = saldoDoEscopo(escopo, []);
const cadastro = new Map(pessoas.map((pessoa) => [pessoa.id, pessoa]));
const veiculos = new Map(frota.map((carro) => [carro.id, carro]));

function planejarOrdem(seq, dia, veiculoId) {
  return novaOs({
    numero: numeroDaOs(planejada.numero, seq),
    demanda: planejada.numero,
    seq,
    customer_code: planejada.customer_code,
    cliente_nome: planejada.customer_name,
    itens: fatiaDoSaldo(escopo, saldo, [{ id: escopo[0].id, planejado: "4" }]),
    escopo_rv: planejada.escopo_rv,
    locais: { origem: null, destino: null },
    janela: dia ? { data: dia, inicio: "08:00", fim: "12:00" } : null,
    ...equipeDaOs(
      dia ? pessoas.map((pessoa) => ({ colaborador_id: pessoa.id })) : [],
      cadastro,
    ),
    veiculos: veiculosDaOs(veiculoId ? [veiculoId] : [], veiculos, dia),
    instrucoes: "DEMO-Conferir os volumes cenográficos no ateliê.",
  });
}

function iniciarOrdem(os) {
  const instante = "2026-12-03T11:00:00.000Z";
  const pedido = interpretarEtapa({
    idempotency_key: `DEMO-saida-${os.numero}`,
    numero: os.numero,
    etapa: "saida_patio",
    instante,
    informado_por: pessoas[0].id,
    meio: "telefone",
  });
  const { etapas } = registrarEtapa(os, [], pedido, {
    agora: new Date(instante),
    canal: "escritorio",
    registrado_por: autor,
  });
  return {
    ...os,
    status: "em_execucao",
    etapas,
    edicao: os.edicao + 1,
    updated_at: new Date(instante),
  };
}

const ordens = [
  iniciarOrdem(planejarOrdem(1, "2026-12-03", frota[0].id)),
  planejarOrdem(2, "2026-12-04", frota[1].id),
  planejarOrdem(3, null, null),
];
planejada.os_numeros = ordens.map((os) => os.numero);

// As OS mantêm os itens da RV fechada. O aditivo tem sua própria etapa comercial.
const aditivo = propostaDeAditivo(planejada, transferencia.orcamento.data);
const dadosComAditivo = {
  ...planejada,
  etapa: etapaDaDemanda(planejada, aditivo.data),
  etapa_desde: aditivo.data.passo_em,
  updated_at: new Date(aditivo.data.passo_em),
};
dadosComAditivo.marcos = [
  ...planejada.marcos,
  {
    etapa: dadosComAditivo.etapa,
    em: dadosComAditivo.etapa_desde,
    por_uid: autor.uid,
  },
];

export const operacaoRh = [
  ...pessoas.map((pessoa) => ({
    ...documento(COLLABORATORS_COLLECTION, pessoa.id, pessoa),
    uniqueField: "cpf",
  })),
  ...frota.map((carro) => ({
    ...documento(VEHICLES_COLLECTION, carro.id, carro),
    uniqueField: "placa",
  })),
  documento(DEMANDS_COLLECTION, paraPlanejar.dados.numero, paraPlanejar.dados),
  paraPlanejar.orcamento,
  paraPlanejar.revisao,
  documento(DEMANDS_COLLECTION, planejada.numero, dadosComAditivo),
  aditivo,
  transferencia.revisao,
  ...ordens.map((os) =>
    documento(SERVICE_ORDERS_COLLECTION, os.numero, {
      ...os,
      created_at: new Date(planejada.etapa_desde),
      updated_at: os.updated_at ?? new Date(planejada.etapa_desde),
      atualizado_por: autor,
    }),
  ),
  ...demandaAFaturar("05003", "DEMO-Montagem da mostra de papel", "480.00"),
];
