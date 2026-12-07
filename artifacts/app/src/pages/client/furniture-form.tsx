import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";

import { BotaoDeAcao } from "@/components/ui/botao-de-acao";
import {
  Dialog,
  DialogContent,
  DialogCancelar,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useAppUser } from "@/lib/auth";
import {
  WithdrawalItems,
  readWithdrawalDraft,
  saveWithdrawalDraft,
  stockReservationLines,
  withdrawalFromFields,
} from "./furniture-withdrawal";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { FurnitureSnapshot } from "@/lib/furniture";
import {
  available,
  canMove,
  conditionNames,
  eligibleAsset,
  unclaimedReturn,
  productName,
  stockName,
  stockForForm,
  type FurnitureForm,
} from "./furniture-stock";

export const selectClass =
  "h-10 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring";
export function FurnitureField({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <label className="grid gap-1.5 text-sm font-medium">
      {label}
      {children}
    </label>
  );
}

function titleFor(form: FurnitureForm) {
  switch (form.kind) {
    case "project":
      return "Criar obra";
    case "notice":
      return "Avisar envio";
    case "reserve":
      return "Reservar material";
    case "release":
      return "Liberar reserva";
    case "withdraw":
      return "Solicitar retirada";
    case "cancel":
      return "Cancelar retirada";
    case "cancelService":
      return "Cancelar serviço";
    case "service":
      return form.shipment ? "Solicitar devolução" : "Solicitar serviço";
  }
}

export type SubmitFurniture = (
  action: string,
  data: Record<string, unknown>,
) => Promise<unknown>;

