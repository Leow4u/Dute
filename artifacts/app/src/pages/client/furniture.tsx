import { useEffect, useState } from "react";
import { Boxes } from "lucide-react";
import { Link, useSearch } from "wouter";
import { FurnitureInvoices, ShipmentProof } from "./furniture-documents";

import { Button } from "@/components/ui/button";
import { useAppUser } from "@/lib/auth";
import { useAnuncio } from "@/lib/carregando/anunciador";
import { CONSOLIDATED_STOCK, usePortalStock } from "@/lib/portal/stock-context";
import {
  useFurniture,
  useFurnitureCommand,
  type FurnitureSnapshot,
} from "@/lib/furniture";

import {
  FurnitureDialog,
  FurnitureField,
  selectClass,
  type SubmitFurniture,
} from "./furniture-form";
import { FurnitureProjects, FurnitureServices } from "./furniture-projects";
import {
  canMove,
  FurnitureStock,
  stockForForm,
  type FurnitureForm,
} from "./furniture-stock";
import {
  ClientModuleLoading,
  ClientModuleShell,
  EmptyModuleState,
} from "./shared";

export type FurnitureSection = "estoque" | "obras" | "servicos" | "faturas";

const headings: Record<FurnitureSection, string> = {
  estoque: "Estoque",
  obras: "Obras e retiradas",
  servicos: "Serviços do estoque",
  faturas: "Faturas de armazenagem",
};

export function FurniturePortalView({
  snapshot,
  section,
  stock,
  selectStock,
  submit,
}: {
  snapshot: FurnitureSnapshot;
  section: FurnitureSection;
  stock: string;
  selectStock: (id: string) => void;
  submit: SubmitFurniture;
}) {
  const params = new URLSearchParams(useSearch());
  const { user } = useAppUser();
  const [form, setForm] = useState<FurnitureForm | null>(null);
  const [message, setMessage] = useState("");
  const anunciar = useAnuncio();
  useEffect(
    () => (message ? anunciar(message) : undefined),
    [anunciar, message],
  );
  const editable = snapshot.stocks.filter((row) => canMove(snapshot, row.id));
  const origin = stock || (editable.length === 1 ? editable[0].id : "");
  function chooseScope(id: string) {
    selectStock(id);
    setForm(null);
    setMessage("");
  }
  const mayOpen = (candidate: FurnitureForm) =>
    canMove(snapshot, stockForForm(candidate));

  if (section === "faturas")
    return (
      <ClientModuleShell
        overview={{}}
        title={headings[section]}
        description={
          snapshot.billing
            ? "Valores consolidados dos estoques da conta por competência."
            : undefined
        }
        icon={Boxes}
      >
        <FurnitureInvoices data={snapshot} />
      </ClientModuleShell>
    );
  const proofId = section === "obras" && params.get("comprovante");
  if (proofId)
    return (
      <ClientModuleShell overview={{}} title="Comprovante" icon={Boxes}>
        <ShipmentProof
          data={snapshot}
          id={proofId}
          customer={user?.publicMetadata.customer_code || ""}
        />
      </ClientModuleShell>
    );
  return (
    <ClientModuleShell overview={{}} title={headings[section]} icon={Boxes}>
      {snapshot.enabled && snapshot.stocks.length > 0 ? (
        <>
          <div className="flex flex-wrap items-end justify-between gap-3">
            {snapshot.stocks.length > 1 ? (
              <div className="min-w-56">
                <FurnitureField label="Estoque da área">
                  <select
                    className={selectClass}
                    value={stock}
                    onChange={(e) => chooseScope(e.target.value)}
                  >
                    <option value="">Todos os meus estoques</option>
                    {snapshot.stocks.map((row) => (
                      <option key={row.id} value={row.id}>
                        {row.name}
                      </option>
                    ))}
                  </select>
                </FurnitureField>
              </div>
            ) : (
              <p className="text-sm font-medium">{snapshot.stocks[0].name}</p>
            )}
            <div className="flex flex-wrap gap-2">
              {editable.length > 0 && section === "estoque" && (
                <Button
                  variant="outline"
                  disabled={
                    !origin ||
                    !canMove(snapshot, origin) ||
                    !snapshot.products.length
                  }
                  onClick={() => setForm({ kind: "notice", stock: origin })}
                >
                  Avisar envio
                </Button>
              )}
              {editable.length > 0 && section === "obras" && (
                <Button
                  disabled={!origin || !canMove(snapshot, origin)}
                  onClick={() => setForm({ kind: "project", stock: origin })}
                >
                  Criar obra
                </Button>
              )}
            </div>
          </div>
          {!origin && editable.length > 1 && section !== "servicos" && (
            <p className="text-sm text-muted-foreground">
              {section === "estoque"
                ? "Para avisar um envio, escolha o estoque de destino."
                : "Para criar uma obra, escolha o estoque de origem."}
            </p>
          )}
          {message && <p className="text-sm font-medium">{message}</p>}
          {section === "estoque" && (
            <>
              <FurnitureStock
                key={stock}
                data={snapshot}
                stock={stock}
                onOpen={setForm}
              />
              <Link
                href="/portal/obras"
                className="w-fit text-sm font-medium text-primary-texto underline"
              >
                Ver obras, reservas e retiradas
              </Link>
            </>
          )}
          {section === "obras" && (
            <>
              <FurnitureProjects
                key={stock}
                data={snapshot}
                stock={stock}
                onOpen={setForm}
              />
              <Link
                href="/portal/estoque"
                className="w-fit text-sm font-medium text-primary-texto underline"
              >
                Reservar itens do estoque
              </Link>
            </>
          )}
          {section === "servicos" && (
            <>
              <FurnitureServices
                data={snapshot}
                stock={stock}
                onOpen={setForm}
              />
              <div className="flex flex-wrap gap-4 text-sm font-medium text-primary-texto underline">
                {snapshot.billing && (
                  <Link href="/portal/faturas">Faturas de armazenagem</Link>
                )}
                <Link href="/portal/estoque">
                  Solicitar manutenção ou descarte no estoque
                </Link>
                <Link href="/portal/obras">
                  Devolver material de uma entrega
                </Link>
              </div>
            </>
          )}
          {section !== "servicos" && (
            <Link
              href="/portal/servicos-estoque"
              className="w-fit text-sm font-medium text-primary-texto underline"
            >
              Serviços solicitados
            </Link>
          )}
          {form && mayOpen(form) && (
            <FurnitureDialog
              form={form}
              snapshot={snapshot}
              submit={submit}
              close={(notice) => {
                setForm(null);
                if (notice) setMessage(notice);
              }}
            />
          )}
        </>
      ) : (
        <EmptyModuleState
          title={
            snapshot.enabled
              ? "Nenhum estoque liberado para sua conta."
              : "O estoque por área está desativado para este cliente."
          }
        />
      )}
    </ClientModuleShell>
  );
}

