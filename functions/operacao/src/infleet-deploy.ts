import { existsSync } from "node:fs";

/** O predeploy escreve o marcador após conferir os metadados da versão em homologação. */
export function segredosDaInfleet(projectId: string): string[] {
  return projectId === "dute-homolog" && existsSync(new URL("./infleet-token-disponivel", import.meta.url))
    ? ["INFLEET_API_TOKEN"]
    : [];
}
