import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { Timestamp } from "firebase-admin/firestore";
import { z } from "genkit";

import {
  CancelarEdicaoSchema,
  CriarEdicaoSchema,
  PatchDaEdicaoSchema,
  assertClientEventEditor,
  camposDoPatchPermitidos,
  entradaDe,
  entradaDoSalvar,
  problemaDaFormaDoCronograma,
  problemaDoPatch,
  problemaParaEnviar,
  viewDaEdicao,
  type Conteudo,
  type EdicaoView,
} from "./edicao.js";

/**
 * As entradas da edição do evento (eventos, parte 2), sem o banco: os
 * schemas estritos, a recusa que diz o campo e o limite, o que cada status e
 * papel muda, o que falta para enviar e a leitura do documento.
 */

const EDICAO = "ced_0123456789abcdef";

function recusa(fn: () => unknown, mensagem: string) {
  assert.throws(fn, (erro: unknown) => {
    const { code, message } = erro as { code?: string; message?: string };
    assert.equal(code, "invalid-argument");
    assert.equal(message, mensagem);
    return true;
  });
}

function recusaSemFrase(fn: () => unknown) {
  assert.throws(fn, (erro: unknown) => (erro as { code?: string }).code === "invalid-argument");
}

const momento = (tipo: string, data: string, hora = "08:00", extra: Record<string, unknown> = {}) => ({ tipo, data, hora, ...extra });

function patch(conteudo: Record<string, unknown>) {
  return { id: EDICAO, expected_edicao: 3, patch: conteudo };
}

function vista(overrides: Partial<EdicaoView> = {}): EdicaoView {
  return viewDaEdicao(EDICAO, {
    customer_code: "BTG Pactual",
    event_id: "cve_fedcba9876543210",
    event_name: "B2B Conference DEMO-Banco Cerrado",
    status: "rascunho",
    edicao: 3,
    onde: { local: "Hotel Unique", endereco: "Av. Brigadeiro Luís Antônio, 4700", contato: { nome: null, telefone: null } },
    cronograma: [
      { id: "mo_00000001", tipo: "entrega_no_local", previsto: { data: "2027-01-27", hora: "08:30" }, feito: null },
      { id: "mo_00000002", tipo: "evento", previsto: { data: "2027-01-28", hora: "08:00" }, feito: null },
      { id: "mo_00000003", tipo: "retorno_ao_estoque", previsto: { data: "2027-01-30", hora: "09:00" }, feito: null },
    ],
    itens: [{ sku_code: "BTG-000001", product_name: "Polo Masculino Piquet Preto", quantity: 700 }],
    coleta: { quantidade: 0 },
    ...overrides,
  });
}

describe("permissão para editar os eventos do cliente", () => {
  it("admite o próprio cliente com código operacional e a coordenação", () => {
    assert.doesNotThrow(() => assertClientEventEditor({ role: "cliente", customer_code: "BTG Pactual" }));
    for (const role of ["owner", "admin", "interno"]) assert.doesNotThrow(() => assertClientEventEditor({ role }));
  });

  it("preserva a recusa específica do cliente sem código e a de outros papéis", () => {
    assert.throws(() => assertClientEventEditor({ role: "cliente" }), {
      code: "permission-denied", message: "Cliente sem código operacional.",
    });
    assert.throws(() => assertClientEventEditor({ role: "wms" }), {
      code: "permission-denied", message: "Perfil sem acesso aos eventos do cliente.",
    });
  });
});

