import { createHash } from "node:crypto";
import { FieldPath, FieldValue, type DocumentData, type Firestore, type Transaction } from "firebase-admin/firestore";

import { execucaoLida } from "./execucao.js";
import { osLida, SERVICE_ORDERS_COLLECTION, type VeiculoDaOs } from "./os.js";
import { lerPlacaVinculada } from "./rastreamento-leitura.js";
import { minutosAteChegada, rastreioSimulado, type FonteDeRastreio, type LeituraDeRastreio } from "./rastreio.js";

type VeiculoRastreado = {
  veiculo_id: string;
  placa_consultada?: string;
  fonte: LeituraDeRastreio["fonte"];
  estado: LeituraDeRastreio["estado"];
  posicao: LeituraDeRastreio["posicao"];
  previsao_minutos: number | null;
};
const intervaloMs = 60_000;

function ordemAtiva(numero: string, dados?: DocumentData) {
  if (dados?.status !== "em_execucao" || !/^\d{5,8}-\d{2}$/.test(numero)) return null;
  try {
    const os = osLida(numero, dados);
    if (!os.customer_code || !os.veiculos.length) return null;
    const ultima = execucaoLida(dados).etapas.at(-1);
    // A janela atende esta OS. No trecho até a origem, o início da janela é a previsão planejada.
    const hora = os.janela?.inicio;
    const chegada = ultima?.etapa === "saida_patio" && os.janela && hora
      ? new Date(os.janela.data + "T" + hora + ":00-03:00").getTime() : NaN;
    const previsaoChegada = Number.isFinite(chegada) ? new Date(chegada).toISOString() : null;
    const vinculo = JSON.stringify([os.customer_code, os.veiculos.map((v) => [v.veiculo_id, v.placa]).sort()]);
    const trecho = JSON.stringify([ultima?.etapa, ultima?.instante, os.janela]);
    return { numero, codigo: os.customer_code, veiculos: os.veiculos, previsaoChegada, vinculo, trecho };
  } catch {
    return null;
  }
}

type Ordem = NonNullable<ReturnType<typeof ordemAtiva>>;

type ConsultaDoVeiculo = { veiculo: VeiculoDaOs; placa?: string | null; leitura: VeiculoRastreado | null };

function projecoes(db: Firestore, numero: string) {
  return { interna: db.collection("os_rastreio").doc(numero), publica: db.collection("client_os_previsao").doc(numero) };
}

/** A OS atual prevalece sobre eventos repetidos ou entregues fora de ordem. */
export async function limparRastreioObsoleto(db: Firestore, numero: string) {
  return db.runTransaction(async (tx) => {
    const os = await tx.get(db.collection(SERVICE_ORDERS_COLLECTION).doc(numero));
    const { interna, publica } = projecoes(db, numero);
    const [privado, publico] = await tx.getAll(interna, publica);
    const atual = ordemAtiva(numero, os.data());
    if (atual && privado.get("vinculo") === atual.vinculo) {
      if (privado.get("trecho") === atual.trecho) return;
      // O trecho mudou, mas a posição já lida continua pertencendo ao veículo desta OS.
      const veiculos: VeiculoRastreado[] = privado.get("veiculos");
      tx.update(interna, { trecho: atual.trecho, veiculos: veiculos.map((v) => ({ ...v, previsao_minutos: null })) });
    } else if (privado.exists) {
      tx.delete(interna);
    }
    if (publico.exists) tx.delete(publica);
  });
}

export function mudouVinculoDoRastreio(numero: string, antes?: DocumentData, depois?: DocumentData) {
  const anterior = ordemAtiva(numero, antes);
  const atual = ordemAtiva(numero, depois);
  return anterior?.vinculo !== atual?.vinculo || anterior?.trecho !== atual?.trecho;
}

