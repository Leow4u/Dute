from datetime import date
from importlib.util import find_spec
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest


@unittest.skipUnless(find_spec("openpyxl"), "A importação de planilhas exige openpyxl.")
class BillingWorkbookTest(unittest.TestCase):
    def test_reimportar_conserva_pecas_historicas_sem_tarifar_ou_converter_em_pallets(self):
        from openpyxl import Workbook
        from import_btg_firestore import load_billing

        pieces = "→ Quantidade de móveis armazenados"
        products = "Quantidade de produtos armazenados"
        storage = "Posição Pallet – Armazenamento mensal"
        with TemporaryDirectory() as folder:
            path = Path(folder) / "demonstracao.xlsx"
            workbook = Workbook()
            sheet = workbook.active
            sheet.title = "MARÇO 25"
            for _ in range(4):
                sheet.append([None])
            sheet.append(["SERVIÇO / ITEM", "UNIDADE", "QTDE", "VALOR UNIT. LPU (R$)", "TOTAL (R$)"])
            sheet.append([pieces, "Peça(s)", 48, 0, 0])
            sheet.append([products, "Peça(s)", 95, 0, 0])
            sheet.append([storage, "Pallet/mês", 6, 10, 60])
            workbook.save(path)
            workbook.close()
            result = load_billing(path, as_of=date(2025, 4, 2))

        prices = {item["item"]: item for item in result["price_list"]}
        self.assertTrue(prices[pieces]["archived"])
        self.assertFalse(prices[pieces]["ativo"])
        self.assertTrue(prices[products]["ativo"])
        self.assertTrue(prices[storage]["ativo"])
        quantities = {row["price_list_id"]: row["qtde"] for row in result["manual"]}
        self.assertEqual(quantities, {prices[pieces]["id"]: 48, prices[products]["id"]: 95, prices[storage]["id"]: 6})
        self.assertEqual(result["periods"][0]["total"], 60)
