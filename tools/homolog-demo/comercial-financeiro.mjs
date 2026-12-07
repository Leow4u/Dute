import { prospectPayload } from "../../functions/comercial/lib/domain/cadastro.js";
import { CONTRATO_DEMO_IRIS_ID } from "./catalogo.mjs";
import {
  destinoDaValidacao,
  etapaDaDemanda,
  problemaDaValidacao,
} from "../../functions/comercial/lib/domain/demanda.js";
import {
  entradaDaLinha,
  marcasDoOrcamento,
  precificarLinhas,
} from "../../functions/comercial/lib/domain/orcamento.js";
import {
  conferirPeriodoExecutado,
  revisaoCongelada,
  rvSeguinte,
  SaveQuoteInput,
} from "../../functions/comercial/lib/domain/quotes.js";
import {
  armazenagemNaFatura,
  billingDocumentId,
  periodoLido,
  problemaDaArmazenagem,
} from "../../functions/financeiro/lib/domain/armazenagem.js";
import {
  demandaLida,
  documentoDaFatura,
  faturaIdDaNf,
  interpretarRegistro,
  problemaParaFaturar,
} from "../../functions/financeiro/lib/domain/fatura.js";
import { projecaoDaFatura } from "../../functions/financeiro/lib/domain/projecao.js";
import {
  prepareInvoiceEmission,
  createOpenBillingPeriod,
} from "../../functions/wms/lib/billing.js";
import { clientAccessProjection } from "../../functions/wms/lib/domain/customer-profile.js";

const autor = "DEMO-seed-homolog";
const recebido = "2026-11-24T12:00:00.000Z";
const revisado = "2026-11-25T14:00:00.000Z";
const registrado = "2026-12-01T14:00:00.000Z";

function documento(path, data) {
  return { database: "(default)", path, data };
}

// Os builders usam serverTimestamp no fluxo normal. Datas fixas dão ao
// mesmo conjunto de demonstração exatamente a mesma representação a cada carga.
function cadastro(code, name, campos = {}) {
  const dados = prospectPayload(
    code,
    {
      code,
      name,
      legal_name: null,
      document: null,
      origem: "comercial",
      comercial: {
        cidade: null,
        uf: null,
        responsavel_uid: null,
        omie_ids: [],
      },
    },
    autor,
  );
  return documento(`customers/${code}`, {
    ...dados,
    ...campos,
    created_at: new Date(recebido),
    updated_at: new Date(recebido),
    stage_changed_at: new Date(recebido),
  });
}

const nevoa = cadastro("DEMO-NEVOA", "DEMO-Oficina Névoa de Giz");
const delta = cadastro("DEMO-DELTA", "DEMO-Estúdio Delta de Feltro");
export const iris = cadastro("DEMO-IRIS", "DEMO-Ateliê Íris de Papel", {
  document: "11.222.333/0001-81",
  stage: "cliente",
  modules: ["wms", "operacao", "financeiro"],
  operation_template: "uniformes",
  sku_prefix: "DEMO",
  portal_status: "active",
});
const acesso = clientAccessProjection(iris.data.id, iris.data, {});

function demanda(numero, cliente, titulo) {
  return {
    numero,
    customer_code: cliente.data.code,
    customer_name: cliente.data.name,
    titulo,
    entrada: "comercial",
    canal: "telefone",
    tipo: "planejada",
    contrato_id: null,
    cobranca: "por_demanda",
    recebida_em: recebido,
    execucao: {
      datas: [],
      de: null,
      ate: null,
      a_definir: true,
      visita_tecnica: null,
    },
    escopo: [],
    os_seq: 0,
    os_numeros: [],
    schema_version: 1,
    created_by: autor,
    updated_by: autor,
    created_at: new Date(recebido),
    updated_at: new Date(revisado),
  };
}

function linhaAvulsa(titulo, preco) {
  return {
    item: titulo,
    descricao: titulo,
    servico: "transporte",
    unidade: "un",
    quantidade: "1",
    preco,
  };
}

function orcamento(demanda, linha, tipo, status, instante) {
  const { numero, customer_code } = demanda;
  const { linhas, subtotal_cents, ajustes_cents, total_cents } =
    precificarLinhas(
      [{ ...linha, origem: "avulso", motivo: "DEMO-Serviço cenográfico" }],
      { itens: new Map(), tabela: null, novoId: () => `DEMO-LINHA-${numero}` },
    );
  const data_base = instante.slice(0, 10);
  return {
    numero,
    customer_code,
    schema_version: 1,
    rotulo: `DEMO-${numero}`,
    tipo_rv: tipo,
    rv: 0,
    edicao: 1,
    status,
    data_base,
    validade_dias: 30,
    tabela: { id: null, nome: null, variante: "Comercial" },
    marcas: marcasDoOrcamento({
      linhas,
      tabela: null,
      data_base,
      numero_legado: null,
    }),
    linhas,
    subtotal_cents,
    ajustes_cents,
    total_cents,
    autor_uid: autor,
    autor_nome: "DEMO-Equipe do ateliê",
    passo_em: instante,
    created_at: new Date(instante),
    updated_at: new Date(instante),
  };
}