/** A reserva por placa cobre execuções concorrentes e novas tentativas, inclusive após falha do provedor. */
async function reservarConsulta(db: Firestore, placa: string, ordem: Ordem) {
  const id = createHash("sha256").update(placa).digest("hex");
  const lock = db.collection("os_rastreio_consultas").doc(id);
  return db.runTransaction(async (tx) => {
    const [controle, atual] = await tx.getAll(lock, db.collection(SERVICE_ORDERS_COLLECTION).doc(ordem.numero));
    if (ordemAtiva(ordem.numero, atual.data())?.vinculo !== ordem.vinculo) return false;
    const anterior = controle.get("consultada_em")?.toMillis();
    if (typeof anterior === "number" && controle.readTime.toMillis() - anterior < intervaloMs) return false;
    tx.set(lock, { consultada_em: FieldValue.serverTimestamp() });
    return true;
  });
}

async function persistir(tx: Transaction, db: Firestore, ordem: Ordem, agora: Date, consultas: ConsultaDoVeiculo[]) {
  const { interna, publica } = projecoes(db, ordem.numero);
  const [os, salvo] = await tx.getAll(db.collection(SERVICE_ORDERS_COLLECTION).doc(ordem.numero), interna);
  const atual = ordemAtiva(ordem.numero, os.data());
  if (!atual || atual.vinculo !== ordem.vinculo) return;
  const atualizado = agora.toISOString();
  if (salvo.get("atualizado_em") >= atualizado && salvo.get("vinculo") === ordem.vinculo) return;
  const mesmosVinculos = salvo.get("vinculo") === ordem.vinculo;
  const anteriores: VeiculoRastreado[] = mesmosVinculos ? salvo.get("veiculos") ?? [] : [];
  const veiculos: VeiculoRastreado[] = [];
  let mudou = false;
  for (const consulta of consultas) {
    if (consulta.placa && await lerPlacaVinculada(db, consulta.veiculo, tx) !== consulta.placa) {
      mudou = true;
      continue;
    }
    const anterior = anteriores.find((v) => v.veiculo_id === consulta.veiculo.veiculo_id);
    if (!consulta.leitura && anterior && anterior.placa_consultada === consulta.placa) {
      // Ao reter um ponto, mantenha também o horário absoluto da estimativa.
      const decorrido = (agora.getTime() - Date.parse(salvo.get("atualizado_em"))) / 60_000;
      const restante = anterior.previsao_minutos === null || salvo.get("trecho") !== atual.trecho
        ? -1 : Math.ceil(anterior.previsao_minutos - decorrido);
      veiculos.push({ ...anterior, previsao_minutos: restante >= 0 ? restante : null });
    } else if (consulta.leitura) {
      veiculos.push(consulta.placa ? { ...consulta.leitura, placa_consultada: consulta.placa } : consulta.leitura);
      mudou = true;
    } else if (anterior) {
      mudou = true;
    }
  }
  if (!mudou) return;
  // Uma consulta iniciada antes da chegada ainda pode atualizar a posição. A previsão é do trecho anterior.
  if (atual.trecho !== ordem.trecho) {
    for (const veiculo of veiculos) veiculo.previsao_minutos = null;
  }
  tx.set(interna, { customer_code: ordem.codigo, vinculo: ordem.vinculo, trecho: atual.trecho, atualizado_em: atualizado, veiculos });
  const minutos = veiculos.flatMap((v) => v.previsao_minutos === null ? [] : [v.previsao_minutos]);
  const previsao = minutos.length ? new Date(agora.getTime() + Math.max(...minutos) * 60_000).toISOString() : null;
  tx.set(publica, { customer_code: ordem.codigo, previsao_chegada: previsao });
}

