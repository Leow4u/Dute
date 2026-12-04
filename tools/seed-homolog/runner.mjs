export const PROJECT = "dute-homolog";
const marker = "DEMO-seed-homolog";

export function assertHomolog(env) {
  if (env.GOOGLE_CLOUD_PROJECT !== PROJECT) {
    throw new Error("O seed exige GOOGLE_CLOUD_PROJECT=dute-homolog.");
  }
  for (const key of [
    "PROJECT_ID",
    "FIREBASE_PROJECT_ID",
    "GCLOUD_PROJECT",
    "GCP_PROJECT",
    "CLOUDSDK_CORE_PROJECT",
    "CLOUDSDK_PROJECT",
  ]) {
    if (env[key] !== undefined && env[key] !== PROJECT) {
      throw new Error(`O projeto em ${key} diverge de dute-homolog.`);
    }
  }
  if (env.FIRESTORE_EMULATOR_HOST) {
    throw new Error("Este comando exige o Firestore de dute-homolog.");
  }
}

export async function applyFixtures(db, entries, action) {
  if (action !== "seed" && action !== "clean")
    throw new Error("Ação inválida.");
  const byPath = new Map(entries.map((entry) => [entry.path, entry]));
  if (
    entries.some((entry) => entry.database !== "(default)") ||
    byPath.size !== entries.length
  ) {
    throw new Error(
      "Manifesto inválido: banco inesperado ou caminho duplicado.",
    );
  }
  const refs = entries.map(({ path }) => db.doc(path));
  return db.runTransaction(async (tx) => {
    // Conferir a propriedade dentro da mesma transação também protege contra
    // um cadastro concorrente que ocupe um dos IDs entre a leitura e a escrita.
    const snapshots = await tx.getAll(...refs);
    for (const doc of snapshots) {
      if (doc.exists && doc.get("demoSeed") !== marker) {
        throw new Error(
          `Colisão em ${doc.ref.path}: o documento não pertence ao seed.`,
        );
      }
    }

    let changed = 0;
    for (const doc of snapshots) {
      if (action === "seed" && !doc.exists) {
        tx.create(doc.ref, {
          ...byPath.get(doc.ref.path).data,
          demoSeed: marker,
        });
        changed++;
      } else if (action === "clean" && doc.exists) {
        tx.delete(doc.ref);
        changed++;
      }
    }
    return changed;
  });
}
