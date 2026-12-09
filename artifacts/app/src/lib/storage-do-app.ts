import type { FirebaseStorage } from "firebase/storage";

import { firebaseApp, firebaseStorage, storageDoApp } from "./firebase";

/**
 * O bucket do Storage. No app o SDK só entra aqui, quando alguém envia ou
 * abre um arquivo. Quem simula o módulo deixa `firebaseStorage` preenchido.
 */
export async function obterStorage(): Promise<FirebaseStorage | null> {
  if (firebaseStorage) return firebaseStorage;
  if (typeof storageDoApp === "function") return storageDoApp();
  return null;
}

/** Há bucket para ler: o simulado, ou o app configurado (o SDK entra na hora). */
export function storageConfigurado(): boolean {
  return Boolean(firebaseStorage || firebaseApp);
}
