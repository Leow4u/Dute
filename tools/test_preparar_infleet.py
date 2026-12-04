from pathlib import Path
from subprocess import CompletedProcess
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock

from preparar_infleet import preparar


class PrepararInfleetTest(unittest.TestCase):
    def setUp(self):
        pasta = TemporaryDirectory()
        self.addCleanup(pasta.cleanup)
        self.pasta = Path(pasta.name)
        (self.pasta / "lib").mkdir()
        self.marcador = self.pasta / "lib/infleet-token-disponivel"

    def test_publicacao_simulada_com_ou_sem_marcador_residual(self):
        executar = Mock(return_value=CompletedProcess([], 0, "ENABLED", ""))
        for residual in (False, True):
            with self.subTest(marcador_residual=residual):
                if residual:
                    self.marcador.touch()
                preparar("dute-homolog", self.pasta, executar)
                executar.assert_not_called()
                self.assertFalse(self.marcador.exists())

    def test_versao_habilitada_e_depois_ausente(self):
        executar = Mock(return_value=CompletedProcess([], 0, "ENABLED\n", ""))
        preparar("dute-homolog", self.pasta, executar, consultar_token=True)
        self.assertTrue(self.marcador.is_file())
        self.assertEqual(executar.call_args.args[0][1:], [
            "secrets", "versions", "describe", "latest", "--secret", "INFLEET_API_TOKEN",
            "--project", "dute-homolog", "--format=value(state)", "--quiet",
        ])
        executar.return_value = CompletedProcess([], 1, "", "NOT_FOUND")
        preparar("dute-homolog", self.pasta, executar, consultar_token=True)
        self.assertFalse(self.marcador.exists())

    def test_versao_inativa_ou_nome_invisivel_sem_binding(self):
        for resposta in (CompletedProcess([], 0, "DISABLED", ""),
                         CompletedProcess([], 1, "", "PERMISSION_DENIED: secretmanager.versions.get denied (or it may not exist)")):
            self.marcador.touch()
            preparar("dute-homolog", self.pasta, Mock(return_value=resposta), consultar_token=True)
            self.assertFalse(self.marcador.exists())

    def test_falha_de_rede_ou_permissao_explicita_interrompe_publicacao(self):
        for erro in ("UNAVAILABLE", "PERMISSION_DENIED: secretmanager.versions.get denied"):
            with self.subTest(erro=erro), self.assertRaises(RuntimeError):
                preparar("dute-homolog", self.pasta, Mock(return_value=CompletedProcess([], 1, "", erro)), consultar_token=True)

    def test_outros_projetos_nao_consultam_metadados(self):
        executar = Mock()
        self.marcador.touch()
        for consultar_token in (False, True):
            preparar("demo-local", self.pasta, executar, consultar_token=consultar_token)
            executar.assert_not_called()
            self.assertTrue(self.marcador.is_file())
