"""Travas no texto dos workflows do GitHub Actions.

Rodar da raiz do repositório:

    python -m unittest discover -s tools -p "test_*.py" -v
"""

from __future__ import annotations

import re
import unittest
from pathlib import Path

WORKFLOWS = Path(__file__).resolve().parent.parent / ".github" / "workflows"


class ChromiumTest(unittest.TestCase):
    def test_playwright_instala_so_o_chromium(self) -> None:
        # Em 22/10/2026 o --with-deps levou 12 min baixando pelo apt fontes e
        # xvfb que o teste headless não usa; o runner já tem as bibliotecas.
        for workflow in sorted(WORKFLOWS.glob("*.yml")):
            comandos = [
                linha
                for linha in workflow.read_text(encoding="utf-8").splitlines()
                if "playwright" in linha and not linha.lstrip().startswith("#")
            ]
            with self.subTest(workflow=workflow.name):
                self.assertFalse([linha for linha in comandos if "--with-deps" in linha or "install-deps" in linha])

    def test_os_dois_testes_de_login_continuam_instalando_o_chromium(self) -> None:
        for nome in ("ci.yml", "publicar.yml"):
            with self.subTest(workflow=nome):
                self.assertIn("playwright/cli.js\" install chromium", (WORKFLOWS / nome).read_text(encoding="utf-8"))


class BancoRhTest(unittest.TestCase):
    """O banco-rh.yml cria banco: só por disparo manual, nos projetos da publicação."""

    def setUp(self) -> None:
        self.texto = (WORKFLOWS / "banco-rh.yml").read_text(encoding="utf-8")

    def test_so_roda_por_disparo_manual(self) -> None:
        gatilhos = re.search(r"^on:\n((?:  .*\n)+)", self.texto, re.MULTILINE)
        assert gatilhos is not None
        self.assertEqual(re.findall(r"^  (\w+):", gatilhos.group(1), re.MULTILINE), ["workflow_dispatch"])

    def test_os_projetos_sao_os_da_publicacao(self) -> None:
        # O número do projeto vai no provedor do Workload Identity; trocado,
        # o login do job cai em outro projeto ou falha.
        publicados = {}
        for nome, ambiente in (("homologacao.yml", "homologacao"), ("ci.yml", "producao")):
            texto = (WORKFLOWS / nome).read_text(encoding="utf-8")
            projeto = re.search(r"project_id: (\S+)\n\s+project_number: \"(\d+)\"", texto)
            assert projeto is not None
            publicados[ambiente] = projeto.groups()
        self.assertIn(f"inputs.ambiente == 'producao' && '{publicados['producao'][0]}' || '{publicados['homologacao'][0]}'", self.texto)
        self.assertIn(f"inputs.ambiente == 'producao' && '{publicados['producao'][1]}' || '{publicados['homologacao'][1]}'", self.texto)

    def test_usa_a_conta_das_functions_e_o_script(self) -> None:
        self.assertIn("service_account: github-actions-functions@${{ env.PROJECT_ID }}.iam.gserviceaccount.com", self.texto)
        self.assertIn('run: bash tools/banco_rh.sh "${PROJECT_ID}"', self.texto)


class TesteRestauracaoTest(unittest.TestCase):
    """O teste-restauracao.yml cria e apaga banco na produção: só por disparo manual."""

    def setUp(self) -> None:
        self.texto = (WORKFLOWS / "teste-restauracao.yml").read_text(encoding="utf-8")

    def test_so_roda_por_disparo_manual(self) -> None:
        gatilhos = re.search(r"^on:\n((?:  .*\n)+)", self.texto, re.MULTILINE)
        assert gatilhos is not None
        self.assertEqual(re.findall(r"^  (\w+):", gatilhos.group(1), re.MULTILINE), ["workflow_dispatch"])

    def test_o_projeto_e_o_da_producao(self) -> None:
        # O backup só existe na produção; o número vai no provedor do Workload Identity.
        producao = re.search(r"project_id: (\S+)\n\s+project_number: \"(\d+)\"", (WORKFLOWS / "ci.yml").read_text(encoding="utf-8"))
        assert producao is not None
        self.assertIn(f"PROJECT_ID: {producao.group(1)}\n", self.texto)
        self.assertIn(f'PROJECT_NUMBER: "{producao.group(2)}"\n', self.texto)

    def test_os_bancos_sao_os_da_ferramenta(self) -> None:
        import teste_restauracao

        opcoes = re.search(r"      banco:\n(?:        .*\n)*?        options:\n((?:          - .*\n)+)", self.texto)
        assert opcoes is not None
        self.assertEqual(
            [opcao.strip().removeprefix("- ").strip('"') for opcao in opcoes.group(1).splitlines()],
            list(teste_restauracao.BANCOS),
        )

    def test_a_entrada_vai_por_variavel_e_nunca_no_comando(self) -> None:
        self.assertIn("BANCO: ${{ inputs.banco }}", self.texto)
        comandos = [linha for linha in self.texto.splitlines() if linha.strip().startswith("run:")]
        self.assertEqual(
            comandos,
            [
                '        run: python3 tools/teste_restauracao.py --projeto "${PROJECT_ID}" --banco "${BANCO}"'
                ' ${EXECUTAR} --resumo "${GITHUB_STEP_SUMMARY}"'
            ],
        )

    def test_usa_a_conta_das_functions(self) -> None:
        self.assertIn("service_account: github-actions-functions@${{ env.PROJECT_ID }}.iam.gserviceaccount.com", self.texto)


