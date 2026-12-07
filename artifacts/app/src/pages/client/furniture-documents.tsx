import { useEffect, useState } from "react";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { FurniturePhoto } from "@/lib/furniture-photo";
import { useAnuncio } from "@/lib/carregando/anunciador";
import type { FurnitureSnapshot } from "@/lib/furniture";
import { productName, stockName } from "./furniture-stock";

const currency = (cents: number) =>
  (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const invoiceStatus: Record<string, string> = {
  emitido: "Emitida",
  pago: "Paga",
};

function DocumentStatus({ children }: { children: string }) {
  const anunciar = useAnuncio();
  useEffect(() => anunciar(children), [anunciar, children]);
  return <p>{children}</p>;
}

export function FurnitureInvoices({ data }: { data: FurnitureSnapshot }) {
  const [selected, setSelected] = useState("");
  if (!data.billing)
    return (
      <DocumentStatus>
        A consulta às faturas consolidadas exige acesso financeiro do cliente.
      </DocumentStatus>
    );
  const invoice = data.billing.invoices.find((row) => row.id === selected);
  if (invoice)
    return (
      <>
        <div className="no-print flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => setSelected("")}>
            Voltar às faturas
          </Button>
          <Button onClick={() => window.print()}>Imprimir fatura</Button>
        </div>
        <article className="print-area space-y-4 rounded-lg border bg-card p-5">
          <h2 className="text-xl font-semibold">
            Fatura de armazenagem · {invoice.competencia}
          </h2>
          <p>{invoiceStatus[invoice.status] || invoice.status}</p>
          <table className="w-full text-left text-sm">
            <thead>
              <tr>
                <th>Serviço</th>
                <th>Quantidade</th>
                <th>Total</th>
              </tr>
            </thead>
            <tbody>
              {invoice.linhas.map((line, i) => (
                <tr key={i} className="border-b">
                  <td className="py-2">{line.item}</td>
                  <td>
                    {line.quantidade} {line.unidade}
                  </td>
                  <td>{currency(line.total_cents)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="font-semibold">Total {currency(invoice.total_cents)}</p>
        </article>
      </>
    );
  if (!data.billing.invoices.length) return <p>Nenhuma fatura publicada.</p>;
  return (
    <ul className="divide-y rounded-lg border bg-card px-4">
      {data.billing.invoices.map((row) => (
        <li
          className="flex flex-wrap items-center justify-between gap-2 py-3"
          key={row.id}
        >
          <div>
            <strong>{row.competencia}</strong>
            <div className="text-sm">
              {invoiceStatus[row.status] || row.status} ·{" "}
              {currency(row.total_cents)}
            </div>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setSelected(row.id)}
          >
            Ver fatura
          </Button>
        </li>
      ))}
    </ul>
  );
}

export function ShipmentProof({
  data,
  id,
  customer,
}: {
  data: FurnitureSnapshot;
  id: string;
  customer: string;
}) {
  const [loadedPhoto, setLoadedPhoto] = useState("");
  const [failedPhoto, setFailedPhoto] = useState("");
  const shipment = data.shipments.find(
    (row) =>
      row.id === id &&
      row.status === "delivered" &&
      row.proof &&
      data.stocks.some((stock) => stock.id === row.stock_id),
  );
  const back = (
    <Link
      href="/portal/obras"
      className="text-sm font-medium text-primary-texto underline"
    >
      Voltar às obras e retiradas
    </Link>
  );
  if (!shipment)
    return (
      <>
        {back}
        <DocumentStatus>
          Comprovante indisponível para esta conta.
        </DocumentStatus>
      </>
    );
  const project = data.projects.find((row) => row.id === shipment.project_id);
  const proof = String(shipment.proof);
  const storagePath = proof.startsWith("furniture/");
  const photoBelongsToStock = proof.startsWith(
    `furniture/${customer}/${shipment.stock_id}/photos/`,
  );
  const printable =
    !storagePath ||
    (photoBelongsToStock && loadedPhoto === proof && failedPhoto !== proof);
  const delivered = shipment.delivered_at && new Date(shipment.delivered_at);
  const items: Array<{
    reservation_id: string;
    sku: string;
    quantity: number;
    allocations?: Array<{ balance_id: string; quantity: number }>;
  }> = shipment.items || [shipment];
  return (
    <>
      <div className="no-print flex flex-wrap items-center justify-between gap-2">
        {back}
        <Button
          aria-disabled={!printable}
          onClick={() => {
            if (printable) window.print();
          }}
        >
          Imprimir comprovante
        </Button>
      </div>
      <article
        className="print-area space-y-4 rounded-lg border bg-card p-5"
        aria-label="Comprovante de entrega"
      >
        <div>
          <p>Dutelog · {customer}</p>
          <h2 className="text-xl font-semibold">Comprovante de entrega</h2>
        </div>
        <dl className="grid gap-1 text-sm">
          <div>
            <dt className="inline font-semibold">Remessa </dt>
            <dd className="inline">{shipment.order_number || shipment.id}</dd>
          </div>
          <div>
            <dt className="inline font-semibold">Estoque </dt>
            <dd className="inline">{stockName(data, shipment.stock_id)}</dd>
          </div>
          {project && (
            <div>
              <dt className="inline font-semibold">Obra </dt>
              <dd className="inline">{project.name}</dd>
            </div>
          )}
          <div>
            <dt className="inline font-semibold">Entregue em </dt>
            <dd className="inline">{shipment.destination}</dd>
          </div>
          {delivered && !Number.isNaN(delivered.valueOf()) && (
            <div>
              <dt className="inline font-semibold">Data da entrega </dt>
              <dd className="inline">
                {delivered.toLocaleDateString("pt-BR")}
              </dd>
            </div>
          )}
        </dl>
        <table className="w-full text-left text-sm">
          <thead>
            <tr>
              <th>Produto</th>
              <th>Patrimônio</th>
              <th>Quantidade</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => {
              const tags = (item.allocations || [])
                .map((a) =>
                  data.balances.find(
                    (row) =>
                      row.id === a.balance_id &&
                      row.stock_id === shipment.stock_id,
                  ),
                )
                .filter((row) => row?.asset_id)
                .map((row) => row!.asset_tag || row!.asset_id);
              return (
                <tr
                  key={item.reservation_id || shipment.id}
                  className="border-b"
                >
                  <td className="py-2">{productName(data, item.sku)}</td>
                  <td>{tags.join(", ") || "—"}</td>
                  <td>{item.quantity}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {storagePath ? (
          photoBelongsToStock && failedPhoto !== proof ? (
            <div onLoadCapture={() => setLoadedPhoto(proof)}>
              {loadedPhoto !== proof && (
                <DocumentStatus>Aguardando foto do comprovante.</DocumentStatus>
              )}
              <FurniturePhoto
                path={proof}
                onUnavailable={setFailedPhoto}
                alt="Canhoto de entrega"
                className="max-h-80 object-contain"
              />
            </div>
          ) : (
            <DocumentStatus>
              A foto deste comprovante está indisponível.
            </DocumentStatus>
          )
        ) : (
          <p>Recebimento confirmado por {proof}</p>
        )}
      </article>
    </>
  );
}
