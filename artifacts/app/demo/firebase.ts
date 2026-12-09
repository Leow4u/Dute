// A apresentação funciona também quando a máquina que a gera tem Firebase configurado.
export const firebaseConfigError = null;
export const firebaseApp = null;
export const firebaseAuth = null;
export const firestore = null;
export const firebaseStorage = null;

export async function storageDoApp() {
  return firebaseStorage;
}
