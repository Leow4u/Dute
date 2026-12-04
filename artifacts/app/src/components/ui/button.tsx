import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { animate } from "framer-motion/dom/mini";

import { cn } from "@/lib/utils";

/**
 * Hierarquia de ação do sistema: um primário sólido por tela, secundário com
 * borda para o resto, ghost para o discreto e destrutivo com borda (o
 * vermelho sólido fica para a confirmação dentro do diálogo). Tamanhos
 * 36 / 40 / 44, raio da escala, texto 14.
 */
const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-semibold transition-colors duration-150 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-foco focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        // carregando-na-cor: o indicador dentro do botão de cor tem o trilho a 0,35 e o piso do respiro a 0,8 (index.css).
        default:
          "carregando-na-cor bg-primary text-primary-foreground hover:bg-primary-hover active:bg-primary-pressed",
        secondary:
          "border border-border bg-card text-foreground hover:bg-surface-hover active:bg-surface-pressed",
        outline:
          "border border-border bg-card text-foreground hover:bg-surface-hover active:bg-surface-pressed",
        ghost: "text-foreground hover:bg-surface-hover active:bg-surface-pressed",
        destructive:
          "border border-destructive/40 bg-card text-destructive hover:bg-destructive-soft active:bg-destructive-soft",
        link: "h-auto px-0 text-primary-texto underline-offset-4 hover:underline",
      },
      size: {
        default: "min-h-10 px-4 py-2 max-md:min-h-11",
        sm: "min-h-9 px-3 py-1.5 max-md:min-h-11",
        lg: "min-h-11 px-5 py-2.5 text-base",
        icon: "h-10 w-10 max-md:h-11 max-md:w-11",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

export interface ButtonProps
  extends
    React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
  /** Retorno imediato de uma ação da equipe. Formulários já o usam ao enviar. */
  feedbackDeAcao?: boolean;
}

function realcarAcionamento(botao: HTMLButtonElement) {
  if (
    botao.disabled || botao.getAttribute("aria-disabled") === "true" ||
    !botao.ownerDocument.querySelector("[data-interface-interna]") ||
    !window.matchMedia?.("(prefers-reduced-motion: no-preference)").matches ||
    typeof botao.animate !== "function"
  ) return;

  // O brilho volta em 160 ms. As dimensões do alvo e o anel de foco ficam estáveis.
  animate(botao, { filter: ["none", "brightness(0.92)", "none"] }, { duration: 0.16, ease: "easeInOut" });
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, feedbackDeAcao, onPointerDown, onClick, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    const comFeedback = !asChild && (feedbackDeAcao ?? props.type === "submit");
    return (
      <Comp
        className={cn(buttonVariants({ variant, size, className }))}
        ref={ref}
        {...props}
        data-feedback-de-acao={comFeedback ? "" : undefined}
        onPointerDown={comFeedback ? (event) => {
          onPointerDown?.(event);
          if (!event.defaultPrevented && event.button === 0) realcarAcionamento(event.currentTarget);
        } : onPointerDown}
        onClick={comFeedback ? (event) => {
          // O clique sem ponteiro também cobre o Enter no campo do formulário
          // e a ativação por tecnologia assistiva. O toque já respondeu ao pressionar.
          if (!event.defaultPrevented && event.detail === 0) realcarAcionamento(event.currentTarget);
          onClick?.(event);
        } : onClick}
      />
    );
  },
);
Button.displayName = "Button";

export { Button, buttonVariants };
