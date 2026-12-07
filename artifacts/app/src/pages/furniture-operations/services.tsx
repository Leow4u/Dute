import { useState } from "react";
import { LocationField } from "./location";

import { FurniturePhoto, uploadFurniturePhoto } from "@/lib/furniture-photo";
import {
  balanceName,
  CommandForm,
  ConditionField,
  Field,
  QuantityField,
  selectClass,
  TextField,
  textValue,
  type PanelProps,
} from "./forms";

const kinds: Record<string, string> = {
  return: "Devolução",
  maintenance: "Manutenção",
  discard: "Descarte",
};
const states: Record<string, string> = {
  requested: "Aguardando triagem",
  awaiting_authorization: "Aguardando autorização",
  authorized: "Autorizado",
  completed: "Concluído",
  cancelled: "Cancelado",
};

function NewService({ snapshot, stock, run }: PanelProps) {
  const [kind, setKind] = useState("maintenance");
  const [shipmentId, setShipmentId] = useState("");
  const deliveries = snapshot.shipments.filter(
    (row) => row.stock_id === stock && row.status === "delivered",
  );
  const shipment = deliveries.find((row) => row.id === shipmentId);
  const sources = new Set<string>(
    (shipment?.allocations ?? []).map(
      (line: { balance_id: string }) => line.balance_id,
    ),
  );
  const balances = snapshot.balances.filter(
    (row) =>
      row.stock_id === stock &&
      (kind === "return" ? sources.has(row.id) : row.quantity > 0),
  );
  return (
    <CommandForm
      title="Abrir serviço"
      submit="Registrar solicitação"
      onSave={(form) =>
        run("service.request", {
          stock_id: stock,
          balance_id: textValue(form, "balance_id"),
          quantity: Number(form.get("quantity")),
          kind,
          notes: textValue(form, "notes"),
          ...(kind === "return" && { shipment_id: shipmentId }),
        })
      }
    >
      <Field label="Serviço">
        <select
          className={selectClass}
          value={kind}
          onChange={(e) => {
            setKind(e.target.value);
            setShipmentId("");
          }}
        >
          {Object.entries(kinds).map(([value, label]) => (
            <option value={value} key={value}>
              {label}
            </option>
          ))}
        </select>
      </Field>
      {kind === "return" && (
        <Field label="Remessa entregue">
          <select
            value={shipmentId}
            className={selectClass}
            onChange={(e) => setShipmentId(e.target.value)}
            required
          >
            <option value="">Selecione a remessa de origem</option>
            {deliveries.map((row) => (
              <option key={row.id} value={row.id}>
                {[row.order_number || row.id, row.destination, row.sku]
                  .filter(Boolean)
                  .join(" · ")}
              </option>
            ))}
          </select>
        </Field>
      )}
      <Field label="Item">
        <select
          key={kind + shipmentId}
          className={selectClass}
          name="balance_id"
          defaultValue=""
          required
        >
          <option value="">Selecione o item</option>
          {balances.map((row) => (
            <option key={row.id} value={row.id}>
              {balanceName(row)}
            </option>
          ))}
        </select>
      </Field>
      <QuantityField />
      <TextField
        label={kind === "discard" ? "Motivo do descarte" : "Observações"}
        name="notes"
        required={kind === "discard"}
      />
    </CommandForm>
  );
}

export function Services(props: PanelProps) {
  const { snapshot, stock, customer, canWrite, run } = props;
  const services = snapshot.services.filter((row) => row.stock_id === stock);
  return (
    <section className="grid gap-4">
      {canWrite && <NewService {...props} />}
      <h2 className="text-lg font-semibold">Fila de serviços</h2>
      {services.length === 0 && (
        <p className="text-sm text-muted-foreground">
          Nenhum serviço para este estoque.
        </p>
      )}
      {services.map((row) => {
        const open = [
          "requested",
          "awaiting_authorization",
          "authorized",
        ].includes(row.status);
        const discard = row.kind === "discard";
        const balance = snapshot.balances.find((b) => b.id === row.balance_id);
        return (
          <article key={row.id} className="grid gap-3 border-b pb-4">
            <div>
              <h3 className="font-semibold">
                {kinds[row.kind]} ·{" "}
                {balance ? balanceName(balance) : row.sku || row.balance_id}
              </h3>
              <p className="text-sm">
                {states[row.status] || row.status} · {row.quantity} un.
              </p>
              {row.notes && <p className="text-sm">{row.notes}</p>}
              {row.photo && (
                <FurniturePhoto
                  path={row.photo}
                  alt="Foto da triagem"
                  className="mt-2 h-24 object-contain"
                />
              )}
            </div>
            {snapshot.admin && row.status === "awaiting_authorization" && (
              <CommandForm
                title="Autorização de descarte"
                submit="Autorizar descarte"
                onSave={() => run("service.authorize", { service_id: row.id })}
              >
                <label className="flex gap-2 text-sm sm:col-span-2">
                  <input required type="checkbox" />
                  Confirmo a autorização do descarte deste item.
                </label>
              </CommandForm>
            )}
            {canWrite && open && (
              <div className="grid gap-3 lg:grid-cols-2">
                {(row.status === "authorized" ||
                  (!discard && row.status === "requested")) && (
                  <CommandForm
                    title={discard ? "Execução do descarte" : "Triagem do item"}
                    submit={discard ? "Registrar descarte" : "Concluir triagem"}
                    onSave={async (form) => {
                      const image = form.get("photo") as File | null;
                      const photo = image?.size
                        ? await uploadFurniturePhoto(customer, stock, image)
                        : undefined;
                      return run("service.complete", {
                        service_id: row.id,
                        notes: textValue(form, "notes"),
                        ...(!discard && {
                          location: textValue(form, "location"),
                          condition: form.get("condition"),
                          photo,
                        }),
                      });
                    }}
                  >
                    {!discard && (
                      <>
                        <ConditionField />
                        <LocationField
                          customer={customer}
                          label="Posição de guarda"
                          initial={balance?.location}
                        />
                        <TextField
                          label="Foto da triagem"
                          name="photo"
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          required
                        />
                      </>
                    )}
                    <TextField label="Observações da conclusão" name="notes" />
                  </CommandForm>
                )}
                {(row.status !== "authorized" || snapshot.admin) && (
                  <CommandForm
                    title="Cancelar serviço"
                    submit="Confirmar cancelamento"
                    onSave={(form) =>
                      run("service.cancel", {
                        service_id: row.id,
                        notes: textValue(form, "notes"),
                      })
                    }
                  >
                    <TextField label="Motivo" name="notes" required />
                  </CommandForm>
                )}
              </div>
            )}
          </article>
        );
      })}
    </section>
  );
}
