#!/usr/bin/env python3
"""Marca um artefato já buildado para não ser indexado.

Não é chamado por nenhum workflow. Quem for publicar a homologação roda
este script à parte, e só nesse ambiente. Os arquivos de origem da
produção ficam com "index, follow", o robots.txt de Allow e o nginx sem
X-Robots-Tag.
"""

from __future__ import annotations

import argparse
import re
from pathlib import Path

ROBOTS = "noindex, nofollow"
CABECALHO = '    add_header X-Robots-Tag "noindex, nofollow" always;\n'
ROBOTS_TXT = "User-agent: *\nDisallow: /\n"


def html_sem_index(html: str) -> str:
    troca = f'<meta name="robots" content="{ROBOTS}" />'
    novo, vezes = re.subn(
        r'<meta name="robots" content="index, follow"\s*/>',
        troca,
        html,
        count=1,
    )
    if vezes != 1:
        raise SystemExit("index.html sem a meta robots de produção")
    return novo


def nginx_sem_index(texto: str) -> str:
    linhas: list[str] = []
    for linha in texto.splitlines(keepends=True):
        linhas.append(linha)
        if re.match(r"\s*location\s+", linha) and "{" in linha:
            linhas.append(CABECALHO)
    saida = "".join(linhas)
    if saida.count("X-Robots-Tag") != len(re.findall(r"^\s*location\s+", texto, re.M)):
        raise SystemExit("nginx: um location ficou sem X-Robots-Tag")
    return saida


def aplicar(html: Path, robots: Path, nginx: Path, nginx_saida: Path) -> None:
    html.write_text(html_sem_index(html.read_text(encoding="utf-8")), encoding="utf-8")
    robots.write_text(ROBOTS_TXT, encoding="utf-8")
    nginx_saida.write_text(nginx_sem_index(nginx.read_text(encoding="utf-8")), encoding="utf-8")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--html", type=Path, required=True)
    parser.add_argument("--robots", type=Path, required=True)
    parser.add_argument("--nginx", type=Path, required=True)
    parser.add_argument("--nginx-saida", type=Path, required=True)
    args = parser.parse_args()
    aplicar(args.html, args.robots, args.nginx, args.nginx_saida)


if __name__ == "__main__":
    main()
