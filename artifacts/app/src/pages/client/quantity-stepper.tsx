import { useState } from "react";
import { Minus, Plus } from "lucide-react";

import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/**
 * O contador de quantidade do Estoque do portal: o −, o campo e o +, no card,
 * na lista, no detalhe e no pedido. Fica num arquivo próprio para o painel
 * "Itens do evento" (estoque-evento.tsx) usar o mesmo, sem ciclo com o
 * estoque.tsx.
 */
export function QuantityStepper({
  value,
  max,
  min = 0,
  onChange,
  onIncrement,
  onDecrement,
  compact = false,
  label = "produto",
}: {
  value: number;
  max: number;
  /**
   * O menor valor (0 por padrão). Acima de 0, o − para nele, e o campo vazio
   * ou abaixo dele fica só no campo, sem chamar o `onChange`, até a pessoa
   * digitar um número que vale ou sair do campo: no painel "Itens do evento",
   * apagar o número para digitar outro não tira a linha.
   */
  min?: number;
  onChange: (value: number) => void;
  onIncrement?: () => void;
  onDecrement?: () => void;
  compact?: boolean;
  label?: string;
}) {
  // O que a pessoa digitou abaixo do mínimo (o campo vazio), só com o mínimo acima de 0.
  const [digitado, setDigitado] = useState<string | null>(null);
  const normalizedMax = Math.max(0, Math.floor(max || 0));
  const minimo = Math.min(Math.max(0, Math.floor(min || 0)), normalizedMax);
  const normalizedValue =
    normalizedMax <= 0 ? 0 : Math.max(minimo, clampQuantity(value, normalizedMax));

  return (
    <div
      className={cn(
        "flex items-center border border-border bg-card",
        compact ? "rounded-md p-0.5" : "rounded-lg p-1",
      )}
    >
      <button
        type="button"
        className={cn(
          "flex cursor-pointer items-center justify-center text-muted-foreground transition hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-40",
          compact ? "h-8 w-8 rounded-md max-md:h-11 max-md:w-11" : "h-9 w-9 rounded-md max-md:h-11 max-md:w-11",
        )}
        disabled={normalizedValue <= minimo}
        onClick={() =>
          onDecrement ? onDecrement() : onChange(normalizedValue - 1)
        }
        aria-label={`Diminuir quantidade de ${label}`}
      >
        <Minus
          className={compact ? "h-3.5 w-3.5" : "h-4 w-4"}
          aria-hidden="true"
        />
      </button>
      <Input
        type="number"
        min={minimo}
        max={normalizedMax}
        value={digitado ?? normalizedValue}
        onChange={(event) => {
          const raw = event.target.value;
          if (minimo > 0) {
            const numero = Number(raw);
            if (raw.trim() === "" || !Number.isFinite(numero) || numero < minimo) {
              setDigitado(raw);
              return;
            }
            setDigitado(null);
            onChange(numero);
            return;
          }
          if (raw === "") {
            onChange(0);
            return;
          }
          onChange(Number(raw));
        }}
        onBlur={() => setDigitado(null)}
        aria-label={`Quantidade de ${label}`}
        // Sem as setas do campo numérico do navegador: o − e o + estão ao
        // lado, e as setas comiam o terceiro dígito ("10C" no lugar de 100).
        // Sem a borda do campo, o foco do teclado é o anel cheio do --foco,
        // por dentro da caixa do contador (WCAG 2.4.7), como no rascunho do
        // pedido do Agent Dute.
        className={cn(
          "border-0 bg-transparent px-1 text-center shadow-none focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-foco",
          "[appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none",
          compact ? "h-8 w-14 text-xs max-md:h-11" : "h-9 w-20 max-md:h-11",
        )}
      />
      <button
        type="button"
        className={cn(
          "flex cursor-pointer items-center justify-center text-muted-foreground transition hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-40",
          compact ? "h-8 w-8 rounded-md max-md:h-11 max-md:w-11" : "h-9 w-9 rounded-md max-md:h-11 max-md:w-11",
        )}
        disabled={normalizedValue >= normalizedMax}
        onClick={() =>
          onIncrement ? onIncrement() : onChange(normalizedValue + 1)
        }
        aria-label={`Aumentar quantidade de ${label}`}
      >
        <Plus
          className={compact ? "h-3.5 w-3.5" : "h-4 w-4"}
          aria-hidden="true"
        />
      </button>
    </div>
  );
}

/** A quantidade inteira entre 0 e o máximo; sem máximo, 0. */
export function clampQuantity(quantity: number, max: number) {
  if (max <= 0) return 0;
  const parsed = Math.floor(Number.isFinite(quantity) ? quantity : 0);
  return Math.min(max, Math.max(0, parsed));
}
