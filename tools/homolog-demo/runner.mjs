export const PROJECT = "dute-homolog";
const marker = "DEMO-seed-homolog";

export function assertHomolog(env) {
  if (env.GCLOUD_PROJECT !== PROJECT) {
    throw new Error("O seed exige GCLOUD_PROJECT=dute-homolog.");
  }
  for (const key of [
    "PROJECT_ID",
    "FIREBASE_PROJECT_ID",
    "GOOGLE_CLOUD_PROJECT",
    "GCP_PROJECT",
    "CLOUDSDK_CORE_PROJECT",
    "CLOUDSDK_PROJECT",
  ]) {
    if (env[key] !== undefined && env[key] !== PROJECT) {
      throw new Error(`O projeto em ${key} diverge de dute-homolog.`);
    }
  }
  if (env.FIRESTORE_EMULATOR_HOST !== undefined) {
    const local = /^(?:127\.0\.0\.1|localhost|\[::1\]):([1-9]\d{0,4})$/.exec(
      env.FIRESTORE_EMULATOR_HOST,
    );
    if (!local || Number(local[1]) > 65535) {
      throw new Error(
        "O teste com emulador exige host de loopback e porta válida.",
      );
    }
  }
}

export function parseArgs(args) {
  const flags = new Set(args);
  const allowed = ["--confirmo-homolog", "--dry-run", "--aplicar", "--apagar"];
  if (
    args.some((arg) => !allowed.includes(arg)) ||
    flags.size !== args.length
  ) {
    throw new Error(
      "Argumento inválido ou repetido. Opções: " + allowed.join(", "),
    );
  }
  if (!flags.has("--confirmo-homolog")) {
    throw new Error("Confirme o destino com --confirmo-homolog.");
  }
  if (flags.has("--dry-run") && flags.has("--aplicar")) {
    throw new Error("--dry-run e --aplicar são incompatíveis.");
  }
  return {
    action: flags.has("--apagar") ? "clean" : "seed",
    dryRun: !flags.has("--aplicar"),
  };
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

    // Cadastro de RH e frota também identifica pessoas pelo CPF e veículos
    // pela placa. A consulta só lê os IDs para verificar a unicidade.
    if (action === "seed") {
      for (const doc of snapshots) {
        const { uniqueField, data } = byPath.get(doc.ref.path);
        if (doc.exists || !uniqueField) continue;
        const query = doc.ref.parent
          .where(uniqueField, "==", data[uniqueField])
          .limit(1)
          .select();
        if (!(await tx.get(query)).empty) {
          throw new Error(
            `Colisão em ${doc.ref.path}: ${uniqueField} já cadastrado.`,
          );
        }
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
      } else if (
        action === "seed" &&
        doc.ref.path === "customers/DEMO-IRIS" &&
        doc.get("document") !== byPath.get(doc.ref.path).data.document
      ) {
        // A primeira carga da Íris precede o CNPJ de demonstração. Atualize
        // só o documento fiscal, preservando as edições do cadastro em uso.
        tx.update(doc.ref, {
          document: byPath.get(doc.ref.path).data.document,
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
