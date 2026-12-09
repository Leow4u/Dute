import { FurniturePhoto, uploadFurniturePhoto } from "@/lib/furniture-photo";
import {
  balanceName,
  CommandForm,
  TextField,
  textValue,
  type PanelProps,
} from "./forms";

import { Dispatch, PlanShipment, shipmentLines } from "./shipment-lines";

const shipmentStatus: Record<string, string> = {
  planned: "Em separação",
  dispatched: "Em trânsito",
  delivered: "Entregue",
  cancelled: "Cancelada",
};

export function Shipments(props: PanelProps) {
  const { snapshot, stock, customer, canWrite, run } = props;
  const shipments = snapshot.shipments.filter((row) => row.stock_id === stock);
  return (
    <section className="grid gap-4">
      {canWrite && <PlanShipment {...props} />}
      <h2 className="text-lg font-semibold">Remessas do estoque</h2>
      {!shipments.length && (
        <p className="text-sm text-muted-foreground">
          Nenhuma remessa para este estoque.
        </p>
      )}
      {shipments.map((row) => (
        <article className="grid gap-3 border-b pb-4" key={row.id}>
          <div>
            <h3 className="font-semibold">
              {[row.order_number, row.destination].filter(Boolean).join(" · ")}
            </h3>
            <p className="text-sm">
              {[
                shipmentStatus[row.status] || row.status,
                row.sku,
                `${row.quantity} un.`,
                row.date &&
                  `Previsão ${String(row.date).split("-").reverse().join("/")}`,
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          </div>
          <ul className="grid gap-1 text-sm">
            {shipmentLines(row).flatMap((item) =>
              item.allocations.map((line) => {
                const balance = snapshot.balances.find(
                  (b) => b.id === line.balance_id,
                );
                return (
                  <li key={item.reservation_id + line.balance_id}>
                    {line.quantity} ×{" "}
                    {balance ? balanceName(balance) : item.sku}
                  </li>
                );
              }),
            )}
          </ul>
          {row.proof &&
            (String(row.proof).startsWith("furniture/") ? (
              <FurniturePhoto
                path={row.proof}
                alt="Comprovante de entrega"
                className="h-24 object-contain"
              />
            ) : (
              <p className="text-sm">Comprovante de entrega · {row.proof}</p>
            ))}
          {canWrite && row.status === "planned" && (
            <div className="grid gap-3 sm:grid-cols-2">
              <Dispatch {...props} shipment={row} />
              <CommandForm
                title="Cancelar separação"
                submit="Cancelar remessa"
                onSave={() => run("shipment.cancel", { shipment_id: row.id })}
              >
                <label className="flex gap-2 text-sm">
                  <input required type="checkbox" />
                  Confirmar cancelamento
                </label>
              </CommandForm>
            </div>
          )}
          {canWrite && row.status === "dispatched" && (
            <CommandForm
              title="Recebimento no destino"
              submit="Confirmar entrega"
              onSave={async (form) => {
                const image = form.get("proof") as File | null;
                const proof = image?.size
                  ? await uploadFurniturePhoto(customer, stock, image)
                  : textValue(form, "recipient");
                if (!proof)
                  throw new Error(
                    "Informe o recebedor ou anexe o comprovante de entrega.",
                  );
                return run("shipment.deliver", { shipment_id: row.id, proof });
              }}
            >
              <TextField
                label="Nome do recebedor ou referência do canhoto"
                name="recipient"
              />
              <TextField
                label="Foto do comprovante"
                name="proof"
                type="file"
                accept="image/jpeg,image/png,image/webp"
              />
            </CommandForm>
          )}
        </article>
      ))}
    </section>
  );
}