/** Uma única leitura externa por placa, mesmo quando várias OS usam o mesmo veículo. */
export async function sincronizarRastreio(db: Firestore, fonte: FonteDeRastreio, agora = new Date()) {
  const consultas = new Map<string, Promise<LeituraDeRastreio | null>>();
  let falhas = 0;
  async function consultarPlaca(placa: string, ordem: Ordem): Promise<LeituraDeRastreio | null> {
    if (!await reservarConsulta(db, placa, ordem)) return null;
    return fonte.consultar({ numero: ordem.numero, placa, previsaoChegada: ordem.previsaoChegada }, agora);
  }

  async function processar(ordem: Ordem) {
    const resultados: ConsultaDoVeiculo[] = [];
    for (const veiculo of ordem.veiculos) {
      let leitura: LeituraDeRastreio | null;
      let placa: string | null = null;
      if (fonte.fonte === "simulado") {
        leitura = await fonte.consultar(ordem, agora);
      } else {
        placa = await lerPlacaVinculada(db, veiculo);
        if (!placa) {
          resultados.push({ veiculo, leitura: { veiculo_id: veiculo.veiculo_id, fonte: fonte.fonte, estado: "indisponivel", posicao: null, previsao_minutos: null } });
          continue;
        }
        let consulta = consultas.get(placa);
        if (!consulta) {
          consulta = consultarPlaca(placa, ordem);
          consultas.set(placa, consulta);
        }
        try {
          leitura = await consulta;
        } catch {
          falhas++;
          leitura = null;
        }
        if (!leitura) {
          // Preserva o ponto e a hora originais em falha transitória ou disputa da reserva.
          resultados.push({ veiculo, placa, leitura: null });
          continue;
        }
        // Um retorno simulado depende da OS, mesmo quando o veículo está em duas OS.
        if (leitura.fonte === "simulado") leitura = await rastreioSimulado.consultar(ordem, agora);
      }
      const minutos = leitura.fonte === "infleet" ? minutosAteChegada(ordem.previsaoChegada, agora) : leitura.previsaoMinutos;
      resultados.push({ veiculo, placa, leitura: { veiculo_id: veiculo.veiculo_id, fonte: leitura.fonte, estado: leitura.estado, posicao: leitura.posicao, previsao_minutos: minutos } });
    }
    await db.runTransaction((tx) => persistir(tx, db, ordem, agora, resultados));
  }

  const ativas = db.collection(SERVICE_ORDERS_COLLECTION).where("status", "==", "em_execucao").orderBy(FieldPath.documentId()).limit(40);
  let cursor: string | undefined;
  while (true) {
    const pagina = await (cursor ? ativas.startAfter(cursor) : ativas).get();
    for (let i = 0; i < pagina.size; i += 4) {
      const lote = pagina.docs.slice(i, i + 4).flatMap((doc) => {
        const ordem = ordemAtiva(doc.id, doc.data());
        return ordem ? [processar(ordem)] : [];
      });
      const encerradas = await Promise.allSettled(lote);
      falhas += encerradas.filter((item) => item.status === "rejected").length;
    }
    if (pagina.size < 40) break;
    cursor = pagina.docs.at(-1)!.id;
  }
  // Uma OS encerrada ou excluída sai da consulta de ativas. Se o evento de limpeza
  // se perder, a rodada seguinte ainda encontra a projeção. O cursor de documento
  // desempata o mesmo instante e continua válido depois de apagar a projeção.
  const antigas = db.collection("os_rastreio").where("atualizado_em", "<", agora.toISOString())
    .orderBy("atualizado_em").select("atualizado_em").limit(40);
  let pendentes = antigas;
  while (true) {
    const pagina = await pendentes.get();
    const limpezas = await Promise.allSettled(pagina.docs.map((doc) => limparRastreioObsoleto(db, doc.id)));
    falhas += limpezas.filter((item) => item.status === "rejected").length;
    if (pagina.size < 40) break;
    pendentes = antigas.startAfter(pagina.docs[pagina.size - 1]);
  }
  if (falhas) throw new Error("Houve " + falhas + " falha(s) na atualização do rastreamento.");
}
