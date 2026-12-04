import { createHash } from "node:crypto";

const autor = "DEMO-seed-homolog";
const recebido = "2026-11-24T12:00:00.000Z";
const revisado = "2026-11-25T14:00:00.000Z";
const registrado = "2026-12-01T14:00:00.000Z";

function documento(path, data) {
  return { database: "(default)", path, data };
}

function cadastro(code, name, stage) {
  return documento(`customers/${code}`, {
    id: code,
    code,
    customer_code: code,
    name,
    stage,
    origem: "comercial",
    status: "active",
    portal_status: "inactive",
    archived: false,
    comercial: { cidade: null, uf: null, responsavel_uid: null, omie_ids: [] },
    created_at: new Date(recebido),
    updated_at: new Date(recebido),
    stage_changed_at: new Date(recebido),
  });
}

const nevoa = cadastro("DEMO-NEVOA", "DEMO-Oficina Névoa de Giz", "prospect");
const delta = cadastro(
  "DEMO-DELTA",
  "DEMO-Estúdio Delta de Feltro",
  "prospect",
);
const iris = cadastro("DEMO-IRIS", "DEMO-Ateliê Íris de Papel", "cliente");

// O Comercial modela cada oportunidade como uma demanda e a proposta como
// a RV do orçamento do mesmo número. A rota das fichas exige 5 a 8 dígitos.
function oportunidade(numero, cliente, titulo, valorReais, etapa, status) {
  const { customer_code, name: customer_name } = cliente.data;
  const par = { numero, customer_code, schema_version: 1 };
  const marco = { etapa, em: revisado, por_uid: autor };
  const demanda = {
    ...par,
    customer_name,
    titulo,
    entrada: "comercial",
    canal: "telefone",
    tipo: "planejada",
    contrato_id: null,
    cobranca: "por_demanda",
    recebida_em: recebido,
    etapa,
    etapa_desde: revisado,
    marcos: [marco],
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
    created_at: new Date(recebido),
    updated_at: new Date(revisado),
  };
  const linha = {
    id: `DEMO-LINHA-${numero}`,
    origem: "avulso",
    item: titulo,
    descricao: titulo,
    servico: "transporte",
    unidade: "un",
    quantidade: "1",
    preco: valorReais.toFixed(2),
    motivo: "DEMO-Serviço cenográfico",
    total_cents: valorReais * 100,
  };
  const proposta = {
    ...par,
    rotulo: `DEMO-${numero}`,
    tipo_rv: "proposta",
    rv: 0,
    edicao: 1,
    status,
    data_base: "2026-11-24",
    validade_dias: 30,
    tabela: { id: null, nome: null, variante: "Comercial" },
    marcas: ["item_avulso", "sem_tabela"],
    linhas: [linha],
    subtotal_cents: linha.total_cents,
    ajustes_cents: 0,
    total_cents: linha.total_cents,
    autor_uid: autor,
    autor_nome: "DEMO-Equipe do ateliê",
    passo_em: revisado,
    created_at: new Date(recebido),
    updated_at: new Date(revisado),
  };
  return [
    documento(`demands/${numero}`, demanda),
    documento(`quotes/${numero}`, proposta),
  ];
}

// Registro manual de NF. A rotina da Omie consulta nf_emissoes e nf_baixas.
// O título e a cópia da RV bastam para o demonstrativo local do Financeiro.
function servicoFaturado(numero, titulo, valorReais, vencimento, enviada) {
  const [demanda, orcamento] = oportunidade(
    numero,
    iris,
    titulo,
    valorReais,
    "faturada",
    "enviado",
  );
  const nf = {
    numero: String(Number(numero)),
    serie: "DEMO",
    emitida_em: "2026-12-01",
  };
  // Mesmo id de faturaIdDaNf (série + número canônicos), exigido na rota /nf.
  const chave = JSON.stringify({ numero: nf.numero, serie: nf.serie });
  const id = `fat_${createHash("sha256").update(chave).digest("hex").slice(0, 24)}`;
  const passo = { por_uid: autor, em: revisado };
  Object.assign(orcamento.data, {
    tipo_rv: "execucao",
    aprovacao: { ...passo, edicao: 1 },
    envio: passo,
  });
  Object.assign(demanda.data, {
    entrada: "direta",
    etapa_desde: registrado,
    executado_de: "2026-11-24",
    executado_ate: "2026-11-24",
    validacao: {
      rv: 0,
      etapa: "a_faturar",
      em: revisado,
      autorizacao: null,
      por_uid: autor,
    },
    faturamento: { fatura_id: id, nf, vencimento, registrada_em: registrado },
    marcos: [{ etapa: "faturada", em: registrado, por_uid: autor }],
    updated_at: new Date(registrado),
  });
  const revisao = documento(`quotes/${numero}/revisoes/0`, {
    ...orcamento.data,
    demanda: { titulo, customer_name: iris.data.name },
    enviado_por: autor,
    enviado_em: revisado,
    resposta_cliente: {
      tipo: "validada",
      em: revisado,
      registrada_em: revisado,
      registrada_por: autor,
    },
  });
  const valor = orcamento.data.total_cents;
  const fatura = documento(`faturas/${id}`, {
    id,
    customer_code: iris.data.code,
    customer_name: iris.data.name,
    nf,
    nf_chave: `DEMO:${nf.numero}`,
    vencimento,
    forma: "transferencia",
    observacao: `DEMO-Título fictício. ${titulo}`,
    status: enviada ? "enviada" : "emitida",
    enviada: enviada
      ? {
          em: "2026-12-02",
          meio: "email",
          por_uid: autor,
          registrada_em: "2026-12-02T12:00:00.000Z",
        }
      : null,
    demandas: [
      {
        numero,
        rv: 0,
        valor_cents: valor,
        medicao_id: null,
        autorizacao_ids: [],
      },
    ],
    demanda_numeros: [numero],
    armazenagem: [],
    periodo_ids: [],
    autorizacao_ids: [],
    valor_cents: valor,
    recebido_cents: 0,
    registrada_por: { uid: autor, role: "financeiro" },
    registrada_em: registrado,
    schema_version: 1,
    created_at: new Date(registrado),
  });
  return [demanda, orcamento, revisao, fatura];
}

export const comercialFinanceiro = [
  nevoa,
  delta,
  iris,
  ...oportunidade(
    "05101",
    nevoa,
    "DEMO-Coleta de painéis de giz",
    480,
    "em_montagem",
    "rascunho",
  ),
  ...oportunidade(
    "05102",
    delta,
    "DEMO-Transporte de peças de feltro",
    720,
    "para_aprovar",
    "para_aprovar",
  ),
  ...servicoFaturado(
    "05103",
    "DEMO-Montagem de cenário de papel",
    950,
    "2026-12-20",
    false,
  ),
  ...servicoFaturado(
    "05104",
    "DEMO-Retirada de esculturas de papel",
    650,
    "2026-12-03",
    true,
  ),
];
