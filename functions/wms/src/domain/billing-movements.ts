import {
  Timestamp,
  type DocumentData,
  type Query,
  type QueryDocumentSnapshot,
  type Transaction,
} from "firebase-admin/firestore";
import { competenciaOfInstant } from "../billing.js";

const dateFields = ["occurred_at", "data"] as const;
const billingFields = [
  ...dateFields,
  "source",
  "billable",
  "tipo_mov",
  "sinal",
  "sign",
  "quantity",
  "qtde",
  "stock_id",
  "reversed_at",
  "cancelled_at",
  "canceled_at",
  "status",
  "receipt_id",
  "receipt_number",
];
const latestString = "\u{10ffff}";
const latestTimestamp = new Timestamp(253402300799, 999999999);

export function billingMovementDate(row: DocumentData): string {
  const value = row.occurred_at ?? row.data;
  if (typeof value === "string") return value;
  return typeof value?.toDate === "function"
    ? value.toDate().toISOString()
    : "";
}

/** O WMS grava ISO; a importação também admite data local e Timestamp. A
 *  janela folgada inclui mudanças de mês com offset, datas sem dia e datas que
 *  o parser legado normalizava. A decisão final é sempre competenciaOfInstant. */
export async function readBillingMovements(
  base: Query,
  tx: Transaction | undefined,
  period: string,
  checkLater: boolean,
  insuredStocks?: string[],
) {
  const start = new Date(period + "-01T00:00:00Z");
  const end = new Date(start);
  const targetMonth = start.getUTCFullYear() * 12 + start.getUTCMonth();
  start.setUTCDate(-3);
  end.setUTCMonth(end.getUTCMonth() + 1, 3);
  const rows = new Map<string, DocumentData>();
  const read = (q: Query) => (tx ? tx.get(q) : q.get());
  let laterActivity = false;
  function isLater(row: DocumentData, competence: string | null) {
    return (
      !!competence &&
      competence > period &&
      (!insuredStocks ||
        insuredStocks.includes(String(row.stock_id ?? "store")))
    );
  }
  function consider(doc: QueryDocumentSnapshot) {
    const row = doc.data(),
      competence = competenciaOfInstant(billingMovementDate(row));
    if (competence === period && row.billable !== false)
      rows.set(doc.id, { ...row, id: doc.id });
    if (checkLater && isLater(row, competence)) laterActivity = true;
  }
  async function collect(q: Query) {
    for (const doc of (await read(q.select(...billingFields))).docs)
      consider(doc);
  }
  // Um cadastro pequeno cabe inteiro em uma leitura. Só consulta os índices
  // dos dois formatos quando há de fato um histórico maior para descartar.
  const small = await read(base.select(...billingFields).limit(25));
  if (small.size < 25) {
    small.docs.forEach(consider);
    return { movements: [...rows.values()], laterActivity };
  }

  if (start.getUTCFullYear() < 1 || end.getUTCFullYear() > 9999) {
    // Os timestamps do Firestore têm limites próprios nas competências extremas.
    await collect(base);
    return { movements: [...rows.values()], laterActivity };
  }
  const fromText = start.toISOString().slice(0, 10);
  const toText = end.toISOString().slice(0, 10);
  async function readField(field: (typeof dateFields)[number]) {
    const sorted = base.orderBy(field, "desc");
    // A API legada aceitava texto com espaços e alguns formatos com fuso
    // que não ordenam como ISO. Procura esses valores fora da janela pelo
    // índice, pulando anos ou meses ISO inteiros com um cursor de prefixo.
    // Assim datas antigas continuam cobradas sem migrar os documentos.
    async function exceptionalDates(lower: string, upper: string) {
      let cursor = upper;
      while (cursor > lower) {
        const first = await read(
          sorted
            .where(field, ">=", lower)
            .where(field, "<", cursor)
            .select(field)
            .limit(1),
        );
        if (first.empty) return;
        const raw: string = first.docs[0]!.get(field);
        const yyyy = /^([1-9]\d{3})-/.exec(raw);
        const yyyyMm = /^([1-9]\d{3}-(?:0[1-9]|1[0-2])-)/.exec(raw);
        const january = yyyy ? Number(yyyy[1]) * 12 : targetMonth;
        if (yyyy && (targetMonth < january - 1 || targetMonth > january + 12)) {
          cursor = yyyy[0];
        } else if (yyyyMm) {
          cursor = yyyyMm[0];
        } else {
          const competence = competenciaOfInstant(raw);
          if (
            competence === period ||
            (checkLater && !laterActivity && competence && competence > period)
          )
            await collect(base.where(field, "==", raw));
          cursor = raw;
        }
      }
    }
    await Promise.all([
      collect(sorted.where(field, ">=", start).where(field, "<", end)),
      collect(sorted.where(field, ">=", fromText).where(field, "<", toText)),
      exceptionalDates("", fromText),
      exceptionalDates(toText, latestString),
    ]);
  }
  await Promise.all(dateFields.map(readField));

  // A existência de movimento posterior em estoque segurado invalida o custo
  // histórico. A primeira ocorrência basta; mesmo movimentos não faturáveis
  // podem ter mudado o saldo. A prioridade de occurred_at também vale aqui.
  async function findLater(q: Query) {
    const projection = q.select(...dateFields, "stock_id").limit(32);
    let page = projection;
    while (!laterActivity) {
      const found = await read(page);
      if (
        found.docs.some((doc) => {
          const row = doc.data();
          return isLater(row, competenciaOfInstant(billingMovementDate(row)));
        })
      )
        laterActivity = true;
      if (found.size < 32 || laterActivity) return;
      page = projection.startAfter(found.docs[found.docs.length - 1]!);
    }
  }
  if (checkLater && !laterActivity && insuredStocks?.length !== 0) {
    await Promise.all(
      dateFields.flatMap((field) => {
        const sorted = base.orderBy(field, "desc");
        return [
          findLater(
            sorted.where(field, ">=", end).where(field, "<=", latestTimestamp),
          ),
          findLater(
            sorted.where(field, ">=", toText).where(field, "<", latestString),
          ),
        ];
      }),
    );
  }
  // A soma e a revisão conservam a ordem por ID usada na leitura original.
  const movements = [...rows.values()].sort((a, b) =>
    Buffer.compare(Buffer.from(a.id), Buffer.from(b.id)),
  );
  return { movements, laterActivity };
}
