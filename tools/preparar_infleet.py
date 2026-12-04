"""Predeploy da Operação. O marcador no build contém apenas a presença do binding."""
import os
from pathlib import Path
import shutil
import subprocess

HOMOLOGACAO = "dute-homolog"
SEGREDO = "INFLEET_API_TOKEN"


def preparar(projeto, pasta, executar=subprocess.run, *, consultar_token=False):
    if projeto != HOMOLOGACAO:
        return
    marcador = Path(pasta) / "lib" / "infleet-token-disponivel"
    marcador.unlink(missing_ok=True)
    if not consultar_token:
        print("Infleet simulada na homologação.")
        return
    resposta = executar(
        [shutil.which("gcloud") or "gcloud", "secrets", "versions", "describe", "latest",
         "--secret", SEGREDO, "--project", HOMOLOGACAO, "--format=value(state)", "--quiet"],
        capture_output=True, text=True, timeout=60,
    )
    if resposta.returncode:
        if "NOT_FOUND" in resposta.stderr:
            print("Infleet simulada na homologação. O token não tem versão disponível.")
            return
        # O CI tem permissões por segredo. Para nomes sem permissão, o Google
        # também pode responder 403 quando o segredo ainda não existe.
        if ("PERMISSION_DENIED" in resposta.stderr and "secretmanager.versions.get" in resposta.stderr
                and "or it may not exist" in resposta.stderr):
            print("::warning::O CI não consegue confirmar INFLEET_API_TOKEN. A homologação usará a posição simulada.")
            return
        raise RuntimeError("Falha ao verificar os metadados do token Infleet na homologação.")
    if resposta.stdout.strip() == "ENABLED":
        marcador.write_text("habilitado\n", encoding="utf-8")
    elif resposta.stdout.strip() in {"DISABLED", "DESTROYED"}:
        print("Infleet simulada na homologação. A versão mais recente do token está inativa.")
    else:
        raise RuntimeError("Estado desconhecido da versão do token Infleet.")


if __name__ == "__main__":
    preparar(os.environ.get("GCLOUD_PROJECT"), os.environ.get("RESOURCE_DIR"))
