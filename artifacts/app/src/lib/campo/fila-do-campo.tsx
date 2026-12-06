import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ref } from "firebase/storage";

import { useAppUser } from "../auth";
import { enviarComProgresso } from "../envio-de-fotos";
import { prepararFotoDaOs } from "../operacao/enviar-foto";
import { obterStorage } from "../storage-do-app";
import { chamarOperacao, mensagemDoErro, novaChave } from "../operacao/api";
import { adiado, avisoDaFila, destinoDoErro, enfileirar, faltaParaEnviar, fotoDoRegistro, registroNovo, type FalhaDaFila, type NovoRegistro, type RegistroNaFila } from "./fila";
import { armazemNoAparelho, type ArmazemDaFila } from "./fila-guardada";
import { tirarFotosRecusadas } from "./vistoria";

/**
 * A fila do campo no aparelho (partes 3.8b e 3.8c): envia um registro de cada
 * vez, na ordem; sem sinal, espera e tenta de novo; recusado pela callable,
 * sai da fila e aparece como falha. A fila fica guardada no IndexedDB (por
 * pessoa): fechar o app sem sinal não perde nada, e ela volta ao abrir. Nada
 * sai antes de a fila guardada carregar, para a ordem continuar a dos toques.
 * A falha também fica guardada, até a pessoa dispensar.
 */

export type { FalhaDaFila };

type ContextoDaFila = {
  pendentes: readonly RegistroNaFila[];
  falhas: readonly FalhaDaFila[];
  online: boolean;
  aviso: string | null;
  enviar: (novo: NovoRegistro) => void;
  dispensarFalha: (chave: string) => void;
};

const Contexto = createContext<ContextoDaFila | null>(null);

function useOnline(): boolean {
  const [online, setOnline] = useState(() => (typeof navigator === "undefined" ? true : navigator.onLine));
  useEffect(() => {
    const ligar = () => setOnline(true);
    const desligar = () => setOnline(false);
    window.addEventListener("online", ligar);
    window.addEventListener("offline", desligar);
    return () => {
      window.removeEventListener("online", ligar);
      window.removeEventListener("offline", desligar);
    };
  }, []);
  return online;
}

async function enviarRegistro(registro: RegistroNaFila): Promise<void> {
  if (registro.foto) {
    const storage = await obterStorage();
    if (!storage) throw new Error("Firebase não configurado.");
    // O IndexedDB também devolve fotos antigas como Blob, sem nome.
    const { arquivo: blob, caminho, contentType } = registro.foto;
    const original = new File([blob], caminho.split("/").pop() ?? "foto", { type: contentType });
    const arquivo = await prepararFotoDaOs(original);
    await enviarComProgresso(ref(storage, caminho), arquivo, { contentType }).catch((error: unknown) => {
      // Já subiu numa tentativa anterior: o storage.rules não deixa sobrescrever.
      if ((error as { code?: string })?.code !== "storage/unauthorized") throw error;
    });
  }
  await chamarOperacao(registro.callable, registro.dados);
}

