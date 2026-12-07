import { useState } from "react";

import { Button } from "@/components/ui/button";
import { LocationField } from "./location";
import { FurnitureLabel } from "./label";
import { uploadFurniturePhoto } from "@/lib/furniture-photo";
import {
  CommandForm,
  ConditionField,
  Field,
  QuantityField,
  selectClass,
  stockName,
  TextField,
  textValue,
  type PanelProps,
} from "./forms";

export function ProductForm({ run }: Pick<PanelProps, "run">) {
  return (
    <CommandForm
      title="Cadastrar produto"
      submit="Salvar produto"
      onSave={(form) => {
        const fields = Object.fromEntries(form);
        return run("product.save", fields);
      }}
    >
      <TextField label="Código do produto (SKU)" name="sku" required />
      <TextField label="Nome do produto" name="name" required />
      <Field label="Controle">
        <select name="tracking" className={selectClass}>
          <option value="quantity">Por quantidade</option>
          <option value="piece">Por peça identificada</option>
        </select>
      </Field>
      <TextField label="Tipo de item" name="type" />
      <TextField label="Marca" name="brand" />
      <TextField label="Modelo" name="model" />
      <TextField label="Cor" name="color" />
      <TextField label="Medidas" name="dimensions" />
    </CommandForm>
  );
}

function ReceiveForm({ snapshot, stock, customer, run }: PanelProps) {
  const [noticeId, setNoticeId] = useState("");
  const [chosenSku, setChosenSku] = useState("");
  const notices = snapshot.receipts.filter(
    (row) =>
      row.stock_id === stock &&
      row.kind === "notice" &&
      ["expected", "partial"].includes(row.status),
  );
  const notice = notices.find((row) => row.id === noticeId);
  const sku = notice?.sku ?? chosenSku;
  const product = snapshot.products.find((row) => (row.sku ?? row.id) === sku);
  const byPiece = product?.tracking === "piece";
  const projects = snapshot.projects.filter((row) => row.status === "active");
  const remaining = notice
    ? Number(notice.quantity) -
      Number(notice.received_quantity ?? notice.received ?? 0)
    : undefined;

  return (
    <CommandForm
      title="Conferir chegada"
      submit="Registrar recebimento"
      disabled={snapshot.products.length === 0}
      success="Chegada conferida. A peça ou o lote aguarda guarda."
      onDone={() => {
        setNoticeId("");
        setChosenSku("");
      }}
      onSave={async (form) => {
        const image = form.get("photo") as File | null;
        const photo = image?.size
          ? await uploadFurniturePhoto(customer, stock, image)
          : undefined;
        const projectId = notice?.project_id || textValue(form, "project_id");
        return run("receipt.receive", {
          stock_id: stock,
          sku,
          quantity: byPiece ? 1 : Number(form.get("quantity")),
          condition: form.get("condition"),
          ...(notice && { receipt_id: notice.id }),
          ...(projectId && { project_id: projectId }),
          ...(photo && { photo }),
          ...(textValue(form, "asset_tag") && {
            asset_tag: textValue(form, "asset_tag"),
          }),
          ...(textValue(form, "serial") && {
            serial: textValue(form, "serial"),
          }),
        });
      }}
    >
      <Field label="Aviso de envio">
        <select
          className={selectClass}
          value={noticeId}
          onChange={(e) => setNoticeId(e.target.value)}
        >
          <option value="">Chegada sem aviso</option>
          {notices.map((row) => (
            <option key={row.id} value={row.id}>
              {row.sku} · {row.quantity} un. · {row.id}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Produto">
        <select
          className={selectClass}
          value={sku}
          disabled={Boolean(notice)}
          required
          onChange={(e) => setChosenSku(e.target.value)}
        >
          <option value="">Selecione um produto</option>
          {snapshot.products.map((row) => (
            <option key={row.id} value={row.sku ?? row.id}>
              {row.name} · {row.sku ?? row.id}
            </option>
          ))}
        </select>
      </Field>
      {byPiece ? (
        <TextField label="Quantidade" name="quantity" value="1" readOnly />
      ) : (
        <QuantityField key={noticeId} max={remaining} />
      )}
      <ConditionField />
      <Field key={noticeId + ".project"} label="Obra de destino">
        <select
          className={selectClass}
          name="project_id"
          disabled={Boolean(notice?.project_id)}
          defaultValue={notice?.project_id || ""}
        >
          <option value="">Estoque livre</option>
          {projects.map((row) => (
            <option key={row.id} value={row.id}>
              {row.name}
            </option>
          ))}
        </select>
      </Field>
      {byPiece && (
        <>
          <TextField label="Patrimônio do cliente" name="asset_tag" />
          <TextField label="Número de série" name="serial" />
        </>
      )}
      <TextField
        label={byPiece ? "Foto da peça" : "Foto do recebimento (opcional)"}
        type="file"
        name="photo"
        accept="image/jpeg,image/png,image/webp"
        required={byPiece}
      />
    </CommandForm>
  );
}

export function Receiving(props: PanelProps) {
  const { snapshot, stock, canWrite, run } = props;
  const [labelId, setLabelId] = useState("");
  const stored = snapshot.receipts.filter(
    (row) =>
      row.stock_id === stock &&
      row.kind === "receipt" &&
      row.status === "received",
  );
  const selectedLabel = stored.find((row) => row.id === labelId);
  return (
    <div className="grid gap-5">
      {canWrite && (
        <div className="grid gap-4 lg:grid-cols-2">
          <ReceiveForm {...props} />
          <ProductForm run={run} />
        </div>
      )}
      <section className="grid gap-3">
        <h2 className="text-lg font-semibold">Aguardando guarda</h2>
        {stored.length === 0 && (
          <p className="text-sm text-muted-foreground">
            Nenhuma chegada conferida aguarda guarda neste estoque.
          </p>
        )}
        <div className="grid gap-3 lg:grid-cols-2">
          {stored.map((row) => {
            const title = [
              row.name || row.sku,
              row.asset_tag || row.serial,
              `${row.quantity} un.`,
            ]
              .filter(Boolean)
              .join(" · ");
            return canWrite ? (
              <CommandForm
                key={row.id}
                title={title}
                submit="Confirmar guarda"
                onSave={(form) =>
                  run("receipt.store", {
                    receipt_id: row.id,
                    location: textValue(form, "location"),
                    volume: form.get("volume"),
                    ...(form.has("condition") && {
                      condition: textValue(form, "condition"),
                    }),
                    ...(textValue(form, "area_m2") && {
                      area_m2: Number(form.get("area_m2")),
                    }),
                  })
                }
              >
                <LocationField
                  customer={props.customer}
                  label="Posição no armazém"
                />
                {row.migrated && (
                  <ConditionField initial={row.condition || ""} />
                )}
                <Button
                  type="button"
                  variant="link"
                  className="w-fit"
                  onClick={() => setLabelId(row.id)}
                >
                  Ver etiqueta do recebimento
                </Button>
                <Field label="Unidade de manuseio">
                  <select name="volume" className={selectClass}>
                    <option value="peca">Peça</option>
                    <option value="caixa">Caixa</option>
                    <option value="palete">Palete</option>
                  </select>
                </Field>
                <TextField
                  label="Área ocupada (m²)"
                  name="area_m2"
                  type="number"
                  min="0.01"
                  step="any"
                />
              </CommandForm>
            ) : (
              <p key={row.id}>{title}</p>
            );
          })}
        </div>
        {selectedLabel && (
          <FurnitureLabel
            row={selectedLabel}
            customer={props.customer}
            stock={stockName(snapshot, stock)}
          />
        )}
      </section>
    </div>
  );
}
