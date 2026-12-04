import { useLayoutEffect, type RefObject } from "react";

// Os avisos continuam no DOM da leitura (foco, diálogos e tentativas locais).
// A altura real de cada aviso determina onde cabe o próximo, inclusive com zoom.
const avisos = new Set<HTMLElement>();
let observador: ResizeObserver | undefined;

function posicionar() {
  const alturas = new Map<Element | null, number>();
  for (const aviso of avisos) {
    const caixa = aviso.getBoundingClientRect();
    if (!caixa.height) continue;
    const dialogo = aviso.closest('[role="dialog"], [role="alertdialog"]');
    const abaixo = alturas.get(dialogo) ?? 0;
    aviso.style.setProperty("--avisos-abaixo", `${abaixo}px`);
    alturas.set(dialogo, abaixo + caixa.height + 8);
  }
}

export function usePilhaDeReconexao(raiz: RefObject<HTMLElement | null>, ativo: boolean) {
  useLayoutEffect(() => {
    const aviso = raiz.current;
    if (!ativo || !aviso) return;
    avisos.add(aviso);
    if (typeof ResizeObserver !== "undefined") {
      observador ??= new ResizeObserver(posicionar);
      observador.observe(aviso);
    }
    posicionar();
    return () => {
      observador?.unobserve(aviso);
      avisos.delete(aviso);
      aviso.style.removeProperty("--avisos-abaixo");
      if (avisos.size) posicionar();
      else {
        observador?.disconnect();
        observador = undefined;
      }
    };
  }, [ativo, raiz]);
}