class RunnerLabelTest(unittest.TestCase):
    """O runner sai da variável RUNNER_LABEL; vazio, o fallback deste arquivo."""

    def test_todo_runs_on_le_a_variavel(self) -> None:
        for workflow in sorted(WORKFLOWS.glob("*.yml")):
            for numero, linha in enumerate(workflow.read_text(encoding="utf-8").splitlines(), start=1):
                if "runs-on:" not in linha or linha.lstrip().startswith("#"):
                    continue
                with self.subTest(workflow=workflow.name, linha=numero):
                    self.assertIn("vars.RUNNER_LABEL", linha)


class WmsIntegrationEmulatorsTest(unittest.TestCase):
    def test_reconvite_inicia_auth_local_sem_credenciais_reais(self) -> None:
        import json
        root = WORKFLOWS.parent.parent
        config = json.loads((root / "firebase.json").read_text(encoding="utf-8"))
        auth = config["emulators"].get("auth")
        self.assertIsNotNone(auth, "O reconvite exige o emulador Auth declarado, não só --only auth.")
        self.assertEqual(auth["host"], "127.0.0.1")
        self.assertNotEqual(auth["port"], config["emulators"]["storage"]["port"])
        script = json.loads((root / "functions/wms/package.json").read_text(encoding="utf-8"))["scripts"]["test:integration"]
        emuladores = re.search(r"--only ([^ ]+)", script)
        self.assertIsNotNone(emuladores)
        self.assertIn("auth", emuladores.group(1).split(","))


class NoindexHomologTest(unittest.TestCase):
    """O script marca um artefato. A origem da produção fica indexável."""

    def test_a_origem_continua_indexavel(self) -> None:
        raiz = WORKFLOWS.parent.parent
        self.assertIn('content="index, follow"', (raiz / "artifacts/app/index.html").read_text(encoding="utf-8"))
        self.assertNotIn("X-Robots-Tag", (raiz / "deploy/cloud-run/nginx.conf").read_text(encoding="utf-8"))
        self.assertIn("Allow: /", (raiz / "artifacts/app/public/robots.txt").read_text(encoding="utf-8"))

    def test_publicacao_aplica_noindex_apenas_na_homologacao(self) -> None:
        workflow = (WORKFLOWS / "publicar.yml").read_text(encoding="utf-8")
        condicional = r'(?ms)^          if \[ "\$AMBIENTE" = "homologacao" \]; then\n(.*?)^          fi$'
        guardas = re.findall(condicional, workflow)
        marca = "python3 tools/noindex_homolog.py"
        self.assertEqual(workflow.count(marca), 1)
        marcacao = [bloco for bloco in guardas if marca in bloco]
        self.assertEqual(len(marcacao), 1)
        self.assertNotIn("          else", marcacao[0])
        nginx_marcado = 'cp "$RUNNER_TEMP/nginx-homolog.conf" "${STAGE_DIR}/deploy/cloud-run/nginx.conf"'
        nginx_padrao = 'cp deploy/cloud-run/nginx.conf "${STAGE_DIR}/deploy/cloud-run/"'
        self.assertEqual(workflow.count(nginx_marcado), 1)
        copias = [bloco for bloco in guardas if nginx_marcado in bloco]
        self.assertEqual(len(copias), 1)
        homologacao, _, producao = copias[0].partition("          else\n")
        self.assertIn(nginx_marcado, homologacao)
        self.assertIn(nginx_padrao, producao)

    def test_o_script_marca_o_artefato_e_nao_a_producao(self) -> None:
        import tempfile
        from pathlib import Path
        import importlib.util

        raiz = WORKFLOWS.parent.parent
        spec = importlib.util.spec_from_file_location("noindex_homolog", raiz / "tools/noindex_homolog.py")
        assert spec and spec.loader
        modulo = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(modulo)
        with tempfile.TemporaryDirectory() as pasta:
            base = Path(pasta)
            html = base / "index.html"
            html.write_text((raiz / "artifacts/app/index.html").read_text(encoding="utf-8"), encoding="utf-8")
            robots = base / "robots.txt"
            robots.write_text((raiz / "artifacts/app/public/robots.txt").read_text(encoding="utf-8"), encoding="utf-8")
            nginx = raiz / "deploy/cloud-run/nginx.conf"
            saida = base / "nginx.conf"
            modulo.aplicar(html, robots, nginx, saida)
            marcado = html.read_text(encoding="utf-8")
            self.assertIn('content="noindex, nofollow"', marcado)
            self.assertNotIn('content="index, follow"', marcado)
            self.assertEqual(robots.read_text(encoding="utf-8"), "User-agent: *\nDisallow: /\n")
            conf = saida.read_text(encoding="utf-8")
            locais = len(re.findall(r"^\s*location\s+", nginx.read_text(encoding="utf-8"), re.M))
            self.assertEqual(conf.count('X-Robots-Tag "noindex, nofollow"'), locais)
            self.assertGreater(locais, 0)
        self.assertIn('content="index, follow"', (raiz / "artifacts/app/index.html").read_text(encoding="utf-8"))
        self.assertNotIn("X-Robots-Tag", (raiz / "deploy/cloud-run/nginx.conf").read_text(encoding="utf-8"))


