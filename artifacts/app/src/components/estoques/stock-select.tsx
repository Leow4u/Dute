import type { CustomerStock } from "@/lib/wms/customer-stocks";

type Props = {
  stocks: CustomerStock[];
  stockId: string;
  onChange: (id: string) => void;
  label?: string;
  disabled?: boolean;
};

export function StockSelect({ stocks, stockId, onChange, label = "Estoque", disabled }: Props) {
  return (
    <label className="flex w-fit max-w-full flex-col gap-1.5 text-sm font-semibold">
      {label}
      <select
        value={stockId}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled || !stocks.length}
        className="min-h-10 max-w-full rounded-md border border-input bg-background px-3 py-2 text-sm font-medium"
      >
        {!stocks.some((stock) => stock.stock_id === stockId) && <option value="">Selecione o estoque</option>}
        {stocks.map((stock) => (
          <option key={stock.stock_id} value={stock.stock_id}>
            {stock.name}
          </option>
        ))}
      </select>
    </label>
  );
}
