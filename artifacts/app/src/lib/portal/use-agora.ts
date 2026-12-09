import { useEffect, useState } from "react";

/** Atualiza os prazos enquanto a pessoa permanece na tela, sem reler a API. */
export function useAgoraDoPortal() {
  const [agora, setAgora] = useState(() => new Date());
  useEffect(() => {
    const intervalo = window.setInterval(() => setAgora(new Date()), 60_000);
    return () => window.clearInterval(intervalo);
  }, []);
  return agora;
}
