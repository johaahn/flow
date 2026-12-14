"""Exports des écritures : FEC (obligation légale), XLS (Excel), ASCII (plat).

- FEC : fichier plat conforme à l'article A.47 A-1 du LPF (18 champs, séparateur
  tabulation, dates AAAAMMJJ, montants à virgule décimale) ;
- XLS : classeur .xlsx (openpyxl) pour échange avec l'expert-comptable ;
- ASCII : fichier plat point-virgule (date;journal;compte;libellé;débit;crédit).
"""

import io

from app.fec import FEC_FIELDS


def _comptes_index(data: dict) -> dict:
    return {c["id"]: c for c in data.get("comptes", [])}


def _journaux_index(data: dict) -> dict:
    return {j["id"]: j for j in data.get("journaux", [])}


def _fmt_date_fec(date_str: str) -> str:
    """AAAA-MM-JJ -> AAAAMMJJ (format FEC plat)."""
    return date_str.replace("-", "") if date_str else ""


def _fmt_montant_fec(v) -> str:
    """Montant en virgule décimale, 2 décimales (format FEC)."""
    return f"{float(v or 0):.2f}".replace(".", ",")


def export_fec(data: dict) -> bytes:
    """Export FEC plat conforme art. A.47 A-1 du LPF (18 champs, tabulations)."""
    lines = ["\t".join(FEC_FIELDS)]
    comptes = _comptes_index(data)
    journaux = _journaux_index(data)
    for e in data.get("ecritures", []):
        compte = comptes.get(e.get("compte_id"), {})
        journal = journaux.get(e.get("journal_id"), {})
        row = {
            "JournalCode": journal.get("code", ""),
            "JournalLib": journal.get("libelle", ""),
            "EcritureNum": str(e.get("ecriture_num") or e.get("id", "")),
            "EcritureDate": _fmt_date_fec(e.get("date", "")),
            "CompteNum": compte.get("numero", ""),
            "CompteLib": compte.get("libelle", ""),
            "CompAuxNum": "",
            "CompAuxLib": "",
            "PieceRef": e.get("piece_ref", "") or "",
            "PieceDate": "",
            "EcritureLib": e.get("libelle", ""),
            "Debit": _fmt_montant_fec(e.get("debit", 0)),
            "Credit": _fmt_montant_fec(e.get("credit", 0)),
            "EcritureLet": "",
            "DateLet": "",
            "ValidDate": "",
            "Montantdevise": "",
            "Idevise": "",
        }
        lines.append("\t".join(row[f] for f in FEC_FIELDS))
    return ("\r\n".join(lines) + "\r\n").encode("utf-8")


def export_ascii(data: dict) -> bytes:
    """Export ASCII plat : date;journal;compte;libellé;débit;crédit."""
    lines = ["date;journal;compte;libelle;debit;credit"]
    comptes = _comptes_index(data)
    journaux = _journaux_index(data)
    for e in data.get("ecritures", []):
        compte = comptes.get(e.get("compte_id"), {})
        journal = journaux.get(e.get("journal_id"), {})
        libelle = (e.get("libelle", "") or "").replace(";", ",").replace("\n", " ").replace("\r", " ")
        lines.append(";".join([
            e.get("date", ""),
            journal.get("code", ""),
            compte.get("numero", ""),
            libelle,
            f"{float(e.get('debit', 0) or 0):.2f}",
            f"{float(e.get('credit', 0) or 0):.2f}",
        ]))
    return ("\n".join(lines) + "\n").encode("utf-8")


def export_xls(data: dict) -> bytes:
    """Export XLS (.xlsx) via openpyxl : feuille 'Écritures' avec en-tête en gras."""
    from openpyxl import Workbook
    from openpyxl.styles import Font

    wb = Workbook()
    ws = wb.active
    ws.title = "Écritures"
    headers = ["Date", "Journal", "Compte", "Libellé", "Débit", "Crédit", "État", "Pièce"]
    ws.append(headers)
    for cell in ws[1]:
        cell.font = Font(bold=True)
    comptes = _comptes_index(data)
    journaux = _journaux_index(data)
    for e in data.get("ecritures", []):
        compte = comptes.get(e.get("compte_id"), {})
        journal = journaux.get(e.get("journal_id"), {})
        ws.append([
            e.get("date", ""),
            journal.get("code", ""),
            compte.get("numero", ""),
            e.get("libelle", ""),
            float(e.get("debit", 0) or 0),
            float(e.get("credit", 0) or 0),
            e.get("etat", ""),
            e.get("piece_ref", "") or "",
        ])
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()