function orcamentoRespondido(demanda, linha, tipo, resposta, em) {
  const { numero } = demanda;
  const quote = orcamento(demanda, linha, tipo, "enviado", em);
  quote.aprovacao = { por_uid: autor, em, edicao: 1 };
  quote.envio = { por_uid: autor, em };
  const congelada = revisaoCongelada(quote, demanda, {
    aprovacao: quote.aprovacao,
    enviado_por: autor,
    enviado_em: em,
  });
  return [
    documento(`quotes/${numero}`, quote),
    documento(`quotes/${numero}/revisoes/0`, {
      ...congelada,
      rotulo: quote.rotulo,
      gravada_em: new Date(em),
      resposta_cliente: {
        tipo: resposta,
        em,
        registrada_em: em,
        registrada_por: autor,
        contato_id: null,
        link: null,
      },
    }),
  ];
}

// A proposta fechada usa o mesmo número e as mesmas linhas da OS.
export function propostaFechada(demanda, linha) {
  return orcamentoRespondido(
    demanda,
    linha,
    "proposta",
    "fechado",
    demanda.etapa_desde,
  );
}

// A negociação do aditivo não altera o escopo da RV0 usada pela Operação.
export function propostaDeAditivo(demanda, fechada) {
  const em = "2026-12-02T14:00:00.000Z";
  const { patch } = rvSeguinte(demanda.numero, fechada, "aditivo", {
    uid: autor,
    nome: fechada.autor_nome,
    iso: em,
  });
  const extra = {
    ...linhaAvulsa("DEMO-Embalagem adicional de cenário", "80.00"),
    origem: "avulso",
    motivo: "DEMO-Complemento solicitado",
  };
  const { linhas, subtotal_cents, ajustes_cents, total_cents } =
    precificarLinhas(
      [...fechada.linhas.map((linha) => entradaDaLinha(linha, true)), extra],
      {
        itens: new Map(),
        tabela: null,
        novoId: () => `DEMO-ADITIVO-${demanda.numero}`,
      },
    );
  return documento(`quotes/${demanda.numero}`, {
    ...fechada,
    ...patch,
    rotulo: `DEMO-${patch.rotulo}`,
    linhas,
    subtotal_cents,
    ajustes_cents,
    total_cents,
    updated_at: new Date(em),
  });
}

// "Orçar execução" é a entrada comercial da demanda direta já executada.
export function demandaAFaturar(numero, titulo, preco) {
  const pedido = SaveQuoteInput.parse({
    action: "create_execution",
    request_id: `DEMO-EXEC-${numero}`,
    customer_code: iris.data.code,
    titulo,
    executado_de: "2026-11-24",
    executado_ate: "2026-11-24",
    linhas: [
      {
        ...linhaAvulsa(titulo, preco),
        origem: "avulso",
        motivo: "DEMO-Serviço cenográfico",
      },
    ],
  });
  const destino = destinoDaValidacao({
    cobranca: "por_demanda",
    autorizacao: null,
  });
  conferirPeriodoExecutado(
    pedido.executado_de,
    pedido.executado_ate,
    new Date(revisado),
  );
  const dados = {
    ...demanda(numero, iris, pedido.titulo),
    entrada: "direta",
    tipo: "paraquedas",
    executado_de: pedido.executado_de,
    executado_ate: pedido.executado_ate,
    execucao: {
      datas: [],
      de: pedido.executado_de,
      ate: pedido.executado_ate,
      a_definir: false,
      visita_tecnica: null,
    },
    etapa: "aguardando_cliente",
    etapa_desde: revisado,
  };
  const [quote, revisao] = orcamentoRespondido(
    dados,
    pedido.linhas[0],
    "execucao",
    "validada",
    revisado,
  );
  const problema = problemaDaValidacao(dados, quote.data);
  if (problema) throw new Error(problema);
  dados.validacao = {
    rv: 0,
    etapa: destino.etapa,
    autorizacao: null,
    por_uid: autor,
    em: revisado,
  };
  dados.medicao_pendente = destino.medicao_pendente;
  dados.etapa = etapaDaDemanda(dados, quote.data);
  dados.marcos = [
    { etapa: "execucao_a_orcar", em: recebido, por_uid: autor },
    { etapa: dados.etapa, em: revisado, por_uid: autor },
  ];
  const impedimento = problemaParaFaturar(demandaLida(numero, dados));
  if (impedimento) throw new Error(impedimento);
  return [documento(`demands/${numero}`, dados), quote, revisao];
}

