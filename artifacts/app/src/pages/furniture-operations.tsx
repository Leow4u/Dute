import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CarregandoNaRegiao } from "@/components/ui/carregando-na-regiao";
import { FalhaDoClienteAtivo } from "@/components/layout/falha-do-cliente-ativo";
import { relerDoZero } from "@/lib/carregando/reler-do-zero";
import { useSearch } from "wouter";
import { stockFromSearch } from "@/lib/wms/stock-scope";

import { Button } from "@/components/ui/button";
import { FalhaNaLeitura } from "@/components/ui/erro-na-leitura";
import { useLeituraComFalha } from "@/lib/carregando/use-leitura-com-falha";
import { PageHeader } from "@/components/ui/page-header";
import { useActiveCustomer } from "@/lib/active-customer-context";
import { useFurniture, useFurnitureCommand } from "@/lib/furniture";
import { humanApiError } from "@/lib/permissions";
import {
  Activation,
  Administration,
} from "./furniture-operations/administration";
import {
  Field,
  selectClass,
  type PanelProps,
  type RunCommand,
} from "./furniture-operations/forms";
import { Inventory } from "./furniture-operations/inventory";
import { Receiving } from "./furniture-operations/receiving";
import { Services } from "./furniture-operations/services";
import { Shipments } from "./furniture-operations/shipments";

const tabs = [
  ["inventory", "Estoque e etiquetas"],
  ["receiving", "Recebimento e guarda"],
  ["shipments", "Separação e entrega"],
  ["services", "Serviços e triagem"],
  ["administration", "Estoques e acessos"],
] as const;
type Tab = (typeof tabs)[number][0];

function OperationsForCustomer({
  customer,
  initialTab,
  initialStock,
}: {
  customer: string;
  initialTab: Tab;
  initialStock: string;
}) {
  const client = useQueryClient();
  const query = useLeituraComFalha(useFurniture(customer));
  const command = useFurnitureCommand(customer);
  const [chosenStock, setChosenStock] = useState(initialStock);
  const [tab, setTab] = useState<Tab>(initialTab);
  const snapshot = query.data;
  const run: RunCommand = (action, data) =>
    command.mutateAsync({ action, data });
  if (query.isError) {
    return (
      <FalhaNaLeitura
        leitura={query}
        mensagem={humanApiError(
          query.error,
          "Não foi possível consultar os estoques.",
        )}
      />
    );
  }
  if (!snapshot)
    return (
      <CarregandoNaRegiao
        rotulo={`Carregando os estoques de ${customer}…`}
        continuaARota
        onTentar={() => relerDoZero(client, [["furniture", customer]])}
      />
    );
  if (!snapshot.internal)
    return <p>Esta área requer acesso interno ao armazém.</p>;
  const selected = chosenStock
    ? snapshot.stocks.find((row) => (row.stock_id ?? row.id) === chosenStock)
    : (snapshot.stocks.find((row) => (row.stock_id ?? row.id) === "store") ??
      snapshot.stocks[0]);
  const stock = selected?.stock_id ?? selected?.id ?? "";
  const canWrite = Boolean(
    stock &&
    stock !== "geral" &&
    (snapshot.writable === null || snapshot.writable.includes(stock)),
  );
  const panel: PanelProps = { snapshot, run, stock, customer, canWrite };
  if (!snapshot.enabled)
    return (
      <div className="grid gap-6">
        <Activation snapshot={snapshot} run={run} />
        {snapshot.admin && <Administration {...panel} />}
      </div>
    );
  const activeTab =
    !stock && snapshot.admin
      ? "administration"
      : (tab === "administration" && !snapshot.admin) ||
          (stock === "geral" && tab !== "administration")
        ? "inventory"
        : tab;
  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-end gap-4">
        {snapshot.stocks.length > 0 && (
          <Field label="Estoque do cliente">
            <select
              className={selectClass}
              value={stock}
              onChange={(e) => setChosenStock(e.target.value)}
            >
              {!stock && (
                <option value="">Selecione um estoque disponível</option>
              )}
              {snapshot.stocks.map((row) => (
                <option key={row.id} value={row.stock_id ?? row.id}>
                  {row.name || row.id}
                </option>
              ))}
            </select>
          </Field>
        )}
        <nav
          aria-label="Operação do mobiliário"
          className="flex flex-wrap gap-1"
        >
          {tabs
            .filter(([key]) =>
              key === "administration"
                ? snapshot.admin
                : Boolean(stock) && (stock !== "geral" || key === "inventory"),
            )
            .map(([key, label]) => (
              <Button
                key={key}
                size="sm"
                variant={key === activeTab ? "default" : "outline"}
                aria-pressed={key === activeTab}
                onClick={() => setTab(key)}
              >
                {label}
              </Button>
            ))}
        </nav>
      </div>
      {!stock && (
        <p>
          {snapshot.stocks.length
            ? "O estoque solicitado está indisponível. Selecione outro estoque do cliente."
            : "Nenhum estoque disponível para esta conta."}
        </p>
      )}
      <div key={stock}>
        {stock && activeTab === "inventory" && <Inventory {...panel} />}
        {stock && activeTab === "receiving" && <Receiving {...panel} />}
        {stock && activeTab === "shipments" && <Shipments {...panel} />}
        {stock && activeTab === "services" && <Services {...panel} />}
        {activeTab === "administration" && <Administration {...panel} />}
      </div>
    </div>
  );
}

export default function FurnitureOperations({
  initialTab = "inventory",
}: { initialTab?: Tab } = {}) {
  const { code, active, isLoading, falhou, tentar } = useActiveCustomer();
  const initialStock = stockFromSearch(useSearch(), code);
  return (
    <div className="grid gap-5">
      <PageHeader
        title="Mobiliário e ativos"
        description={active.name || code}
      />
      {falhou ? (
        <FalhaDoClienteAtivo />
      ) : isLoading ? (
        <CarregandoNaRegiao
          rotulo="Carregando o cliente…"
          continuaARota
          passaAdiante
          onTentar={tentar}
        />
      ) : active.profile.template.key === "mobiliario" ? (
        <OperationsForCustomer
          key={`${code}/${initialTab}/${initialStock}`}
          initialStock={initialStock}
          customer={code}
          initialTab={initialTab}
        />
      ) : (
        <p>
          Selecione um cliente com o modelo Mobiliário para abrir a operação.
        </p>
      )}
    </div>
  );
}