describe("entradaDe: a recusa diz o campo e o limite", () => {
  it("a observação de 301 caracteres no segundo momento diz o momento", () => {
    recusa(
      () =>
        entradaDe(
          PatchDaEdicaoSchema,
          patch({ cronograma: [momento("entrega_no_local", "2027-01-27"), momento("montagem", "2027-01-27", "10:00", { observacao: "x".repeat(301) })] }),
        ),
      "A observação de Montagem passa de 300 caracteres",
    );
  });

  it("o mapa da chamada prevalece sobre o global", () => {
    recusa(
      () => entradaDe(z.object({ observacao: z.string().max(300) }).strict(), { observacao: "x".repeat(301) }, { observacao: "A observação do momento" }),
      "A observação do momento passa de 300 caracteres",
    );
  });

  it("a observação da edição cabe 2000 caracteres: a de 418 da DEMO-Banco Cerrado passa, a de 2001 recusa", () => {
    const entrada = entradaDe(PatchDaEdicaoSchema, patch({ observacoes: "o".repeat(418) }));
    assert.equal(entrada.patch.observacoes?.length, 418);
    recusa(() => entradaDe(PatchDaEdicaoSchema, patch({ observacoes: "o".repeat(2001) })), "As observações para a Dutelog passam de 2000 caracteres");
  });

  it("sem o nome do evento e sem um evento, a criação recusa", () => {
    recusa(() => entradaDe(CriarEdicaoSchema, { idempotency_key: "edicao-0001" }), "Informe o nome do evento");
    recusa(() => entradaDe(CriarEdicaoSchema, { idempotency_key: "edicao-0001", name: "   " }), "Informe o nome do evento");
    assert.equal(entradaDe(CriarEdicaoSchema, { idempotency_key: "edicao-0001", name: "B2B Conference DEMO-Banco Cerrado" }).name, "B2B Conference DEMO-Banco Cerrado");
    assert.equal(entradaDe(CriarEdicaoSchema, { idempotency_key: "edicao-0001", event_id: "cve_fedcba9876543210" }).event_id, "cve_fedcba9876543210");
  });

  it("os itens, o cronograma e os textos dizem o limite de cada um", () => {
    const item = (n: number) => ({ sku_code: `BTG-${String(n).padStart(6, "0")}`, product_name: `Item ${n}`, quantity: 1 });
    recusa(() => entradaDe(PatchDaEdicaoSchema, patch({ itens: Array.from({ length: 101 }, (_, n) => item(n + 1)) })), "A edição leva até 100 itens");
    recusa(
      () => entradaDe(PatchDaEdicaoSchema, patch({ cronograma: Array.from({ length: 13 }, (_, n) => momento("outro", "2027-01-28", "08:00", { rotulo: `Outro ${n}` })) })),
      "O cronograma leva até 12 momentos",
    );
    recusa(() => entradaDe(PatchDaEdicaoSchema, patch({ onde: { local: "l".repeat(161) } })), "O local passa de 160 caracteres");
    recusa(() => entradaDe(PatchDaEdicaoSchema, patch({ onde: { contato: { telefone: "1".repeat(41) } } })), "O telefone do contato passa de 40 caracteres");
    recusa(
      () => entradaDe(PatchDaEdicaoSchema, patch({ itens: [{ sku_code: "BTG-000001", product_name: "Polo Masculino Piquet Preto", quantity: 1_000_001 }] })),
      "A quantidade de BTG-000001 passa de 1.000.000",
    );
    recusa(() => entradaDe(PatchDaEdicaoSchema, patch({ cronograma: [momento("montagem", "27/01/2027")] })), "A data de Montagem inválida");
    recusa(() => entradaDe(PatchDaEdicaoSchema, patch({ cronograma: [{ tipo: "montagem", data: "2027-01-27", hora: "9h" }] })), "A hora de Montagem inválida");
    recusa(() => entradaDe(PatchDaEdicaoSchema, patch({ evento: { name: "n".repeat(121) } })), "O nome do evento passa de 120 caracteres");
  });

  it("no rascunho toda linha grava com o dia, até a entrega no local sem a hora", () => {
    const cronograma = (linhas: Array<Record<string, unknown>>) => entradaDe(PatchDaEdicaoSchema, patch({ cronograma: linhas })).patch.cronograma ?? [];
    const [montagem, evento] = cronograma([
      { tipo: "montagem", data: "2027-01-27" },
      { tipo: "evento", data: "2027-01-28", hora: "" },
    ]);
    assert.equal(montagem?.hora ?? null, null);
    assert.equal(evento?.hora ?? null, null);
    assert.equal(cronograma([{ tipo: "entrega_no_local", data: "2027-01-27" }])[0]?.hora ?? null, null);
    assert.equal(cronograma([{ tipo: "montagem", data: "2027-01-27" }, { tipo: "entrega_no_local", data: "2027-01-27", hora: "" }])[1]?.hora ?? null, null);
    assert.equal(cronograma([{ tipo: "entrega_no_local", data: "2027-01-27", hora: "08:30" }])[0]?.hora, "08:30");
  });

  it("cada campo do item diz a linha pelo código: o nome se repete entre os tamanhos", () => {
    const linha = (campos: Record<string, unknown>) =>
      entradaDe(PatchDaEdicaoSchema, patch({ itens: [{ sku_code: "BTG-000001", product_name: "Polo", quantity: 1 }, { sku_code: "BTG-000002", product_name: "Polo", quantity: 1, ...campos }] }));
    recusa(() => linha({ client_item_code: "A.01.0809.002", quantity: 0 }), "Informe a quantidade de A.01.0809.002");
    recusa(() => linha({ client_item_code: "A.01.0809.002", quantity: 2_000_000 }), "A quantidade de A.01.0809.002 passa de 1.000.000");
    recusa(() => linha({ sku_code: "s".repeat(121) }), "O código do item 2 passa de 120 caracteres");
    recusa(() => linha({ client_item_code: "A.01.0809.002", product_name: "" }), "Informe o nome de A.01.0809.002");
    recusa(() => linha({ size: "t".repeat(81) }), "O tamanho de BTG-000002 passa de 80 caracteres");
    recusa(() => linha({ category: "c".repeat(121) }), "O tipo de BTG-000002 passa de 120 caracteres");
    recusa(() => linha({ client_item_code: "c".repeat(121) }), "O código do cliente de BTG-000002 passa de 120 caracteres");
  });

  it("o rótulo é o da chave mais longa que é prefixo do caminho, primeiro no mapa da chamada", () => {
    const preco = z
      .object({ preco: z.object({ fechado_cents: z.number().int(), proposta: z.object({ arquivo: z.string().regex(/^eventos\//) }).strict().nullish() }).strict() })
      .strict();
    const mapa = { "preco.fechado_cents": "O preço fechado", "preco.proposta": "A proposta" };
    recusa(() => entradaDe(preco, { preco: {} }, mapa), "Informe o preço fechado");
    recusa(() => entradaDe(preco, { preco: { fechado_cents: 1, proposta: { arquivo: "x.pdf" } } }, mapa), "A proposta inválida");
    recusa(() => entradaDe(CriarEdicaoSchema, { idempotency_key: "cria-teste-1", name: "x".repeat(121) }), "O nome do evento passa de 120 caracteres");
    recusa(() => entradaDe(z.object({ itens: z.array(z.object({ observacao: z.string().max(120) }).strict()) }).strict(), { itens: [{ observacao: "o".repeat(121) }] }, { "itens.<n>.observacao": "A observação do item" }), "A observação do item passa de 120 caracteres");
    const Preco = z.object({ preco: z.object({ proposta: z.object({ arquivo: z.string().regex(/^dc_[0-9a-f]{16}\.pdf$/) }).strict() }).strict() }).strict();
    recusa(() => entradaDe(Preco, { preco: { proposta: { arquivo: "proposta.pdf" } } }, { "preco.proposta": "o arquivo da proposta" }), "O arquivo da proposta inválido");
    recusa(() => entradaDe(Preco, { preco: { proposta: {} } }, { "preco.proposta": "o arquivo da proposta" }), "Informe o arquivo da proposta");
    recusa(() => entradaDe(Preco, { preco: { proposta: { arquivo: "proposta.pdf" } } }), "O campo preco.proposta.arquivo inválido");
  });

  it("o patch tem o tipo Conteudo, o dos campos que a edição aceita", () => {
    const conteudo: Conteudo = entradaDe(PatchDaEdicaoSchema, patch({ label: "2027" })).patch;
    assert.equal(conteudo.label, "2027");
  });

  it("campo fora do schema recusa, também a observação da coleta, que saiu", () => {
    recusaSemFrase(() => entradaDe(PatchDaEdicaoSchema, { ...patch({}), extra: 1 }));
    recusaSemFrase(() => entradaDe(PatchDaEdicaoSchema, patch({ coleta: { quantidade: 2190, observacao: "Buscar no BTG" } })));
    recusaSemFrase(() => entradaDe(CancelarEdicaoSchema, { id: EDICAO, idempotency_key: "cancelar-0001", status: "cancelado" }));
  });

  it("o id do momento é mo_ e 8 hex", () => {
    recusaSemFrase(() => entradaDe(PatchDaEdicaoSchema, patch({ cronograma: [momento("evento", "2027-01-28", "08:00", { id: "mo_xyz" })] })));
    const entrada = entradaDe(PatchDaEdicaoSchema, patch({ cronograma: [momento("evento", "2027-01-28", "08:00", { id: "mo_0a1b2c3d" })] }));
    assert.equal(entrada.patch.cronograma?.[0]?.id, "mo_0a1b2c3d");
  });

  it("o patch traz só os campos que vieram: o ausente não vira null", () => {
    const entrada = entradaDe(PatchDaEdicaoSchema, patch({ observacoes: "Montagem com 2 estoquistas" }));
    assert.deepEqual(Object.keys(entrada.patch), ["observacoes"]);
  });

  it("entradaDoSalvar escolhe o patch quando há id, e a criação sem ele", () => {
    assert.equal("expected_edicao" in entradaDoSalvar(patch({ label: "2027" })), true);
    assert.equal("idempotency_key" in entradaDoSalvar({ idempotency_key: "edicao-0001", name: "B2B Conference DEMO-Banco Cerrado" }), true);
    recusa(() => entradaDoSalvar({ id: EDICAO, patch: {} }), "Informe a versão da edição");
  });

  it("o mesmo item em duas linhas recusa dizendo o nome e o tamanho; SKUs diferentes passam", () => {
    // O packing conta o que foi por SKU: duas linhas do mesmo SKU dobrariam o "foi" da edição.
    const polo = { sku_code: "BTG-POLO-G", client_item_code: "BTG-POLO-G", product_name: "Camiseta polo G", size: "G", quantity: 5 };
    recusa(() => entradaDoSalvar(patch({ itens: [polo, { ...polo, quantity: 3 }] })), "O item Camiseta polo G · G se repete.");
    // Na criação também; sem o tamanho, só o nome; o SKU conta sem os espaços das pontas.
    const bone = { sku_code: "BTG-BONE", product_name: "Boné", quantity: 4 };
    recusa(
      () => entradaDoSalvar({ idempotency_key: "edicao-0001", name: "B2B Conference DEMO-Banco Cerrado", patch: { itens: [bone, polo, { ...bone, sku_code: " BTG-BONE ", quantity: 1 }] } }),
      "O item Boné se repete.",
    );
    // A recusa do campo vem antes: ela diz a linha.
    recusa(() => entradaDoSalvar(patch({ itens: [{ ...polo, quantity: 0 }, polo] })), "Informe a quantidade de BTG-POLO-G");
    assert.equal(entradaDoSalvar(patch({ itens: [polo, { ...polo, sku_code: "BTG-POLO-M", client_item_code: "BTG-POLO-M", size: "M", quantity: 3 }] })).patch?.itens?.length, 2);
  });
});

describe("o que cada status e papel muda no patch", () => {
  const TODOS = ["label", "onde", "cronograma", "itens", "coleta", "observacoes", "evento"];

  it("o rascunho, para o cliente e a coordenação, muda tudo menos o separar até", () => {
    assert.deepEqual([...camposDoPatchPermitidos("rascunho", "cliente")], TODOS);
    assert.deepEqual([...camposDoPatchPermitidos("rascunho", "interno")], TODOS);
  });

  it("depois do envio, só a coordenação muda, e cada vez menos", () => {
    assert.deepEqual([...camposDoPatchPermitidos("enviado", "cliente")], []);
    assert.deepEqual([...camposDoPatchPermitidos("enviado", "owner")], ["label", "onde", "cronograma", "evento"]);
    assert.deepEqual([...camposDoPatchPermitidos("confirmado", "interno")], ["label", "onde", "cronograma", "separar_ate", "evento"]);
    assert.deepEqual([...camposDoPatchPermitidos("separado", "admin")], ["separar_ate"]);
    assert.deepEqual([...camposDoPatchPermitidos("no_evento", "admin")], []);
    assert.deepEqual([...camposDoPatchPermitidos("rascunho", "wms")], []);
  });

  it("a recusa diz o que não muda", () => {
    assert.equal(problemaDoPatch("enviado", "interno", { itens: [] }), "Os itens não mudam depois do envio");
    assert.equal(problemaDoPatch("rascunho", "cliente", { separar_ate: "2027-01-26" }), "O separar até nasce na confirmação");
    assert.equal(problemaDoPatch("enviado", "interno", { separar_ate: "2027-01-26" }), "O separar até nasce na confirmação");
    assert.equal(problemaDoPatch("enviado", "cliente", { observacoes: "Mais um estoquista" }), "A edição não aceita mudança neste status");
    assert.equal(problemaDoPatch("fechado", "admin", {}), "A edição não aceita mudança neste status");
    assert.equal(problemaDoPatch("confirmado", "interno", { separar_ate: "2027-01-26", label: "2027" }), null);
    assert.equal(problemaDoPatch("rascunho", "cliente", { itens: [], observacoes: null }), null);
  });
});

describe("o cronograma gravado: cada tipo fixo uma vez, até cinco outros", () => {
  it("recusa o tipo fixo repetido e o sexto outro", () => {
    const outro = (n: number) => ({ tipo: "outro" as const, rotulo: `Outro ${n}`, data: "2027-01-28", hora: "08:00" });
    assert.equal(
      problemaDaFormaDoCronograma([
        { tipo: "montagem", data: "2027-01-27", hora: "10:00" },
        { tipo: "montagem", data: "2027-01-27", hora: "11:00" },
      ]),
      "O momento Montagem se repete",
    );
    assert.equal(problemaDaFormaDoCronograma(Array.from({ length: 6 }, (_, n) => outro(n))), "O cronograma leva até cinco momentos do tipo outro");
    assert.equal(problemaDaFormaDoCronograma([...Array.from({ length: 5 }, (_, n) => outro(n)), { tipo: "evento", data: "2027-01-28", hora: "08:00" }]), null);
  });
});

describe("problemaParaEnviar", () => {
  it("pede o local, depois um item ou a coleta, depois o cronograma", () => {
    assert.equal(problemaParaEnviar(vista({ onde: { local: null, endereco: null, contato: { nome: null, telefone: null } } })), "Informe o local");
    assert.equal(problemaParaEnviar(vista({ itens: [] })), "Escolha ao menos um item ou informe a coleta no cliente");
    assert.equal(problemaParaEnviar(vista({ cronograma: vista().cronograma.filter((m) => m.tipo !== "evento") })), "Informe a data do evento");
    assert.equal(problemaParaEnviar(vista()), null);
  });

  it("o momento sem hora no dia da entrega não está antes dela: a hora vazia compara só o dia", () => {
    const comMontagem = vista({
      cronograma: [
        ...vista().cronograma.slice(0, 1),
        { id: "mo_00000004", tipo: "montagem", rotulo: null, previsto: { data: "2027-01-27", hora: null, ate: null, local: null, observacao: null }, feito: null },
        ...vista().cronograma.slice(1),
      ],
    });
    assert.equal(comMontagem.cronograma[1]?.previsto.hora, null);
    assert.equal(problemaParaEnviar(comMontagem), null);
  });

  it("a hora da entrega no local é exigida no envio, com itens do estoque e sem eles", () => {
    const semHora = (cronograma: EdicaoView["cronograma"]) =>
      cronograma.map((m) => (m.tipo === "entrega_no_local" ? { ...m, previsto: { ...m.previsto, hora: null } } : m));
    assert.equal(problemaParaEnviar(vista({ cronograma: semHora(vista().cronograma) })), "Informe a data e a hora da entrega no local");
    const soColeta = vista({ itens: [], coleta: { onde: "BTG Faria Lima", quantidade: 30, voltou: null, distribuidos: null } });
    const comColeta = [
      { id: "mo_00000005", tipo: "coleta_no_cliente" as const, rotulo: null, previsto: { data: "2027-01-26", hora: "05:00", ate: null, local: null, observacao: null }, feito: null },
      ...soColeta.cronograma,
    ];
    assert.equal(problemaParaEnviar({ ...soColeta, cronograma: semHora(comColeta) }), "Informe a data e a hora da entrega no local");
    assert.equal(problemaParaEnviar({ ...soColeta, cronograma: comColeta }), null);
  });

  it("só com a coleta, pede a data da coleta no cliente e não pede a entrega", () => {
    const soColeta = vista({ itens: [], coleta: { onde: "BTG Faria Lima", quantidade: 2190, voltou: null, distribuidos: null }, cronograma: [vista().cronograma[1]!] });
    assert.equal(problemaParaEnviar(soColeta), "Informe a data da coleta no cliente");
  });

  it("o mesmo item em duas linhas, gravado antes da recusa do salvar, não se envia: a frase diz o nome e o tamanho, antes do cronograma", () => {
    const polo = vista().itens[0]!;
    assert.equal(problemaParaEnviar(vista({ itens: [polo, { ...polo, quantity: 3 }] })), "O item Polo Masculino Piquet Preto se repete.");
    const poloG = { ...polo, size: "G" };
    const semEvento = vista().cronograma.filter((m) => m.tipo !== "evento");
    assert.equal(problemaParaEnviar(vista({ itens: [poloG, { ...poloG, quantity: 3 }], cronograma: semEvento })), "O item Polo Masculino Piquet Preto · G se repete.");
    assert.equal(problemaParaEnviar(vista({ itens: [poloG, { ...poloG, sku_code: "BTG-000002", size: "M" }] })), null);
  });
});

describe("viewDaEdicao", () => {
  it("converte os carimbos em ISO, os ausentes em null, com o separar até na raiz e o id de cada momento", () => {
    const criada = new Date("2026-11-26T14:32:00.000Z");
    const view = viewDaEdicao(EDICAO, {
      customer_code: "BTG Pactual",
      event_id: "cve_fedcba9876543210",
      event_name: "B2B Conference DEMO-Banco Cerrado",
      status: "rascunho",
      edicao: 1,
      cronograma: [{ id: "mo_0a1b2c3d", tipo: "evento", previsto: { data: "2027-01-28", hora: "08:00", ate: "20:00" }, feito: null }],
      created_by: { uid: "cli-1", name: "Cristiane", role: "cliente" },
      created_at: Timestamp.fromDate(criada),
      updated_at: criada,
    });
    assert.equal(view.id, EDICAO);
    assert.equal(view.created_at, "2026-11-26T14:32:00.000Z");
    assert.equal(view.updated_at, "2026-11-26T14:32:00.000Z");
    assert.equal(view.enviada_em, null);
    assert.equal(view.separar_ate, null);
    assert.equal(view.pedido, null);
    assert.equal(view.retorno, null);
    assert.equal(view.label, null);
    assert.deepEqual(view.onde, { local: null, endereco: null, contato: { nome: null, telefone: null } });
    assert.deepEqual(view.coleta, { onde: null, quantidade: 0, voltou: null, distribuidos: null });
    assert.deepEqual(view.itens, []);
    assert.deepEqual(view.documentos, []);
    assert.deepEqual(view.fotos, []);
    assert.deepEqual(view.equipe, { estoquistas: null, do_cliente: null, veiculo: null, contato_no_local: null });
    assert.deepEqual(view.created_by, { uid: "cli-1", name: "Cristiane", role: "cliente" });
    assert.deepEqual(view.cronograma, [
      { id: "mo_0a1b2c3d", tipo: "evento", rotulo: null, previsto: { data: "2027-01-28", hora: "08:00", ate: "20:00", local: null, observacao: null }, feito: null },
    ]);
  });

  it("o separar até é da raiz, nunca do pedido", () => {
    const view = viewDaEdicao(EDICAO, { status: "confirmado", separar_ate: "2027-01-26", pedido: { request_id: "creq_1", separar_ate: "2027-01-01" } });
    assert.equal(view.separar_ate, "2027-01-26");
    assert.equal(view.pedido?.request_id, "creq_1");
    assert.equal("separar_ate" in (view.pedido ?? {}), false);
  });
});
