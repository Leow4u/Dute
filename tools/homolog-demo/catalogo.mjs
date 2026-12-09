import {
  LPU_ITEMS_COLLECTION,
  lpuItemDoc,
} from "../../functions/comercial/lib/domain/catalogo.js";
import {
  PRICE_TABLES_COLLECTION,
  PRICE_TABLE_SCHEMA_VERSION,
  MOEDA_DAS_TABELAS,
  chaveDeVigencia,
  normalizarVariante,
  priceTableId,
} from "../../functions/comercial/lib/domain/tabelas.js";

export const CONTRATO_DEMO_IRIS_ID = "ct_demo_iris";

const identidade = {
  customer_code: "DEMO-IRIS",
  contract_id: CONTRATO_DEMO_IRIS_ID,
  variante: "Comercial",
};
const inicio = "2026-12-01";
const tabelaId = priceTableId(identidade, inicio);
const criadoEm = new Date("2026-12-01T12:00:00Z");

const servicos = [
  {
    codigo: "DEMO-COLETA",
    nome: "DEMO-Coleta de painéis de papel",
    servico: "transporte",
    unidade: "viagem",
    preco: "320.00",
  },
  {
    codigo: "DEMO-EMBALAGEM",
    nome: "DEMO-Embalagem de peças de feltro",
    servico: "embalagem",
    unidade: "peça",
    preco: "18.50",
  },
  {
    codigo: "DEMO-MONTAGEM",
    nome: "DEMO-Montagem de cenário de papel",
    servico: "montagem",
    unidade: "hora",
    preco: "95.00",
  },
  {
    codigo: "DEMO-DESCARGA",
    nome: "DEMO-Descarga de módulos cenográficos",
    servico: "movimentação",
    unidade: "módulo",
    preco: "42.75",
  },
];

const precos = {};
export const itensIris = servicos.map(
  ({ codigo, nome, servico, unidade, preco }) => {
    const item = lpuItemDoc({
      categoria: "DEMO-Cenografia",
      item: nome,
      descricao: nome,
      servico,
      unidade,
      origem_tabela_id: tabelaId,
    });
    precos[item.id] = { codigo, descricao_cliente: nome, preco };
    return { ...item, created_at: criadoEm };
  },
);

export const tabelaIris = {
  ...identidade,
  id: tabelaId,
  nome: "DEMO-Serviços de cenografia",
  codigo: "DEMO-LPU-IRIS",
  variante_chave: normalizarVariante(identidade.variante),
  chave_vigencia: chaveDeVigencia(identidade),
  vigente_de: inicio,
  vigente_ate: null,
  status: "ativa",
  substitui: null,
  condicoes: null,
  rodape: null,
  validade_dias: 30,
  precos,
  moeda: MOEDA_DAS_TABELAS,
  schema_version: PRICE_TABLE_SCHEMA_VERSION,
  fonte: { tipo: "DEMO-seed-homolog" },
  importado_em: criadoEm,
};

/** Entrada de saveContractPriceTableFor. A carga real usa esta chamada, idempotente. */
export const entradaDaTabelaIris = {
  contrato_id: CONTRATO_DEMO_IRIS_ID,
  idempotency_key: "DEMO-tabela-iris",
  nome: tabelaIris.nome,
  codigo: tabelaIris.codigo,
  variante: identidade.variante,
  vigente_de: inicio,
  vigente_ate: null,
  itens: servicos.map(({ codigo, nome, servico, unidade, preco }) => ({
    codigo,
    descricao: nome,
    unidade,
    preco,
    categoria: "DEMO-Cenografia",
    item: nome,
    servico,
  })),
};

export const catalogoComercial = [
  ...itensIris.map((data) => ({
    database: "(default)",
    path: `${LPU_ITEMS_COLLECTION}/${data.id}`,
    data,
  })),
  {
    database: "(default)",
    path: `${PRICE_TABLES_COLLECTION}/${tabelaId}`,
    data: tabelaIris,
  },
];
