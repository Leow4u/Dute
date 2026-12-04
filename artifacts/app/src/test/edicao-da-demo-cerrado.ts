import type { EdicaoView, ItemView, StatusDaEdicao } from "@/lib/eventos/tipos";
import { DEMO_CERRADO_ENVIADA, DEMO_CERRADO_RETORNADA, feitoPor } from "./eventos-ficha";

// Edição sintética registrada para os testes e a prévia do portal.
const produtos: Array<[string, string, string | null, number, number, number, string | null]> = [
  ["Polo Masculino Piquet Arpoador", "A.01.0809.002.G", "G", 200, 2, 0, null],
  ["Sacola Quadrada BTG", "J.0149.003.N1", "N1", 300, 1, 0, null],
  ["Caneca DEMO-Banco Cerrado", "B.0412.001", null, 150, 0, 2, "alça quebrada"],
  ["Mesa lateral", "MAT-012", null, 2, 0, 1, "tampo riscado"],
  ["Polo Masculino Piquet Arpoador", "A.01.0809.002.M", "M", 300, 0, 0, null],
  ["Polo Feminina Piquet Azul Marinho", "A.01.0805.002.M", "M", 220, 0, 0, null],
  ["Balcão de Recepção", "MAT-021", null, 1, 0, 0, null],
  ["Poltrona Lounge Preta", "MAT-034", null, 4, 0, 0, null],
  ["Caderno DEMO-Banco Cerrado", "B.0312.001", null, 400, 0, 0, null],
  ["Caneta DEMO-Banco Cerrado", "B.0110.001", null, 423, 0, 0, null],
];
const itens: ItemView[] = produtos.map(([product_name, client_item_code, size, foi, nao_voltaram, avariadas, observacao], indice) => ({
  sku_code: `BTG-${String(101 + indice).padStart(6, "0")}`, product_name, client_item_code, size,
  category: product_name.startsWith("Polo") ? "Polo" : null, quantity: foi, foi, voltou: foi - nao_voltaram - avariadas, nao_voltaram, avariadas, observacao,
}));
const porProduto = [1, 6, 3, 1, 6, 4, 1, 1, 8, 7];
const volumes = itens.flatMap((item, indice) => Array.from({ length: porProduto[indice]! }, (_, posicao) => {
  const unidades = Math.floor(item.quantity / porProduto[indice]!) + Number(posicao < item.quantity % porProduto[indice]!);
  return { unidades, peso_kg: null, itens: [{ client_item_code: item.client_item_code, product_name: item.product_name, size: item.size, quantidade: unidades }] };
})).map((volume, indice) => ({ ...volume, numero: indice + 1 }));
const base = DEMO_CERRADO_RETORNADA;
const fotos = [...base.fotos, ...["mo_00000005", "mo_00000005", "mo_00000006", "mo_00000006"].map((momento_id, indice) => {
  const id = `ft_${String(indice + 20).padStart(16, "0")}`;
  return { ...base.fotos[0]!, id, caminho: `eventos/BTG/${base.id}/fotos/${id}.jpg`, momento_id };
})];
const fimDosMomentos: Record<string, string> = {
  desmontagem: "2027-01-29T23:05:00Z", entrega_de_volta: "2027-02-02T13:10:00Z",
};
const layout = { ...base.documentos[0]!, nome: "layout-demo-cerrado-2027.pdf", registrado_em: "2026-11-20T15:00:00Z" };
export const EDICAO_DA_DEMO_CERRADO: EdicaoView = {
  ...base, status: "fechado", fechada_em: "2027-02-03T12:00:00Z", updated_at: "2027-02-03T12:00:00Z",
  itens, itens_total: itens.length, pecas_total: 2000, fotos,
  onde: { ...base.onde, endereco: "Av. Brigadeiro Luís Antônio, 4700 · Jardim Paulista · São Paulo/SP" },
  coleta: { ...base.coleta, onde: "BTG Pactual · Faria Lima, 3477" },
  equipe: { ...base.equipe, estoquistas: "Rafael S. e Marcos A.", do_cliente: "2 pessoas na montagem e no evento", veiculo: "utilitário Dutelog" },
  pedido: { ...base.pedido!, volumes, volumes_total: volumes.length, comprovante: "Recebido por Cristiane" },
  cronograma: base.cronograma.map((momento) => {
    if (momento.tipo === "evento" && momento.feito) return { ...momento, feito: { ...momento.feito, fim: "2027-01-29T22:45:00Z" } };
    return momento.feito ? momento : { ...momento, feito: feitoPor(fimDosMomentos[momento.tipo]!) };
  }),
  documentos: [layout, { ...layout, id: "an_00000000000000a2", caminho: `portal/BTG/eventos/${base.id}/an_00000000000000a2.xlsx`, nome: "produtos-b2b-conference.xlsx", tipo: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }],
};

export const EDICAO_ENVIADA_SO_COLETA: EdicaoView = {
  ...DEMO_CERRADO_ENVIADA, itens: [], itens_total: 0, pecas_total: 0, pedido: null, documentos: [], fotos: [],
  cronograma: base.cronograma.map((momento) => ({ ...momento, feito: null })),
};

export const EDICAO_ADOTADA_DA_DEMO_CERRADO: EdicaoView = {
  ...EDICAO_DA_DEMO_CERRADO,
  pedido: {
    ...EDICAO_DA_DEMO_CERRADO.pedido!, order_number: "PED-0042",
    adotado_em: "2027-02-02T13:00:00.000Z", adotado_por: { uid: "u-admin", name: "Coordenação", role: "admin" },
  },
  retorno: { ...EDICAO_DA_DEMO_CERRADO.retorno!, sem_estoque: true, return_id: "ret_democerrado" },
};

export function edicaoEm(status: StatusDaEdicao, sobrescrita: Partial<EdicaoView> = {}): EdicaoView {
  return { ...EDICAO_DA_DEMO_CERRADO, status, ...sobrescrita };
}