export function ClienteMobiliario({
  section = "estoque",
}: {
  section?: FurnitureSection;
}) {
  const { user } = useAppUser();
  const customer = user?.publicMetadata.customer_code || "";
  const registry = usePortalStock();
  const params = new URLSearchParams(useSearch());
  const proof = section === "obras" && !!params.get("comprovante");
  const origin = proof && params.get("stock_id");
  const allowedOrigin =
    !origin || registry.stocks.some((row) => row.id === origin);
  // O comprovante tem origem própria, inclusive quando aberto num favorito.
  const stock = proof ? origin || undefined : registry.stock?.id;
  const query = useFurniture(customer, stock, {
    key: registry.accessKey,
    enabled:
      registry.enabled &&
      !registry.loading &&
      !registry.error &&
      registry.stocks.length > 0 &&
      allowedOrigin,
  });
  const command = useFurnitureCommand(customer);
  if (registry.loading)
    return (
      <ClientModuleLoading
        titulo={headings[section]}
        rotulo="Carregando os estoques liberados…"
        chaves={[["portal-stock-access", customer, user?.uid]]}
      />
    );
  if (registry.error)
    return (
      <ClientModuleShell title={headings[section]} overview={{}} icon={Boxes}>
        <div role="alert" className="space-y-3">
          <p>Não foi possível consultar seu acesso aos estoques.</p>
          <Button variant="outline" onClick={registry.retry}>
            Tentar novamente
          </Button>
        </div>
      </ClientModuleShell>
    );
  if (!registry.enabled || !registry.stocks.length || !allowedOrigin) {
    return (
      <ClientModuleShell title={headings[section]} overview={{}} icon={Boxes}>
        <EmptyModuleState
          title={
            proof
              ? "Comprovante indisponível para esta conta."
              : "Nenhum estoque liberado para sua conta."
          }
        />
      </ClientModuleShell>
    );
  }
  if (query.isError)
    return (
      <ClientModuleShell title={headings[section]} overview={{}} icon={Boxes}>
        <div role="alert" className="space-y-3">
          <p>Não foi possível consultar os estoques da sua conta.</p>
          <Button variant="outline" onClick={() => void query.refetch()}>
            Tentar novamente
          </Button>
        </div>
      </ClientModuleShell>
    );
  if (!query.data)
    return (
      <ClientModuleLoading
        titulo={headings[section]}
        rotulo="Carregando estoques da sua conta…"
        chaves={[["furniture", customer, user?.uid]]}
      />
    );
  return (
    <FurniturePortalView
      key={JSON.stringify([
        user?.uid,
        customer,
        section,
        registry.accessKey,
        stock,
      ])}
      snapshot={query.data}
      section={section}
      stock={stock || ""}
      selectStock={(id) => registry.select(id || CONSOLIDATED_STOCK)}
      submit={(action, data) => command.mutateAsync({ action, data })}
    />
  );
}
