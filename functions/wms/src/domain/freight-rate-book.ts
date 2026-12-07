import { isDeepStrictEqual } from "node:util";
import { z } from "genkit";
import { HttpsError } from "firebase-functions/https";
import { FieldValue, type Firestore } from "firebase-admin/firestore";
import { customerCodeProblem } from "./customer-profile.js";
import { stocksForFreightRates } from "./customer-stocks.js";

const states =
  "AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO".split(
    " ",
  );
const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const date = new Date(value + "T12:00:00Z");
    return (
      Number.isFinite(date.getTime()) &&
      date.toISOString().slice(0, 10) === value
    );
  });
const cents = z.number().int().min(0).max(100_000_000_000);
const postal = z
  .string()
  .regex(/^\d{8}$/)
  .nullable();
const code = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .refine((s) => !customerCodeProblem(s));
const band = z
  .object({
    up_to: z.number().positive().max(1e9).nullable(),
    flat_cents: cents,
    unit_cents: cents,
  })
  .strict();
const rule = z
  .object({
    id: z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/),
    name: z.string().trim().min(1).max(100),
    stock_id: z
      .string()
      .regex(/^[a-zA-Z0-9_-]{1,128}$/)
      .nullable(),
    purpose: z.enum(["all", "online", "delivery", "replenishment"]),
    destination_state: z
      .string()
      .refine((v) => states.includes(v))
      .nullable(),
    postal_from: postal,
    postal_to: postal,
    valid_from: day,
    valid_until: day.nullable(),
    basis: z.enum(["fixed", "weight_kg", "length_cm", "volume_m3"]),
    bands: z.array(band).min(1).max(60),
  })
  .strict();
export type FreightRate = z.infer<typeof rule>;

export function specificity(r: FreightRate) {
  // Uma tarifa geral é o fallback. Empates entre regras aplicáveis exigem correção no cadastro.
  return (
    Number(!!r.stock_id) +
    Number(r.purpose !== "all") +
    Number(!!r.destination_state) +
    Number(!!r.postal_from)
  );
}

function overlaps(a: FreightRate, b: FreightRate) {
  return (
    specificity(a) === specificity(b) &&
    (!a.stock_id || !b.stock_id || a.stock_id === b.stock_id) &&
    (a.purpose === "all" || b.purpose === "all" || a.purpose === b.purpose) &&
    (!a.destination_state ||
      !b.destination_state ||
      a.destination_state === b.destination_state) &&
    (!a.valid_until || b.valid_from <= a.valid_until) &&
    (!b.valid_until || a.valid_from <= b.valid_until) &&
    (!a.postal_from ||
      !b.postal_from ||
      (a.postal_from <= b.postal_to! && b.postal_from <= a.postal_to!))
  );
}
const invalid = (reason: string): never => {
  throw new HttpsError("invalid-argument", reason);
};
export function checkFreightRates(rates: FreightRate[]) {
  const ids = new Set<string>();
  for (const [index, r] of rates.entries()) {
    if (ids.has(r.id)) invalid("Há duas tarifas com o mesmo identificador.");
    ids.add(r.id);
    if (r.valid_until && r.valid_until < r.valid_from)
      invalid("Confira o fim da vigência de " + r.name + ".");
    if (
      Boolean(r.postal_from) !== Boolean(r.postal_to) ||
      (r.postal_from && r.postal_from > r.postal_to!)
    )
      invalid("Confira o intervalo de CEP em " + r.name + ".");
    if (
      r.basis === "fixed" &&
      (r.bands.length !== 1 ||
        r.bands[0].up_to !== null ||
        r.bands[0].unit_cents !== 0)
    )
      invalid("Tarifa fixa deve ter apenas o valor por pedido.");
    let previous = 0;
    for (const b of r.bands) {
      if ((b.up_to !== null && b.up_to <= previous) || previous === Infinity)
        invalid("Ordene as faixas de " + r.name + " pelo limite superior.");
      previous = b.up_to ?? Infinity;
    }
    const other = rates.slice(0, index).find((old) => overlaps(old, r));
    if (other)
      invalid(
        "As tarifas " +
          r.name +
          " e " +
          other.name +
          " coincidem no mesmo período e destino.",
      );
  }
}

export const freightRateBooks = "freight_rate_books";
const listSchema = z.object({ customer_code: code }).strict();
const saveSchema = listSchema
  .extend({
    expected_version: z.number().int().min(0),
    rates: z.array(rule).max(120),
  })
  .strict();
type Actor = { role: string; uid: string };
function authorize(actor: Actor) {
  if (!["admin", "owner", "comercial", "financeiro"].includes(actor.role))
    throw new HttpsError(
      "permission-denied",
      "A tabela de fretes é de uso comercial e financeiro.",
    );
}
export async function listFreightRatesFor(
  db: Firestore,
  actor: Actor,
  raw: unknown,
) {
  authorize(actor);
  const result = listSchema.safeParse(raw);
  if (!result.success) return invalid("Selecione o cliente.");
  const customer = result.data.customer_code;
  return db.runTransaction(
    async (tx) => {
      const [doc, stocks] = await Promise.all([
        tx.get(db.collection(freightRateBooks).doc(customer)),
        stocksForFreightRates(tx, db, customer),
      ]);
      return {
        version: Number(doc.get("version") ?? 0),
        rates: (doc.get("rates") ?? []) as FreightRate[],
        stocks,
      };
    },
    { readOnly: true },
  );
}
export async function saveFreightRatesFor(
  db: Firestore,
  actor: Actor,
  raw: unknown,
) {
  authorize(actor);
  const result = saveSchema.safeParse(raw);
  if (!result.success)
    return invalid(
      "Confira o cliente, as datas, os valores e as faixas da tarifa.",
    );
  const { customer_code: customer, rates, expected_version } = result.data;
  checkFreightRates(rates);
  // O limite de documentos do Firestore inclui nomes de campos e estruturas aninhadas.
  if (Buffer.byteLength(JSON.stringify(rates), "utf8") > 650_000)
    return invalid("A tabela excede o tamanho permitido.");
  return db.runTransaction(async (tx) => {
    const ref = db.collection(freightRateBooks).doc(customer);
    const [doc, stocks] = await Promise.all([
      tx.get(ref),
      stocksForFreightRates(tx, db, customer),
    ]);
    if (
      rates.some(
        (r) => r.stock_id && !stocks.some((s) => s.stock_id === r.stock_id),
      )
    )
      return invalid("Um dos estoques não pertence ao cliente.");
    const current = Number(doc.get("version") ?? 0);
    // Resposta perdida depois da gravação: a mesma edição já produziu sua versão.
    if (
      expected_version + 1 === current &&
      doc.get("updated_by") === actor.uid &&
      isDeepStrictEqual(doc.get("rates"), rates)
    ) {
      return { version: current, rates, stocks };
    }
    if (expected_version !== current)
      throw new HttpsError(
        "aborted",
        "A tabela mudou. Atualize antes de salvar.",
      );
    const version = current + 1;
    const changes = {
      customer_code: customer,
      version,
      rates,
      updated_by: actor.uid,
      updated_at: FieldValue.serverTimestamp(),
    };
    tx.set(ref, changes);
    tx.create(ref.collection("versions").doc(String(version)), changes);
    return { version, rates, stocks };
  });
}
