import { useEffect, useState } from "react";

/** Tailwind `lg`: 1024 px. Abaixo disso o Comercial não pré-seleciona. */
export const CONSULTA_LG = "(min-width: 1024px)";

/** Sem `matchMedia` (teste, servidor), vale o desktop: o comportamento de hoje. */
export function telaLargaAgora(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return true;
  return window.matchMedia(CONSULTA_LG).matches;
}

export function useTelaLarga(): boolean {
  const [larga, setLarga] = useState(telaLargaAgora);
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return undefined;
    const consulta = window.matchMedia(CONSULTA_LG);
    const atualizar = () => setLarga(consulta.matches);
    atualizar();
    consulta.addEventListener("change", atualizar);
    return () => consulta.removeEventListener("change", atualizar);
  }, []);
  return larga;
}