class PublicacaoDasFunctionsTest(unittest.TestCase):
    """Uma codebase por vez. A default vai em lotes: a codebase inteira estoura a cota de mutação."""

    def test_publica_uma_codebase_por_vez_com_a_lista_do_firebase_json(self) -> None:
        workflow = (WORKFLOWS / "publicar.yml").read_text(encoding="utf-8")
        self.assertNotIn("firebase deploy --only functions --project", workflow)
        self.assertIn('--only "functions:${codebase}"', workflow)
        self.assertIn("require('./firebase.json').functions.map", workflow)
        self.assertIn("for tentativa in 1 2 3", workflow)
        # A default, a maior, é a última: as instâncias ociosas dela esgotaram a cota de CPU do Cloud Run.
        self.assertIn("filter((x) => x !== 'default'), ...c.filter((x) => x === 'default')", workflow)
        # A conferência do invoker vem depois de todas as codebases.
        self.assertLess(
            workflow.index('--only "functions:${codebase}"'),
            workflow.index("check_functions_invoker.ps1"),
        )

    def test_a_default_sai_em_lotes_e_as_outras_codebases_inteiras(self) -> None:
        workflow = (WORKFLOWS / "publicar.yml").read_text(encoding="utf-8")
        self.assertIn('if [ "${codebase}" = "default" ]; then', workflow)
        self.assertIn("tools/deploy-functions-em-lotes.mjs", workflow)
        self.assertIn("--codebase default", workflow)
        self.assertIn("--compilar functions/wms", workflow)
        self.assertIn("--entrada functions/wms/lib/index.js", workflow)
        self.assertIn('TAMANHO_DO_LOTE: "25"', workflow)
        self.assertIn('PAUSA_ENTRE_LOTES: "80"', workflow)
        self.assertIn('PAUSA_RETRY_COTA: "90"', workflow)
        self.assertIn('TENTATIVAS_DO_LOTE: "3"', workflow)
        self.assertLess(workflow.index("deploy-functions-em-lotes.mjs"), workflow.index("check_functions_invoker.ps1"))
        deploys = [
            linha
            for linha in workflow.splitlines()
            if "firebase deploy" in linha and not linha.lstrip().startswith("#")
        ]
        self.assertTrue(deploys)
        self.assertTrue(all("--force" not in linha for linha in deploys))
        # A conta do job de functions não muda.
        self.assertIn(
            "GCP_SERVICE_ACCOUNT: github-actions-functions@${{ inputs.project_id }}.iam.gserviceaccount.com",
            workflow,
        )


if __name__ == "__main__":
    unittest.main()