export function FurnitureDialog({
  form,
  snapshot,
  submit,
  close,
}: {
  form: FurnitureForm;
  snapshot: FurnitureSnapshot;
  submit: SubmitFurniture;
  close: (message?: string) => void;
}) {
  const { user } = useAppUser();
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const confirm = useRef<HTMLButtonElement>(null);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [error, setError] = useState("");
  const [condition, setCondition] = useState("");
  const [asset, setAsset] = useState(
    form.kind === "reserve" ? form.asset || "" : "",
  );
  const [kind, setKind] = useState(
    form.kind === "service" && form.shipment ? "return" : "maintenance",
  );
  const stock = stockForForm(form);
  const reservation = "reservation" in form ? form.reservation : null;
  const project = snapshot.projects.find(
    (row) => row.id === reservation?.project_id,
  );
  const withdrawalKey =
    form.kind === "withdraw" && user
      ? "furniture.withdraw." +
        JSON.stringify([
          user.uid,
          user.publicMetadata.customer_code,
          stock,
          form.reservation.project_id ?? null,
        ])
      : "";
  const [draft] = useState(() => readWithdrawalDraft(withdrawalKey));
  const lines = reservation ? stockReservationLines(snapshot, reservation) : [];
  const trips = Array.from(
    new Map(
      snapshot.shipments
        .filter(
          (row) =>
            row.status === "planned" &&
            row.trip_id &&
            (row.project_id ?? null) === (reservation?.project_id ?? null),
        )
        .map((row) => [row.trip_id, row]),
    ).values(),
  );
  const balances =
    form.kind === "reserve"
      ? snapshot.balances.filter(
          (row) =>
            row.stock_id === stock &&
            row.sku === form.sku &&
            (available(row) > 0 || eligibleAsset(snapshot, row)),
        )
      : [];
  const candidates = balances.filter(
    (row) => !condition || row.condition === condition,
  );
  const lastDate = new Date();
  const today = `${lastDate.getFullYear()}-${String(lastDate.getMonth() + 1).padStart(2, "0")}-${String(lastDate.getDate()).padStart(2, "0")}`;
  const title = titleFor(form);
  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      sending.current ||
      (form.kind === "notice" && !snapshot.products.length)
    )
      return;
    const fields = new FormData(event.currentTarget);
    const field = (name: string) => String(fields.get(name) || "").trim();
    const quantity = Number(field("quantity"));
    let action: string;
    let data: Record<string, unknown>;
    let success: string;
    switch (form.kind) {
      case "project":
        action = "project.create";
        data = {
          stock_id: stock,
          name: field("name"),
          address: field("address"),
        };
        success = "Obra criada.";
        break;
      case "notice":
        action = "receipt.notice";
        data = {
          stock_id: stock,
          sku: field("sku"),
          quantity,
          project_id: field("project"),
        };
        success = "Envio avisado à Dutelog.";
        break;
      case "reserve":
        action = "reserve";
        data = {
          stock_id: stock,
          sku: form.sku,
          project_id: field("project"),
          quantity: asset ? 1 : quantity,
          asset_id: asset,
          condition,
        };
        success = "Reserva registrada.";
        break;
      case "release":
        action = "release";
        data = { reservation_id: form.reservation.id, quantity };
        success = "Quantidade liberada.";
        break;
      case "withdraw":
        action = "shipment.create";
        data = withdrawalFromFields(form.reservation, lines, fields).payload;
        success = "Retirada solicitada.";
        break;
      case "cancel":
        action = "shipment.cancel";
        data = { shipment_id: form.shipment.id };
        success = "Retirada cancelada.";
        break;
      case "cancelService":
        action = "service.cancel";
        data = { service_id: form.service.id };
        success = "Solicitação de serviço cancelada.";
        break;
      case "service":
        action = "service.request";
        data = {
          stock_id: stock,
          balance_id: form.balance.id,
          kind,
          quantity,
          notes: field("notes"),
          shipment_id: form.shipment?.id,
        };
        success = "Solicitação enviada.";
        break;
    }
    sending.current = true;
    confirm.current?.focus();
    setBusy(true);
    setError("");
    try {
      await submit(
        action,
        Object.fromEntries(
          Object.entries(data).filter(
            ([, value]) => value != null && value !== "",
          ),
        ),
      );
      if (form.kind === "withdraw") saveWithdrawalDraft(withdrawalKey, null);
      if (mounted.current) close(success);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Falha ao enviar. Tente novamente.",
      );
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  const chooseProject = (
    <FurnitureField label="Obra">
      <select className={selectClass} name="project" defaultValue="">
        <option value="">Sem obra</option>
        {snapshot.projects
          .filter(
            (row) =>
              row.status !== "closed" &&
              row.status !== "archived" &&
              (row.stock_ids || [row.stock_id]).some(
                (id: string) => stock === id || canMove(snapshot, id),
              ),
          )
          .map((row) => (
            <option key={row.id} value={row.id}>
              {row.name}
            </option>
          ))}
      </select>
    </FurnitureField>
  );
  const qty = (max?: number, exact = false) => (
    <FurnitureField label="Quantidade">
      <Input
        key={exact ? "unit" : "quantity"}
        name="quantity"
        type="number"
        inputMode="numeric"
        step={1}
        min={1}
        max={max}
        required
        readOnly={exact}
        defaultValue={1}
      />
    </FurnitureField>
  );
  const sku =
    "sku" in form
      ? form.sku
      : form.kind === "service"
        ? form.balance.sku
        : reservation?.sku || (form.kind === "cancel" && form.shipment.sku);
  return (
    <Dialog
      open
      ocupado={busy}
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">
          {stockName(snapshot, stock)}
          {sku ? ` · ${productName(snapshot, sku)}` : ""}
          {project?.name ? ` · ${project.name}` : ""}
        </p>
        <form
          onSubmit={send}
          className="grid gap-4"
          onChange={(event) => {
            if (form.kind === "withdraw") {
              const { draft: edited } = withdrawalFromFields(
                form.reservation,
                lines,
                new FormData(event.currentTarget),
              );
              saveWithdrawalDraft(withdrawalKey, edited);
            }
          }}
        >
          <fieldset inert={busy} className="grid gap-4">
            {form.kind === "project" && (
              <>
                <FurnitureField label="Nome da obra">
                  <Input name="name" required maxLength={140} />
                </FurnitureField>
                <FurnitureField label="Endereço de entrega">
                  <Input name="address" required maxLength={300} />
                </FurnitureField>
              </>
            )}
            {form.kind === "notice" && (
              <>
                <FurnitureField label="Produto">
                  <select
                    className={selectClass}
                    name="sku"
                    required
                    defaultValue=""
                  >
                    <option value="" disabled>
                      Selecione um produto
                    </option>
                    {snapshot.products.map((row) => (
                      <option key={row.id} value={row.sku}>
                        {row.name} · {row.sku}
                      </option>
                    ))}
                  </select>
                </FurnitureField>
                {qty()}
                {chooseProject}
              </>
            )}
            {form.kind === "reserve" && (
              <>
                {chooseProject}
                <FurnitureField label="Conservação">
                  <select
                    className={selectClass}
                    value={condition}
                    onChange={(e) => {
                      setCondition(e.target.value);
                      setAsset("");
                    }}
                  >
                    <option value="">Qualquer condição disponível</option>
                    {Object.entries(conditionNames)
                      .filter(([id]) =>
                        balances.some((row) => row.condition === id),
                      )
                      .map(([id, name]) => (
                        <option key={id} value={id}>
                          {name}
                        </option>
                      ))}
                  </select>
                </FurnitureField>
                {balances.some((row) => row.asset_id) && (
                  <FurnitureField label="Peça">
                    <select
                      className={selectClass}
                      value={asset}
                      onChange={(e) => setAsset(e.target.value)}
                    >
                      <option value="">Escolher as peças na separação</option>
                      {candidates
                        .filter((row) => row.asset_id)
                        .map((row) => (
                          <option key={row.id} value={row.asset_id}>
                            {row.asset_tag || row.asset_id}
                            {row.serial ? ` · ${row.serial}` : ""}
                          </option>
                        ))}
                    </select>
                  </FurnitureField>
                )}
                {qty(
                  asset
                    ? 1
                    : candidates.reduce((sum, row) => sum + available(row), 0),
                  !!asset,
                )}
              </>
            )}
            {form.kind === "release" && qty(Number(form.reservation.quantity))}
            {form.kind === "withdraw" && (
              <>
                <WithdrawalItems
                  snapshot={snapshot}
                  source={form.reservation}
                  lines={lines}
                  draft={draft}
                />
                <FurnitureField label="Entregar em">
                  <Input
                    name="destination"
                    required
                    defaultValue={draft?.destination || project?.address || ""}
                    maxLength={300}
                  />
                </FurnitureField>
                <FurnitureField label="Data da retirada">
                  <Input
                    name="date"
                    type="date"
                    required
                    min={today}
                    defaultValue={draft?.date || ""}
                  />
                </FurnitureField>
                {trips.length > 0 && (
                  <FurnitureField label="Viagem">
                    <select
                      className={selectClass}
                      name="trip"
                      defaultValue={draft?.trip || ""}
                    >
                      <option value="">Nova viagem</option>
                      {trips.map((trip) => (
                        <option key={trip.trip_id} value={trip.trip_id}>
                          {trip.destination}
                          {trip.date ? " · " + trip.date : ""} ·{" "}
                          {stockName(snapshot, trip.stock_id)}
                        </option>
                      ))}
                    </select>
                  </FurnitureField>
                )}
              </>
            )}
            {form.kind === "cancel" && (
              <p className="text-sm">
                As {form.shipment.quantity} unidade(s) desta retirada voltarão à
                reserva.
              </p>
            )}
            {form.kind === "cancelService" && (
              <p>
                Cancelar a solicitação de {form.service.quantity} unidade(s) de{" "}
                {productName(snapshot, form.service.sku)}?
              </p>
            )}
            {form.kind === "service" && (
              <>
                <FurnitureField label="Serviço">
                  <select
                    className={selectClass}
                    value={kind}
                    onChange={(e) => setKind(e.target.value)}
                    disabled={!!form.shipment}
                  >
                    {form.shipment ? (
                      <option value="return">Devolução</option>
                    ) : (
                      <>
                        <option value="maintenance">Manutenção</option>
                        <option value="discard">Descarte</option>
                      </>
                    )}
                  </select>
                </FurnitureField>
                {qty(
                  form.shipment
                    ? unclaimedReturn(snapshot, form.shipment, form.balance.id)
                    : Math.max(
                        0,
                        Number(form.balance.quantity) -
                          Number(form.balance.reserved || 0) -
                          Number(form.balance.service_held || 0),
                      ),
                  !!form.balance.asset_id,
                )}
                <FurnitureField
                  label={
                    kind === "discard"
                      ? "Justificativa do descarte"
                      : "Observações (opcional)"
                  }
                >
                  <Textarea
                    name="notes"
                    required={kind === "discard"}
                    maxLength={1000}
                  />
                </FurnitureField>
              </>
            )}
          </fieldset>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <DialogCancelar>Voltar</DialogCancelar>
            <BotaoDeAcao
              ref={confirm}
              type="submit"
              estado={busy ? "andamento" : "repouso"}
              bloqueado={form.kind === "notice" && !snapshot.products.length}
              rotulo={title}
              andamento="Enviando…"
            />
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