export function FilaDoCampoProvider({ children, armazem: armazemDado }: { children: ReactNode; armazem?: ArmazemDaFila }) {
  const online = useOnline();
  const { user } = useAppUser();
  const uid = user?.uid ?? null;
  const armazem = useMemo(() => armazemDado ?? armazemNoAparelho(), [armazemDado]);
  const [fila, setFila] = useState<RegistroNaFila[]>([]);
  const [carregada, setCarregada] = useState(false);
  const [falhas, setFalhas] = useState<FalhaDaFila[]>([]);
  const [relogio, setRelogio] = useState(0);
  const enviando = useRef<string | null>(null);
  // As chaves que esta tela gravou ou carregou: só elas podem sair do aparelho.
  const conhecidas = useRef<Set<string>>(new Set());

  // Ao abrir: a fila guardada da pessoa vem antes do que já foi tocado agora,
  // e as falhas que ela não dispensou voltam.
  useEffect(() => {
    if (!uid) return undefined;
    let vivo = true;
    setCarregada(false);
    void Promise.all([
      armazem.carregar(uid).catch(() => [] as RegistroNaFila[]),
      armazem.carregarFalhas(uid).catch(() => [] as FalhaDaFila[]),
    ]).then(([guardada, falhasGuardadas]) => {
      if (!vivo) return;
      conhecidas.current = new Set(guardada.map((registro) => registro.chave));
      setFila((atual) => [...guardada, ...atual.filter((registro) => !guardada.some((outro) => outro.chave === registro.chave))]);
      setFalhas((atual) => [...falhasGuardadas, ...atual.filter((falha) => !falhasGuardadas.some((outra) => outra.chave === falha.chave))]);
      setCarregada(true);
    });
    return () => {
      vivo = false;
    };
  }, [armazem, uid]);

  // A cada mudança, grava a fila e tira do aparelho só o que esta tela viu
  // sair (chegou, foi recusado ou foi substituído).
  useEffect(() => {
    if (!uid || !carregada) return;
    const atuais = new Set(fila.map((registro) => registro.chave));
    const removidas = [...conhecidas.current].filter((chave) => !atuais.has(chave));
    conhecidas.current = atuais;
    void armazem.guardar(uid, fila, removidas).catch(() => undefined);
  }, [armazem, uid, carregada, fila]);

  // As falhas também: trocar de tela ou fechar o app não as apaga.
  useEffect(() => {
    if (!uid || !carregada) return;
    void armazem.guardarFalhas(uid, falhas).catch(() => undefined);
  }, [armazem, uid, carregada, falhas]);

  const enviar = useCallback((novo: NovoRegistro) => {
    setFila((atual) => enfileirar(atual, registroNovo(novo, novaChave(), new Date()), enviando.current));
  }, []);

  useEffect(() => {
    const proximo = fila[0];
    if (!carregada || !online || !proximo || enviando.current) return undefined;
    // Depois de uma falha de rede, espera a vez dele (o sinal voltando também dispara).
    const falta = faltaParaEnviar(proximo, new Date());
    if (falta > 0) {
      const espera = window.setTimeout(() => setRelogio((valor) => valor + 1), falta);
      return () => window.clearTimeout(espera);
    }
    enviando.current = proximo.chave;
    void enviarRegistro(proximo)
      .then(() => setFila((atual) => atual.filter((item) => item.chave !== proximo.chave)))
      .catch((error: unknown) => {
        if (destinoDoErro(error) === "desistir") {
          const foto = fotoDoRegistro(proximo);
          // A foto recusada nunca chega à OS: sai do rascunho da vistoria, que com ela não se envia.
          if (foto && typeof proximo.dados.numero === "string") tirarFotosRecusadas(proximo.dados.numero, new Set([foto]));
          setFila((atual) => atual.filter((item) => item.chave !== proximo.chave));
          setFalhas((atual) => [...atual, { chave: proximo.chave, rotulo: proximo.rotulo, mensagem: mensagemDoErro(error), ...(foto ? { foto } : {}) }]);
          return;
        }
        setFila((atual) => atual.map((item) => (item.chave === proximo.chave ? adiado(item, new Date()) : item)));
      })
      .finally(() => {
        enviando.current = null;
        setRelogio((valor) => valor + 1);
      });
    return undefined;
    // O relógio dispara a próxima tentativa; a fila e o sinal, o próximo envio.
  }, [fila, online, relogio, carregada]);

  // O sinal voltou: quem esperava a vez tenta já.
  useEffect(() => {
    if (online) setFila((atual) => (atual.some((item) => item.esperarAte) ? atual.map((item) => ({ ...item, esperarAte: null })) : atual));
  }, [online]);

  const valor = useMemo<ContextoDaFila>(
    () => ({
      pendentes: fila,
      falhas,
      online,
      aviso: avisoDaFila(fila.length, online),
      enviar,
      dispensarFalha: (chave) => setFalhas((atual) => atual.filter((falha) => falha.chave !== chave)),
    }),
    [fila, falhas, online, enviar],
  );
  return <Contexto.Provider value={valor}>{children}</Contexto.Provider>;
}

export function useFilaDoCampo(): ContextoDaFila {
  const valor = useContext(Contexto);
  if (!valor) throw new Error("useFilaDoCampo deve ser usado dentro de FilaDoCampoProvider.");
  return valor;
}
