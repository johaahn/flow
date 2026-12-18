#!/usr/bin/env python3
"""Télécharge les formulaires/notices officiels DGFiP (impots.gouv.fr) par cerfa et millésime.

Usage (poste avec accès réseau) :
    python3 tools/fetch_cerfa_dgfip.py 2065-sd 2026 [--slug 2065-not-sd] [--force]
    python3 tools/fetch_cerfa_dgfip.py --all 2026   # liasses usuelles

Les PDF sont déposés dans specs/cerfa/<millesime>/ (hors dépôt, gitignoré) ;
seuls les extraits fixtures (markdown) sont versionnés dans tests/fixtures/.
"""
from __future__ import annotations

import argparse
import re
import sys
import time
import urllib.request
from pathlib import Path

BASE = "https://www.impots.gouv.fr"
DEFAULT_DIR = "specs/cerfa"
RETRIES = 3

# Tous les cerfa supportés par TELEDEC (formats.cr FORM_KEYS + liasse complète) :
# (slug page formulaire impots.gouv.fr, préfixe fichier pdf)
FORMS = {
    # liasse IS (réel normal) + déclaration de résultat
    "2065": ("2065-sd", "2065-sd"),
    "2050": ("2050-liasse", "2050-liasse"),
    # liasse RSI (2033) + BIC/IR (2031)
    "2033": ("2033-sd", "2033-sd"),
    "2031": ("2031-sd", "2031-sd"),
    # BNC (2035 + annexes) et SCI (2072)
    "2035": ("2035-sd", "2035-sd"),
    "2035-a": ("2035-a-sd", "2035-a-sd"),
    "2035-b": ("2035-b-sd", "2035-b-sd"),
    "2072": ("2072-sd", "2072-sd"),
    # TVA marque blanche
    "3310-ca3": ("3310-ca3-sd", "3310-ca3-sd"),
    "3517-sca12": ("3517-sca12-sd", "3517-sca12-sd"),
    # DAS2 et relevés d'IS
    "das2": ("2120-sd", "2120-sd"),
    "2571": ("2571-sd", "2571-sd"),
    "2572": ("2572-sd", "2572-sd"),
}


def _fetch(url: str) -> bytes:
    last = None
    for attempt in range(1, RETRIES + 1):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
            with urllib.request.urlopen(req, timeout=30) as resp:
                return resp.read()
        except Exception as exc:
            last = exc
            if attempt < RETRIES:
                time.sleep(1.5 * attempt)
    raise RuntimeError(f"échec GET {url}: {last}")


def _form_page_url(slug: str) -> str | None:
    """Retrouve la page du formulaire via le sitemap (les slugs seuls 404)."""
    sm = _fetch(f"{BASE}/sitemap.xml").decode("utf-8", "ignore")
    pages = re.findall(r"<loc>([^<]*/formulaire/" + re.escape(slug) + r"/[^<]*)</loc>", sm)
    return pages[0] if pages else None


def _pdf_url(slug: str, year: int) -> str | None:
    """Retrouve l'URL du PDF <slug> pour le millésime via la page du formulaire."""
    page_url = _form_page_url(slug)
    if not page_url:
        return None
    text = _fetch(page_url).decode("utf-8", "ignore")
    links = re.findall(r'/sites/default/files/formulaires/[^"\']*?\.pdf', text)
    year_links = [l for l in links if f"/{year}/" in l and slug in l]
    if not year_links:
        return None
    return BASE + sorted(year_links)[-1]


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("millesime", type=int, help="ex. 2026")
    ap.add_argument("cerfa", nargs="?", help="ex. 2065, 2050, 3310-ca3 (défaut: --all)")
    ap.add_argument("--slug", help="slug de la page formulaire (défaut: dérivé du cerfa)")
    ap.add_argument("--all", action="store_true", help="télécharge les formulaires usuels")
    ap.add_argument("--force", action="store_true")
    args = ap.parse_args(argv)

    dest = Path(DEFAULT_DIR) / str(args.millesime)
    targets = list(FORMS.items()) if (args.all or not args.cerfa) else [(args.cerfa, (args.slug or FORMS.get(args.cerfa, (args.cerfa, args.cerfa))[0], args.slug or FORMS.get(args.cerfa, (args.cerfa, args.cerfa))[1]))]
    failed = 0
    for cerfa, (slug, prefix) in targets:
        try:
            url = _pdf_url(slug, args.millesime)
            if not url:
                print(f"KO  {cerfa} {args.millesime}: aucun PDF trouvé pour ce millésime")
                failed += 1
                continue
            name = url.rsplit("/", 1)[-1]
            path = dest / name
            if path.exists() and not args.force:
                print(f"SKIP {name} (déjà en cache)")
                continue
            dest.mkdir(parents=True, exist_ok=True)
            data = _fetch(url)
            if not data.startswith(b"%PDF"):
                raise RuntimeError("réponse non PDF")
            tmp = path.with_suffix(".pdf.tmp")
            tmp.write_bytes(data)
            tmp.replace(path)
            print(f"OK  {name} ({len(data)} o) ← {url}")
        except RuntimeError as exc:
            failed += 1
            print(f"KO  {cerfa}: {exc}", file=sys.stderr)
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