// Registro manual da competência emitida pelo WMS. O total é congelado pelo
// mesmo cálculo da armazenagem que alimenta a tela de faturamento.
function tituloArmazenagem(competencia, numero, preco, vencimento, enviada) {
  const customerCode = iris.data.code;
  const issuedAt = new Date(registrado);
  const periodoId = billingDocumentId(customerCode, competencia);
  const aberto = createOpenBillingPeriod(competencia, {
    now: issuedAt,
    customerCode,
  });
  const item = {
    id: "DEMO-POSICAO",
    grupo: "armazenamento",
    item: "DEMO-Posição de cenografia",
    unidade: "mês",
    valor_unit: preco,
  };
  const { periodUpdate, snapshot } = prepareInvoiceEmission(
    aberto,
    {
      competencia,
      priceList: [item],
      manualQuantities: [{ price_list_id: item.id, qtde: "1" }],
    },
    { issuedAt, emittedBy: autor, customerCode },
  );
  const periodo = { ...aberto, ...periodUpdate };
  const lido = periodoLido(periodoId, periodo);
  const problema = problemaDaArmazenagem(lido);
  if (problema) throw new Error(problema);
  const pedido = interpretarRegistro({
    idempotency_key: `DEMO-NF-${numero}`,
    armazenagem: [periodoId],
    nf: { numero, serie: "DEMO", emitida_em: "2026-12-01" },
    vencimento,
    forma: "transferencia",
    observacao: `DEMO-Armazenagem de cenografia em ${competencia}`,
  });
  const nf = pedido.nf;
  const id = faturaIdDaNf(nf.serie, nf.numero);
  const fatura = documentoDaFatura({
    id,
    customer_code: customerCode,
    customer_name: iris.data.name,
    demandas: [],
    armazenagem: [armazenagemNaFatura(lido)],
    nf,
    vencimento,
    forma: pedido.forma,
    observacao: pedido.observacao,
    registrada_por: { uid: autor, role: "financeiro" },
    registrada_em: registrado,
    operation_id: pedido.idempotency_key,
  });
  if (enviada) {
    fatura.status = "enviada";
    fatura.enviada = {
      em: "2026-12-02",
      meio: "email",
      por_uid: autor,
      registrada_em: "2026-12-02T12:00:00.000Z",
    };
  }
  return [
    documento(`billing_periods/${periodoId}`, {
      ...periodo,
      faturamento: { fatura_id: id, nf, vencimento, registrada_em: registrado },
    }),
    documento(`client_invoices/${periodoId}`, {
      id: competencia,
      customer_code: customerCode,
      competencia,
      status: snapshot.status,
      payment_status: "issued",
      total_cents: snapshot.total_cents,
      total: snapshot.total,
      currency: snapshot.currency,
      emitido_em: snapshot.issued_at,
      lines: snapshot.linhas,
      groups: snapshot.grupos,
      published_at: issuedAt,
      updated_at: issuedAt,
    }),
    documento(
      `client_faturas/${id}`,
      projecaoDaFatura(fatura, {
        atualizadaEm: fatura.enviada?.registrada_em ?? registrado,
      }),
    ),
    documento(`faturas/${id}`, {
      ...fatura,
      recebido_cents: 0,
      created_at: issuedAt,
    }),
  ];
}

export const contratoIris = documento(`contracts/${CONTRATO_DEMO_IRIS_ID}`, {
  id: CONTRATO_DEMO_IRIS_ID,
  customer_code: "DEMO-IRIS",
  nome: "DEMO-Contrato de cenografia",
  vigente_de: "2026-12-01",
  vigente_ate: null,
  status: "vigente",
  regime_padrao: "por_demanda",
  renovacao: { tipo: "automatica", aviso_dias: 60, oposicao_ate_dias: 30 },
  reajuste: { tipo: "indice", indice: "IPCA", data_base: "12-01" },
  pagamento: { tipo: "dias_apos_nf", faixas: [], dias: 30, texto: null },
  edicao: 1,
});

export const comercialFinanceiro = [
  nevoa,
  delta,
  iris,
  contratoIris,
  documento(`client_access/${acesso.customerCode}`, {
    ...acesso.data,
    updated_at: new Date(recebido),
  }),
  ...tituloArmazenagem("2026-10", "5103", "950.00", "2026-12-03", true),
  ...tituloArmazenagem("2026-11", "5104", "650.00", "2026-12-20", false),
];
