#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
make_pdfs.py — Génère toutes les pièces justificatives PDF de SuperCompany (exercice 2026)
à partir des JSON de data/ et des résultats de simulation.

Mise en page volontairement VARIÉE selon les partenaires (fournisseurs, clients) :
police, taille, couleur, format des montants/dates, tableaux, filigrane, bannière...
pour éprouver la détection OCR/LLM.

Sortie : test/SuperCompany/output/<dossier>/... + INDEX.md + pieces_index.json
"""
import hashlib
import json
import math
import os
import random

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "data")
OUT = os.path.join(ROOT, "output")
VERIF = os.path.join(ROOT, "verification")

MONTHS_FR = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet",
             "août", "septembre", "octobre", "novembre", "décembre"]


def jload(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def jwrite(path, obj):
    with open(path, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, indent=2)
        f.write("\n")


def eur(x):
    return round(x + 1e-9, 2)


# ------------------------------------------------------------------ moteur PDF brut
FONTS = {"F1": "Helvetica", "F2": "Helvetica-Bold", "F3": "Times-Roman",
         "F4": "Times-Bold", "F5": "Courier", "F6": "Courier-Bold"}
BOLD_OF = {"F1": "F2", "F3": "F4", "F5": "F6"}


def esc(s):
    b = str(s).encode("cp1252", errors="replace").decode("cp1252")
    return b.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")


class Doc:
    def __init__(self):
        self.pages = [[]]

    def _op(self, op):
        self.pages[-1].append(op)

    def text(self, x, y, s, font="F1", size=9, color=(0, 0, 0), angle=0):
        r, g, b = color
        col = f"{r:.3f} {g:.3f} {b:.3f} rg"
        if angle:
            c, sn = math.cos(math.radians(angle)), math.sin(math.radians(angle))
            self._op(f"{col} BT /{font} {size} Tf {c:.4f} {sn:.4f} {-sn:.4f} {c:.4f} {x:.1f} {y:.1f} Tm ({esc(s)}) Tj ET")
        else:
            self._op(f"{col} BT /{font} {size} Tf {x:.1f} {y:.1f} Td ({esc(s)}) Tj ET")

    def rect(self, x, y, w, h, stroke=None, fill=None, lw=0.7):
        ops = []
        if fill:
            ops.append(f"{fill[0]:.3f} {fill[1]:.3f} {fill[2]:.3f} rg {x:.1f} {y:.1f} {w:.1f} {h:.1f} re f")
        if stroke:
            ops.append(f"{stroke[0]:.3f} {stroke[1]:.3f} {stroke[2]:.3f} RG {lw} w {x:.1f} {y:.1f} {w:.1f} {h:.1f} re S")
        if ops:
            self._op(" ".join(ops))

    def hline(self, x1, y, x2, color=(0, 0, 0), lw=0.7):
        self._op(f"{color[0]:.3f} {color[1]:.3f} {color[2]:.3f} RG {lw} w {x1:.1f} {y:.1f} m {x2:.1f} {y:.1f} l S")

    def newpage(self):
        self.pages.append([])

    def save(self, path):
        os.makedirs(os.path.dirname(path), exist_ok=True)
        n_pages = len(self.pages)
        font_ids, next_id = {}, 3
        for k in FONTS:
            font_ids[k] = next_id
            next_id += 1
        page_ids, content_ids = [], []
        for _ in range(n_pages):
            page_ids.append(next_id); next_id += 1
            content_ids.append(next_id); next_id += 1
        kids = " ".join(f"{p} 0 R" for p in page_ids)
        bodies = {1: b"<< /Type /Catalog /Pages 2 0 R >>",
                  2: f"<< /Type /Pages /Kids [{kids}] /Count {n_pages} >>".encode()}
        for k, f in FONTS.items():
            bodies[font_ids[k]] = f"<< /Type /Font /Subtype /Type1 /BaseFont /{f} /Encoding /WinAnsiEncoding >>".encode()
        for i in range(n_pages):
            stream = "\n".join(self.pages[i]).encode("cp1252", errors="replace")
            bodies[content_ids[i]] = (b"<< /Length " + str(len(stream)).encode() + b" >>\nstream\n" + stream + b"\nendstream")
            bodies[page_ids[i]] = (f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << "
                                    + " ".join(f"/{k} {v} 0 R" for k, v in font_ids.items())
                                    + f" >> >> /Contents {content_ids[i]} 0 R >>").encode()
        with open(path, "wb") as fh:
            fh.write(b"%PDF-1.4\n")
            offsets = {}
            for i in range(1, next_id):
                offsets[i] = fh.tell()
                fh.write(f"{i} 0 obj\n".encode() + bodies[i] + b"\nendobj\n")
            xref = fh.tell()
            fh.write(f"xref\n0 {next_id}\n".encode())
            fh.write(b"0000000000 65535 f \n")
            for i in range(1, next_id):
                fh.write(f"{offsets[i]:010d} 00000 n \n".encode())
            fh.write(f"trailer\n<< /Size {next_id} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode())


# ------------------------------------------------------------------ styles variés
PALETTES = [(0.10, 0.10, 0.40), (0.55, 0.05, 0.05), (0.00, 0.35, 0.15),
            (0.35, 0.15, 0.45), (0.55, 0.30, 0.00), (0.00, 0.30, 0.45),
            (0.45, 0.05, 0.25), (0.10, 0.10, 0.10)]


def style_for(key):
    rng = random.Random(int(hashlib.md5(key.encode()).hexdigest(), 16))
    body = rng.choice(["F1", "F3", "F5"])
    return {"body": body, "bold": BOLD_OF[body], "size": rng.choice([8, 9, 10, 11]),
            "color": rng.choice(PALETTES), "layout": rng.randint(0, 3),
            "money": rng.randint(0, 2), "datefmt": rng.randint(0, 2),
            "watermark": rng.random() < 0.35, "logo": rng.random() < 0.45,
            "caps": rng.random() < 0.25}


def fmt_money(x, st):
    if st["money"] == 0:
        return f"{x:,.2f}".replace(",", " ").replace(".", ",") + " €"
    if st["money"] == 1:
        return f"{x:.2f} EUR"
    return f"{x:,.2f} €"


def fmt_date(iso, st):
    y, m, d = iso.split("-")
    if st["datefmt"] == 0:
        return f"{d}/{m}/{y}"
    if st["datefmt"] == 1:
        return iso
    return f"{int(d)} {MONTHS_FR[int(m)-1]} {y}"


def maybe_caps(s, st):
    return s.upper() if st["caps"] else s


def header_block(doc, st, x, y, lines, title=None):
    for i, ln in enumerate(lines):
        doc.text(x, y - i * (st["size"] + 3), maybe_caps(ln, st),
                 font=st["bold"] if i == 0 else st["body"], size=st["size"], color=st["color"])
    if title:
        doc.text(x, y + st["size"] + 6, maybe_caps(title, st), font=st["bold"],
                 size=st["size"] + 5, color=st["color"])


def watermark(doc, st, text="SUPERCOMPANY"):
    if st["watermark"]:
        doc.text(120, 430, text, font=st["bold"], size=44, color=(0.88, 0.88, 0.88), angle=-28)


def logo_box(doc, st, x, y):
    if st["logo"]:
        doc.rect(x, y - 26, 92, 30, stroke=st["color"], fill=(0.94, 0.94, 0.96))
        doc.text(x + 12, y - 16, "LOGO", font=st["bold"], size=st["size"], color=st["color"])


def totals_block(doc, st, x, y, ht, tva, ttc, taux):
    doc.text(x, y, f"Total HT : {fmt_money(ht, st)}", font=st["body"], size=st["size"])
    doc.text(x, y - st["size"] - 3, f"TVA {taux:.0f} % : {fmt_money(tva, st)}", font=st["body"], size=st["size"])
    doc.rect(x - 6, y - 2 * (st["size"] + 3) - 4, 170, 2, stroke=st["color"])
    doc.text(x, y - 2 * (st["size"] + 3) - 2, f"Total TTC : {fmt_money(ttc, st)}",
             font=st["bold"], size=st["size"] + 1, color=st["color"])


# ------------------------------------------------------------------ données
company = jload(os.path.join(DATA, "company.json"))
clients = {c["id"]: c for c in jload(os.path.join(DATA, "clients.json"))}
suppliers = {s["id"]: s for s in jload(os.path.join(DATA, "suppliers.json"))}
employees = jload(os.path.join(DATA, "employees.json"))
sales = jload(os.path.join(DATA, "sales_invoices.json"))
purchases = jload(os.path.join(DATA, "purchase_invoices.json"))
payroll = jload(os.path.join(DATA, "payroll.json"))
assets = jload(os.path.join(DATA, "fixed_assets.json"))
loan = jload(os.path.join(DATA, "loan.json"))
taxes = jload(os.path.join(DATA, "taxes.json"))
other = jload(os.path.join(DATA, "other_expenses.json"))
analytical = jload(os.path.join(DATA, "analytical.json"))
bank_ops = jload(os.path.join(DATA, "bank_operations.json"))["operations"]
expected = jload(os.path.join(VERIF, "expected_results.json"))

PIECES = []


def record(piece, typ, date_iso, pdf_rel, partenaire, compte, ht, tva, ttc, journal):
    PIECES.append({"piece": piece, "type": typ, "date": date_iso, "pdf": pdf_rel,
                   "partenaire": partenaire, "compte": compte,
                   "ht": ht, "tva": tva, "ttc": ttc, "journal": journal})


def company_lines():
    return [company["nom"], f"{company['adresse']}, {company['cp']} {company['ville']}",
            f"SIREN {company['siren']} — RCS {company['rcs']}", f"APE {company['code_ape']} — {company['activite']}"]


# ------------------------------------------------------------------ factures clients
def render_facture_client(s):
    c = clients[s["client_id"]]
    st = style_for(c["id"])
    doc = Doc()
    watermark(doc, st)
    x0 = 50 + (st["layout"] % 2) * 40
    logo_box(doc, st, 480, 800)
    if st["layout"] == 3:
        doc.rect(0, 780, 595, 62, fill=st["color"])
        doc.text(x0, 806, maybe_caps(f"FACTURE {s['numero']}", st), font=st["bold"], size=st["size"] + 7, color=(1, 1, 1))
        doc.text(x0, 788, maybe_caps(company["nom"], st), font=st["body"], size=st["size"], color=(1, 1, 1))
        y = 750
    else:
        header_block(doc, st, x0, 800, company_lines(), title=f"FACTURE {s['numero']}")
        y = 730
    doc.text(x0, y, f"Date : {fmt_date(s['date'], st)}    Échéance : {fmt_date(s['date_encaissement'], st)} ({s['delai_paiement_jours']} jours)",
             font=st["body"], size=st["size"])
    doc.text(x0, y - st["size"] - 4, f"Client : {maybe_caps(c['nom'], st)} — SIREN {c['siren']}", font=st["bold"], size=st["size"], color=st["color"])
    doc.text(x0, y - 2 * (st["size"] + 4), maybe_caps(s["client_adresse"], st), font=st["body"], size=st["size"])
    y -= 4 * (st["size"] + 6)
    doc.hline(x0, y, 545, color=st["color"], lw=1)
    y -= st["size"] + 8
    if st["layout"] == 1:
        col = [x0, 300, 380, 460, 530]
        doc.rect(x0, y - st["size"] - 4, 495, st["size"] + 8, stroke=st["color"], fill=(0.92, 0.92, 0.95))
        for cx, htxt in zip(col, ["Désignation", "Qté", "PU HT", "Total HT", ""]):
            doc.text(cx + 3, y, htxt, font=st["bold"], size=st["size"], color=st["color"])
        y -= st["size"] + 10
        for lig in s["lignes"]:
            doc.rect(x0, y - st["size"] - 4, 495, st["size"] + 8, stroke=(0.6, 0.6, 0.6))
            doc.text(col[0] + 3, y, maybe_caps(lig["libelle"][:60], st), font=st["body"], size=st["size"])
            doc.text(col[1] + 3, y, str(lig["quantite"]), font=st["body"], size=st["size"])
            doc.text(col[2] + 3, y, fmt_money(lig["pu_ht"], st), font=st["body"], size=st["size"])
            doc.text(col[3] + 3, y, fmt_money(lig["total_ht"], st), font=st["body"], size=st["size"])
            y -= st["size"] + 10
    else:
        for lig in s["lignes"]:
            doc.text(x0, y, maybe_caps(lig["libelle"], st), font=st["body"], size=st["size"])
            y -= st["size"] + 4
            doc.text(x0 + 20, y, f"Qté {lig['quantite']} × {fmt_money(lig['pu_ht'], st)} = {fmt_money(lig['total_ht'], st)}",
                     font=st["body"], size=st["size"] - 1)
            y -= st["size"] + 6
    y -= 10
    totals_block(doc, st, 360, y, s["total_ht"], s["tva"], s["total_ttc"], s["taux_tva"])
    doc.text(x0, 90, maybe_caps(f"Règlement par {s['mode_reglement']} — IBAN {company['banque']['iban']}", st),
             font=st["body"], size=st["size"] - 1)
    doc.text(x0, 78, maybe_caps("Conditions : paiement à 30 jours fin de mois. Pénalités de retard : taux légal majoré.", st),
             font=st["body"], size=st["size"] - 2, color=(0.3, 0.3, 0.3))
    rel = f"02_Clients/{s['numero']}.pdf"
    doc.save(os.path.join(OUT, rel))
    record(s["numero"], "facture_client", s["date"], rel, c["nom"], "411/701/44571", s["total_ht"], s["tva"], s["total_ttc"], "VTE")


# ------------------------------------------------------------------ factures fournisseurs
def render_facture_fournisseur(p):
    f = suppliers[p["fournisseur_id"]]
    st = style_for(f["id"])
    doc = Doc()
    watermark(doc, st)
    x0 = 50 + (st["layout"] % 3) * 30
    logo_box(doc, st, 470, 805)
    if st["layout"] == 3:
        doc.rect(0, 775, 595, 67, fill=st["color"])
        doc.text(x0, 812, maybe_caps(f["nom"], st), font=st["bold"], size=st["size"] + 6, color=(1, 1, 1))
        doc.text(430, 812, maybe_caps(f"FACTURE {p['numero']}", st), font=st["bold"], size=st["size"] + 3, color=(1, 1, 1))
        y = 745
    else:
        adr = f"{f['adresse']}, {f['cp']} {f['ville']}"
        header_block(doc, st, x0, 805, [f["nom"], adr, f"SIREN {f['siren']}"], title=f"FACTURE {p['numero']}")
        y = 735
    doc.text(x0, y, f"Date : {fmt_date(p['date'], st)}    Réf. : {p['mois']}    Paiement prévu : {fmt_date(p['date_paiement'], st)}",
             font=st["body"], size=st["size"])
    doc.text(x0, y - st["size"] - 4, f"Destinataire : {company['nom']} — SIREN {company['siren']} — {company['adresse']}, {company['cp']} {company['ville']}",
             font=st["body"], size=st["size"])
    y -= 3 * (st["size"] + 6)
    doc.hline(x0, y, 545, color=st["color"], lw=1)
    y -= st["size"] + 8
    doc.text(x0, y, maybe_caps(f"Objet : {p['libelle']}", st), font=st["bold"], size=st["size"], color=st["color"])
    y -= 2 * (st["size"] + 4)
    if st["layout"] == 1:
        doc.rect(x0, y - st["size"] - 4, 400, st["size"] + 8, stroke=st["color"])
        doc.text(x0 + 3, y, f"Prestation {p['mois']}", font=st["body"], size=st["size"])
        doc.text(360, y, fmt_money(p["total_ht"], st), font=st["bold"], size=st["size"])
        y -= st["size"] + 12
    else:
        doc.text(x0, y, f"Montant HT : {fmt_money(p['total_ht'], st)}", font=st["body"], size=st["size"])
        y -= st["size"] + 6
    totals_block(doc, st, 350, y, p["total_ht"], p["tva"], p["total_ttc"], p["taux_tva"])
    doc.text(x0, 90, maybe_caps(f"Compte à imputer : {p['compte_charge']} — règlement à {p['delai_paiement_jours']} jours.", st),
             font=st["body"], size=st["size"] - 1)
    rel = f"01_Fournisseurs/{p['numero']}.pdf"
    doc.save(os.path.join(OUT, rel))
    record(p["numero"], "facture_fournisseur", p["date"], rel, f["nom"], p["compte_charge"], p["total_ht"], p["tva"], p["total_ttc"], "ACH")


# ------------------------------------------------------------------ paie
def render_bulletin(p, e):
    st = style_for(e["id"] + p["mois"])
    doc = Doc()
    watermark(doc, st)
    x0 = 50 + (st["layout"] % 2) * 50
    doc.text(x0, 800, maybe_caps(f"BULLETIN DE PAIE — {p['mois']}", st), font=st["bold"], size=st["size"] + 5, color=st["color"])
    doc.hline(x0, 788, 545, color=st["color"], lw=1.2)
    y = 765
    for label, val in [
        ("Salarié", f"{e['prenom']} {e['nom']} ({e['id']})"),
        ("Poste", e["poste"]),
        ("Section analytique", e["section"]),
        ("Employeur", f"{company['nom']} — SIREN {company['siren']}"),
        ("Période", p["mois"]),
        ("Salaire brut mensuel", fmt_money(e["brut_mensuel"], st)),
        ("Cotisations salariales", f"- {fmt_money(eur(e['brut_mensuel'] * e['taux_cotisations_salariales']), st)}"),
        ("Net à payer", fmt_money(eur(e['brut_mensuel'] * (1 - e['taux_cotisations_salariales'])), st)),
        ("Cotisations patronales (info)", fmt_money(eur(e['brut_mensuel'] * e['taux_cotisations_patronales']), st)),
        ("Titres-restaurant (part employeur)", fmt_money(p["titres_restaurant"]["part_employeur"] / len(p["lignes"]), st)),
    ]:
        doc.text(x0, y, maybe_caps(label, st), font=st["body"], size=st["size"])
        doc.text(330, y, maybe_caps(val, st), font=st["bold"] if "Net" in label else st["body"], size=st["size"])
        y -= st["size"] + 5
    doc.text(x0, 80, maybe_caps("Bulletin individuel — à conserver sans limitation de durée.", st), font=st["body"], size=st["size"] - 2, color=(0.35, 0.35, 0.35))
    rel = f"03_Social_Paie/BUL-{p['mois']}-{e['id']}.pdf"
    doc.save(os.path.join(OUT, rel))
    record(f"BUL-{p['mois']}-{e['id']}", "bulletin_paie", p["date_paie"], rel, f"{e['prenom']} {e['nom']}", "641/645/421", e["brut_mensuel"], 0.0, eur(e["brut_mensuel"] * (1 - e["taux_cotisations_salariales"])), "PAY")


def render_recap_paie(p):
    st = style_for("PAY-RECAP" + p["mois"])
    doc = Doc()
    x0 = 55
    doc.text(x0, 800, f"RÉCAPITULATIF DE PAIE — {p['mois']}", font=st["bold"], size=st["size"] + 5, color=st["color"])
    doc.text(x0, 784, company["nom"], font=st["body"], size=st["size"])
    y = 750
    doc.hline(x0, y + 8, 545, color=st["color"])
    for lig in p["lignes"]:
        doc.text(x0, y, f"{lig['nom']} — {lig['poste']} [{lig['section']}]", font=st["body"], size=st["size"])
        doc.text(360, y, f"brut {fmt_money(lig['brut'], st)}", font=st["body"], size=st["size"])
        doc.text(470, y, f"net {fmt_money(lig['net'], st)}", font=st["body"], size=st["size"])
        y -= st["size"] + 5
    y -= 6
    doc.hline(x0, y + 6, 545, color=st["color"])
    for label, val in [("Total brut (641)", p["brut_total"]), ("Cotisations salariales (431)", p["cotisations_salariales_total"]),
                       ("Net à payer (421)", p["net_total"]), ("Cotisations patronales (645)", p["cotisations_patronales_total"]),
                       ("Titres-restaurant part employeur (6478)", p["titres_restaurant"]["part_employeur"])]:
        doc.text(x0, y, label, font=st["bold"], size=st["size"])
        doc.text(420, y, fmt_money(val, st), font=st["body"], size=st["size"])
        y -= st["size"] + 5
    rel = f"03_Social_Paie/RECAP-Paie-{p['mois']}.pdf"
    doc.save(os.path.join(OUT, rel))
    record(f"PAY-{p['mois']}", "recap_paie", p["date_paie"], rel, company["nom"], "641/645/421/431/6478", p["brut_total"], 0.0, p["net_total"], "PAY")


def render_tr(p):
    st = style_for("TR" + p["mois"])
    tr = p["titres_restaurant"]
    doc = Doc()
    watermark(doc, st)
    doc.text(60, 800, maybe_caps(f"AVIS TITRES-RESTAURANT — {p['mois']}", st), font=st["bold"], size=st["size"] + 4, color=st["color"])
    doc.text(60, 780, f"{company['nom']} — fournisseur de titres : Edenred France", font=st["body"], size=st["size"])
    y = 745
    for label, val in [("Nombre de titres", str(tr["nb_titres"])), ("Valeur unitaire", fmt_money(tr["valeur_unitaire"], st)),
                       ("Valeur totale", fmt_money(tr["valeur_totale"], st)),
                       ("Part employeur (6478, 50 %)", fmt_money(tr["part_employeur"], st)),
                       ("Part salariale (retenue sur salaire)", fmt_money(tr["part_salariale"], st))]:
        doc.text(60, y, maybe_caps(label, st), font=st["body"], size=st["size"])
        doc.text(380, y, maybe_caps(val, st), font=st["bold"], size=st["size"])
        y -= st["size"] + 6
    rel = f"03_Social_Paie/TR-{p['mois']}.pdf"
    doc.save(os.path.join(OUT, rel))
    record(f"TR-{p['mois']}", "titres_restaurant", f"{p['mois']}-28", rel, "Edenred France", "6478", tr["part_employeur"], 0.0, tr["part_employeur"], "ACH")


# ------------------------------------------------------------------ fiscal
def render_ca3(t):
    st = style_for("CA3" + t["mois"])
    doc = Doc()
    x0 = 60
    doc.text(x0, 800, f"DÉCLARATION CA3 — TVA — {t['mois']}", font=st["bold"], size=st["size"] + 5, color=st["color"])
    doc.text(x0, 782, f"{company['nom']} — SIREN {company['siren']} — régime réel mensuel", font=st["body"], size=st["size"])
    y = 745
    rows = [("TVA collectée (44571)", t["collectee"]), ("TVA déductible sur ABS (44566)", -t["deductible"]),
            ("TVA due (44551)", t["due"]), ("Crédit de TVA reporté (44567)", -t["credit"])]
    for label, val in rows:
        doc.text(x0, y, label, font=st["body"], size=st["size"])
        doc.text(400, y, fmt_money(abs(val), st) + ("" if val >= 0 else " (crédit)"), font=st["bold"], size=st["size"])
        y -= st["size"] + 6
    doc.hline(x0, y + 6, 545, color=st["color"])
    doc.text(x0, y - 6, f"TVA nette du mois : {fmt_money(t['due'] - t['credit'], st)}", font=st["bold"], size=st["size"] + 1, color=st["color"])
    rel = f"04_Fiscal_Impots/CA3-{t['mois']}.pdf"
    doc.save(os.path.join(OUT, rel))
    record(f"CA3-{t['mois']}", "declaration_tva", f"{t['mois']}-20", rel, "DGFiP", "44571/44566/44551", 0.0, t["due"] + t["credit"], 0.0, "TVA")


def render_avis_impot(numero, titre, montant, compte, date_iso, annee):
    st = style_for(numero)
    doc = Doc()
    watermark(doc, st)
    doc.text(60, 800, maybe_caps(titre, st), font=st["bold"], size=st["size"] + 5, color=st["color"])
    doc.text(60, 778, f"{company['nom']} — SIREN {company['siren']} — exercice {annee}", font=st["body"], size=st["size"])
    doc.text(60, 740, f"Numéro d'avis : {numero}", font=st["body"], size=st["size"])
    doc.text(60, 740 - st["size"] - 6, f"Montant à payer : {fmt_money(montant, st)}", font=st["bold"], size=st["size"] + 2, color=st["color"])
    doc.text(60, 740 - 2 * (st["size"] + 6), f"Compte comptable : {compte}", font=st["body"], size=st["size"])
    doc.text(60, 740 - 3 * (st["size"] + 6), f"Date de paiement : {fmt_date(date_iso, st)}", font=st["body"], size=st["size"])
    rel = f"04_Fiscal_Impots/{numero}.pdf"
    doc.save(os.path.join(OUT, rel))
    record(numero, "avis_imposition", date_iso, rel, "DGFiP", compte, montant, 0.0, montant, "BQ")


def render_cvae():
    st = style_for("CVAE2026")
    doc = Doc()
    doc.text(60, 800, "DÉCLARATION 1330-CVAE — EXERCICE 2026", font=st["bold"], size=st["size"] + 5, color=st["color"])
    doc.text(60, 778, f"{company['nom']} — SIREN {company['siren']}", font=st["body"], size=st["size"])
    doc.text(60, 745, f"Chiffre d'affaires HT 2026 : {fmt_money(500000.0, st)}", font=st["body"], size=st["size"])
    doc.text(60, 745 - st["size"] - 6, "CVAE due : 0,00 EUR (CA HT inférieur ou égal au seuil de 500 000 EUR — exonération)", font=st["bold"], size=st["size"], color=st["color"])
    doc.text(60, 745 - 2 * (st["size"] + 6), "Compte 6355 — aucun paiement. Déclaration à joindre à la liasse fiscale 2027.", font=st["body"], size=st["size"])
    rel = "04_Fiscal_Impots/CVAE-1330-2026.pdf"
    doc.save(os.path.join(OUT, rel))
    record("CVAE-1330-2026", "declaration_cvae", "2026-12-31", rel, "DGFiP", "6355", 0.0, 0.0, 0.0, "OD")


def render_is():
    cr = expected["compte_de_resultat"]
    st = style_for("IS2026")
    doc = Doc()
    watermark(doc, st)
    doc.text(60, 800, "LIASSE FISCALE 2052 — IMPÔT SUR LES BÉNÉFICES — EXERCICE 2026", font=st["bold"], size=st["size"] + 4, color=st["color"])
    y = 760
    for label, val in [("Résultat avant IS", cr["resultat_avant_is"]), ("IS au taux de 25 % (compte 695)", cr["is_695"]),
                       ("Résultat net comptable", cr["resultat_net"])]:
        doc.text(60, y, label, font=st["body"], size=st["size"])
        doc.text(420, y, fmt_money(val, st), font=st["bold"], size=st["size"])
        y -= st["size"] + 7
    doc.text(60, y - 10, f"Solde IS payable le {taxes['is']['date_paiement_solde']} (compte 444) — aucun acompte versé en 2026.", font=st["body"], size=st["size"])
    rel = "04_Fiscal_Impots/IS-2052-2026.pdf"
    doc.save(os.path.join(OUT, rel))
    record("IS-2026", "liasse_is", "2026-12-31", rel, "DGFiP", "695/444", cr["is_695"], 0.0, cr["is_695"], "OD")


# ------------------------------------------------------------------ immobilisations
def render_facture_immo(a):
    st = style_for(a["id"])
    doc = Doc()
    watermark(doc, st)
    doc.text(60, 800, maybe_caps(f"FACTURE D'IMMOBILISATION {a['facture']}", st), font=st["bold"], size=st["size"] + 5, color=st["color"])
    doc.text(60, 780, f"Vendeur : {a['fournisseur']}    Acheteur : {company['nom']} (SIREN {company['siren']})", font=st["body"], size=st["size"])
    y = 740
    doc.text(60, y, f"Désignation : {a['designation']}", font=st["bold"], size=st["size"], color=st["color"])
    y -= st["size"] + 6
    for label, val in [("Valeur HT (compte " + a["compte_immo"] + ")", a["valeur_ht"]), ("TVA 20 % (44566)", a["tva"]),
                       ("Total TTC (404)", a["ttc"]), ("Mise en service", fmt_date(a["date_mise_en_service"], st)),
                       (f"Amortissement linéaire {a['duree_ans']} ans — dotation annuelle (6811)", a["dotation_annuelle"])]:
        doc.text(60, y, label, font=st["body"], size=st["size"])
        doc.text(400, y, fmt_money(val, st) if isinstance(val, float) else val, font=st["body"], size=st["size"])
        y -= st["size"] + 6
    rel = f"05_Immobilisations/{a['facture']}.pdf"
    doc.save(os.path.join(OUT, rel))
    record(a["facture"], "facture_immobilisation", "2026-01-10", rel, a["fournisseur"], a["compte_immo"] + "/44566/404", a["valeur_ht"], a["tva"], a["ttc"], "ACH")


def render_amort_table():
    st = style_for("AMORT2026")
    doc = Doc()
    doc.text(55, 800, "TABLEAU DES AMORTISSEMENTS — EXERCICE 2026", font=st["bold"], size=st["size"] + 5, color=st["color"])
    doc.text(55, 782, f"{company['nom']} — dotations mensuelles (6811) soldées en {len(assets)} lignes", font=st["body"], size=st["size"])
    y = 750
    doc.hline(55, y + 8, 545, color=st["color"])
    for a in assets:
        doc.text(55, y, f"{a['id']} — {a['designation'][:52]}", font=st["body"], size=st["size"])
        doc.text(430, y, f"{a['compte_immo']}→{a['compte_amort']}", font=st["body"], size=st["size"] - 1)
        y -= st["size"] + 4
        doc.text(70, y, f"valeur HT {fmt_money(a['valeur_ht'], st)} / {a['duree_ans']} ans = {fmt_money(a['dotation_annuelle'], st)}/an ({fmt_money(a['dotation_mensuelle'], st)}/mois)", font=st["body"], size=st["size"] - 1)
        y -= st["size"] + 6
    doc.hline(55, y + 4, 545, color=st["color"])
    doc.text(55, y - 6, f"Dotation totale 2026 (6811) : {fmt_money(sum(a['dotation_annuelle'] for a in assets), st)}", font=st["bold"], size=st["size"] + 1, color=st["color"])
    rel = "05_Immobilisations/TABLEAU-AMORT-2026.pdf"
    doc.save(os.path.join(OUT, rel))
    record("TABLEAU-AMORT-2026", "tableau_amortissements", "2026-12-31", rel, company["nom"], "6811/2815x/2818x", sum(a["dotation_annuelle"] for a in assets), 0.0, 0.0, "OD")


# ------------------------------------------------------------------ charges diverses
def render_cadeaux():
    cad = other["cadeaux_chocolat"]
    st = style_for(cad["facture"])
    tva = eur(cad["total_ht"] * cad["taux_tva"] / 100)
    doc = Doc()
    watermark(doc, st)
    doc.text(60, 800, maybe_caps(f"FACTURE {cad['facture']} — CADEAUX DE FIN D'ANNÉE", st), font=st["bold"], size=st["size"] + 4, color=st["color"])
    doc.text(60, 780, f"Vendeur : {cad['fournisseur']}    Acheteur : {company['nom']}", font=st["body"], size=st["size"])
    doc.text(60, 762, f"Date : {fmt_date(cad['date'], st)}", font=st["body"], size=st["size"])
    y = 725
    for lig in cad["lignes"]:
        doc.text(60, y, maybe_caps(lig["libelle"], st), font=st["body"], size=st["size"])
        doc.text(480, y, fmt_money(lig["total_ht"], st), font=st["body"], size=st["size"])
        y -= st["size"] + 5
    y -= 4
    totals_block(doc, st, 350, y, cad["total_ht"], tva, eur(cad["total_ht"] + tva), cad["taux_tva"])
    doc.text(60, 90, maybe_caps(f"Imputation : compte {cad['compte']} — {cad['note_plafond']}", st), font=st["body"], size=st["size"] - 2, color=(0.3, 0.3, 0.3))
    rel = f"06_Charges_diverses/{cad['facture']}.pdf"
    doc.save(os.path.join(OUT, rel))
    record(cad["facture"], "facture_cadeaux", cad["date"], rel, cad["fournisseur"], cad["compte"], cad["total_ht"], tva, eur(cad["total_ht"] + tva), "ACH")


def render_sortie():
    sor = other["sortie_annuelle"]
    st = style_for(sor["facture"])
    tva = eur(sor["total_ht"] * sor["taux_tva"] / 100)
    doc = Doc()
    watermark(doc, st)
    doc.text(60, 800, maybe_caps(f"FACTURE {sor['facture']} — SORTIE ANNUELLE DU PERSONNEL", st), font=st["bold"], size=st["size"] + 4, color=st["color"])
    doc.text(60, 780, f"Prestataire : {sor['prestataire']}    Bénéficiaire : {company['nom']} ({sor['participants']} participants)", font=st["body"], size=st["size"])
    doc.text(60, 762, f"Date : {fmt_date(sor['date'], st)} — {sor['libelle']}", font=st["body"], size=st["size"])
    totals_block(doc, st, 350, 710, sor["total_ht"], tva, eur(sor["total_ht"] + tva), sor["taux_tva"])
    doc.text(60, 90, maybe_caps(f"Imputation : compte {sor['compte']} — {sor['note']}", st), font=st["body"], size=st["size"] - 2, color=(0.3, 0.3, 0.3))
    rel = f"06_Charges_diverses/{sor['facture']}.pdf"
    doc.save(os.path.join(OUT, rel))
    record(sor["facture"], "facture_sortie_annuelle", sor["date"], rel, sor["prestataire"], sor["compte"], sor["total_ht"], tva, eur(sor["total_ht"] + tva), "ACH")


# ------------------------------------------------------------------ banque
def render_contrat_emprunt():
    st = style_for(loan["numero"])
    doc = Doc()
    watermark(doc, st)
    doc.text(60, 800, f"CONTRAT D'EMPRUNT {loan['numero']}", font=st["bold"], size=st["size"] + 5, color=st["color"])
    y = 755
    for label, val in [("Prêteur", loan["banque"]), ("Emprunteur", f"{company['nom']} — SIREN {company['siren']}"),
                       ("Montant", fmt_money(loan["montant"], st)), ("Date", fmt_date(loan["date"], st)),
                       ("Taux annuel", f"{loan['taux_annuel']} %"), (f"Durée", f"{loan['duree_ans']} ans — remboursement in fine"),
                       ("Intérêts annuels (6611)", fmt_money(loan["interets_annuels"], st)),
                       ("Compte emprunt (164)", "164")]:
        doc.text(60, y, label, font=st["body"], size=st["size"])
        doc.text(320, y, str(val), font=st["bold"], size=st["size"])
        y -= st["size"] + 6
    rel = f"07_Banque/{loan['numero']}.pdf"
    doc.save(os.path.join(OUT, rel))
    record(loan["numero"], "contrat_emprunt", loan["date"], rel, loan["banque"], "164/512", loan["montant"], 0.0, loan["montant"], "BQ")


def render_releve(mois):
    st = style_for("RELEVE" + mois)
    ops = [o for o in bank_ops if o["date"].startswith(mois)]
    doc = Doc()
    watermark(doc, st, text=company["banque"]["nom"].upper()[:18])
    doc.text(50, 810, f"RELEVÉ BANCAIRE — {mois}", font=st["bold"], size=st["size"] + 6, color=st["color"])
    doc.text(50, 792, f"{company['banque']['nom']} — IBAN {company['banque']['iban']} — compte {company['banque']['compte_comptable']}", font=st["body"], size=st["size"])
    doc.text(50, 792 - st["size"] - 4, f"Titulaire : {company['nom']} — SIREN {company['siren']}", font=st["body"], size=st["size"])
    y = 745
    cols = [50, 105, 165, 420, 480, 530]
    if st["layout"] == 1:
        doc.rect(50, y - st["size"] - 3, 495, st["size"] + 7, stroke=st["color"], fill=(0.9, 0.9, 0.94))
    for cx, htxt in zip(cols, ["Date", "Pièce", "Libellé", "Débit", "Crédit", "Solde"]):
        doc.text(cx, y, htxt, font=st["bold"], size=st["size"], color=st["color"])
    y -= st["size"] + 5
    doc.hline(50, y + 3, 545, color=st["color"])
    solde_debut = ops[0]["solde"] - ops[0]["debit"] + ops[0]["credit"] if ops else 0.0
    for o in ops:
        if y < 60:
            doc.newpage(); y = 800
        doc.text(cols[0], y, fmt_date(o["date"], st), font=st["body"], size=st["size"] - 1)
        doc.text(cols[1], y, o["piece"], font=st["body"], size=st["size"] - 1)
        doc.text(cols[2], y, maybe_caps(o["libelle"][:48], st), font=st["body"], size=st["size"] - 1)
        doc.text(cols[3], y, fmt_money(o["debit"], st) if o["debit"] else "", font=st["body"], size=st["size"] - 1)
        doc.text(cols[4], y, fmt_money(o["credit"], st) if o["credit"] else "", font=st["body"], size=st["size"] - 1)
        doc.text(cols[5], y, fmt_money(o["solde"], st), font=st["bold"], size=st["size"] - 1)
        y -= st["size"] + 3
    doc.hline(50, y + 4, 545, color=st["color"])
    doc.text(50, y - 8, f"Solde début de mois : {fmt_money(eur(solde_debut), st)}    Solde fin de mois : {fmt_money(ops[-1]['solde'], st) if ops else fmt_money(0, st)}",
             font=st["bold"], size=st["size"], color=st["color"])
    rel = f"07_Banque/RELEVE-{mois}.pdf"
    doc.save(os.path.join(OUT, rel))
    record(f"RELEVE-{mois}", "releve_bancaire", f"{mois}-28", rel, company["banque"]["nom"], "512", 0.0, 0.0, ops[-1]["solde"] if ops else 0.0, "BQ")


# ------------------------------------------------------------------ liasse
def render_liasse():
    for nom, titre, data in [
        ("LIASSE-BILAN-2026", "BILAN — EXERCICE 2026 (forme simplifiée)", expected["bilan"]),
        ("LIASSE-CR-2026", "COMPTE DE RÉSULTAT — EXERCICE 2026 (forme simplifiée)", expected["compte_de_resultat"]),
    ]:
        st = style_for(nom)
        doc = Doc()
        doc.text(55, 810, f"{titre}", font=st["bold"], size=st["size"] + 5, color=st["color"])
        doc.text(55, 792, f"{company['nom']} — SIREN {company['siren']} — exercice clos le {company['exercice']['fin']}", font=st["body"], size=st["size"])
        y = 758
        doc.hline(55, y + 6, 545, color=st["color"], lw=1.2)

        def emit(d, indent=0):
            nonlocal y
            for k, v in d.items():
                if isinstance(v, dict):
                    doc.text(55 + indent, y, k.upper() if st["caps"] else k, font=st["bold"], size=st["size"], color=st["color"])
                    y -= st["size"] + 4
                    emit(v, indent + 18)
                else:
                    if y < 50:
                        doc.newpage(); y = 800
                    doc.text(55 + indent, y, str(k), font=st["body"], size=st["size"])
                    doc.text(460, y, fmt_money(v, st), font=st["bold"] if str(k).startswith("total") or "resultat" in str(k) else st["body"], size=st["size"])
                    y -= st["size"] + 3
        emit(data)
        rel = f"04_Fiscal_Impots/{nom}.pdf"
        doc.save(os.path.join(OUT, rel))
        record(nom, "liasse_fiscale", company["exercice"]["fin"], rel, company["nom"], "", 0.0, 0.0, 0.0, "OD")


# ------------------------------------------------------------------ analytique
def render_analytique():
    st = style_for("ANAL2026")
    doc = Doc()
    doc.text(55, 810, "COMPTABILITÉ ANALYTIQUE — EXERCICE 2026", font=st["bold"], size=st["size"] + 5, color=st["color"])
    doc.text(55, 792, f"{company['nom']} — axe unique : section analytique", font=st["body"], size=st["size"])
    y = 760
    doc.text(55, y, "Sections :", font=st["bold"], size=st["size"], color=st["color"])
    y -= st["size"] + 4
    for s in analytical["sections"]:
        doc.text(70, y, f"{s['code']} — {s['libelle']}", font=st["body"], size=st["size"])
        y -= st["size"] + 3
    y -= 8
    doc.hline(55, y + 4, 545, color=st["color"])
    doc.text(55, y - 4, "Résultat analytique par section (attendu) :", font=st["bold"], size=st["size"], color=st["color"])
    y -= 2 * (st["size"] + 4)
    recap = expected["analytique"]
    for code, vals in recap.items():
        doc.text(70, y, code, font=st["body"], size=st["size"])
        doc.text(200, y, f"produits {fmt_money(vals['produits'], st)}", font=st["body"], size=st["size"])
        doc.text(360, y, f"charges {fmt_money(vals['charges'], st)}", font=st["body"], size=st["size"])
        doc.text(490, y, f"résultat {fmt_money(vals['resultat'], st)}", font=st["bold"], size=st["size"])
        y -= st["size"] + 5
    rel = "08_Analytique/RECAP-ANALYTIQUE-2026.pdf"
    doc.save(os.path.join(OUT, rel))
    record("RECAP-ANALYTIQUE-2026", "recap_analytique", "2026-12-31", rel, company["nom"], "", 0.0, 0.0, 0.0, "OD")


# ------------------------------------------------------------------ CERFA (liasse fiscale)
def fmt2(x):
    return f"{x:,.2f}".replace(",", " ").replace(".", ",")


def render_cerfa_2050():
    a, p = expected["bilan"]["actif"], expected["bilan"]["passif"]
    doc = Doc()
    st = style_for("CERFA2050")
    doc.text(55, 810, "CERFA 2050-SD — BILAN (exercice 2026)", font=st["bold"], size=st["size"] + 5, color=st["color"])
    doc.text(55, 792, f"{company['nom']} — SIREN {company['siren']} — clôture 31/12/2026", font=st["body"], size=st["size"])
    y = 762
    doc.text(55, y, "ACTIF", font=st["bold"], size=st["size"] + 2, color=st["color"]); y -= st["size"] + 6
    for k, v in list(a["immobilisations_nettes"].items()) + list(a["actif_circulant"].items()):
        doc.text(70, y, k, font=st["body"], size=st["size"]); doc.text(460, y, fmt2(v), font=st["body"], size=st["size"]); y -= st["size"] + 3
    doc.text(70, y, "TOTAL ACTIF", font=st["bold"], size=st["size"]); doc.text(460, y, fmt2(a["total_actif"]), font=st["bold"], size=st["size"]); y -= 2 * (st["size"] + 6)
    doc.text(55, y, "PASSIF", font=st["bold"], size=st["size"] + 2, color=st["color"]); y -= st["size"] + 6
    for k, v in list(p["capitaux_propres"].items()) + list(p["dettes"].items()):
        doc.text(70, y, k, font=st["body"], size=st["size"]); doc.text(460, y, fmt2(v), font=st["body"], size=st["size"]); y -= st["size"] + 3
    doc.text(70, y, "TOTAL PASSIF", font=st["bold"], size=st["size"]); doc.text(460, y, fmt2(p["total_passif"]), font=st["bold"], size=st["size"])
    rel = "04_Fiscal_Impots/CERFA-2050-SD-2026.pdf"
    doc.save(os.path.join(OUT, rel))
    record("CERFA-2050-SD-2026", "cerfa_bilan", "2026-12-31", rel, "DGFiP", "", 0.0, 0.0, a["total_actif"], "OD")


def render_cerfa_2052():
    cr = expected["compte_de_resultat"]
    doc = Doc()
    st = style_for("CERFA2052")
    doc.text(55, 810, "CERFA 2052-SD — COMPTE DE RÉSULTAT (exercice 2026)", font=st["bold"], size=st["size"] + 5, color=st["color"])
    doc.text(55, 792, f"{company['nom']} — SIREN {company['siren']}", font=st["body"], size=st["size"])
    y = 762
    for k, v in cr["produits"].items():
        doc.text(70, y, k, font=st["body"], size=st["size"]); doc.text(460, y, fmt2(v), font=st["body"], size=st["size"]); y -= st["size"] + 3
    for k, v in cr["charges"].items():
        doc.text(70, y, k, font=st["body"], size=st["size"]); doc.text(460, y, fmt2(v), font=st["body"], size=st["size"]); y -= st["size"] + 3
    for k in ["total_charges", "resultat_avant_is", "is_695", "resultat_net"]:
        doc.text(70, y, k.upper(), font=st["bold"], size=st["size"]); doc.text(460, y, fmt2(cr[k]), font=st["bold"], size=st["size"]); y -= st["size"] + 4
    rel = "04_Fiscal_Impots/CERFA-2052-SD-2026.pdf"
    doc.save(os.path.join(OUT, rel))
    record("CERFA-2052-SD-2026", "cerfa_cr", "2026-12-31", rel, "DGFiP", "", 0.0, 0.0, cr["resultat_net"], "OD")


def render_cerfa_2051():
    a, p = expected["bilan"]["actif"], expected["bilan"]["passif"]
    doc = Doc()
    st = style_for("CERFA2051")
    doc.text(55, 810, "CERFA 2051-SD — PLAQUETTE (détails de la liasse, exercice 2026)", font=st["bold"], size=st["size"] + 4, color=st["color"])
    y = 768
    rows = [("Actif immobilisé net", a["total_immobilisations_nettes"]), ("Actif circulant", a["total_actif_circulant"]),
            ("Total actif", a["total_actif"]), ("Capitaux propres", p["total_capitaux_propres"]), ("Dettes", p["total_dettes"]),
            ("Total passif", p["total_passif"]), ("TVA collectée", expected["tva"]["collectee"]),
            ("TVA déductible", expected["tva"]["deductible"]), ("Crédit de TVA fin d'année", expected["tva"]["credit_fin_annee"]),
            ("CA HT (701)", expected["checks"]["ca_ht_total"]), ("Résultat net", expected["compte_de_resultat"]["resultat_net"])]
    for k, v in rows:
        doc.text(70, y, k, font=st["body"], size=st["size"]); doc.text(460, y, fmt2(v), font=st["bold"], size=st["size"]); y -= st["size"] + 4
    rel = "04_Fiscal_Impots/CERFA-2051-SD-2026.pdf"
    doc.save(os.path.join(OUT, rel))
    record("CERFA-2051-SD-2026", "cerfa_plaquette", "2026-12-31", rel, "DGFiP", "", 0.0, 0.0, a["total_actif"], "OD")


def render_cerfa_2572():
    cr = expected["compte_de_resultat"]
    doc = Doc()
    st = style_for("CERFA2572")
    doc.text(55, 810, "CERFA 2572-SD — DÉTERMINATION DU RÉSULTAT FISCAL (IS 2026)", font=st["bold"], size=st["size"] + 4, color=st["color"])
    y = 768
    for k, v in [("Résultat comptable avant IS", cr["resultat_avant_is"]), ("IS 25 % (compte 695)", cr["is_695"]),
                 ("Résultat net comptable", cr["resultat_net"])]:
        doc.text(70, y, k, font=st["body"], size=st["size"]); doc.text(460, y, fmt2(v), font=st["bold"], size=st["size"]); y -= st["size"] + 5
    doc.text(70, y, "Solde IS payable 15/05/2027 (compte 444)", font=st["body"], size=st["size"]); doc.text(460, y, fmt2(cr["is_695"]), font=st["body"], size=st["size"])
    rel = "04_Fiscal_Impots/CERFA-2572-SD-2026.pdf"
    doc.save(os.path.join(OUT, rel))
    record("CERFA-2572-SD-2026", "cerfa_is", "2026-12-31", rel, "DGFiP", "", 0.0, 0.0, cr["is_695"], "OD")


def render_cerfa_3855():
    import json as _json
    misc = _json.load(open(os.path.join(DATA, "misc_operations.json"), encoding="utf-8"))
    tvs = misc["tvs"]
    doc = Doc()
    st = style_for("CERFA3855")
    doc.text(55, 810, "CERFA 3855-SD — TAXE SUR LES VÉHICULES DE SOCIÉTÉ (2026)", font=st["bold"], size=st["size"] + 4, color=st["color"])
    doc.text(55, 792, f"{company['nom']} — SIREN {company['siren']}", font=st["body"], size=st["size"])
    y = 762
    for v in tvs["vehicules"]:
        doc.text(70, y, f"{v['immatriculation']} — {v['designation']} — {v['cv']} CV — {v['co2']} g CO2/km", font=st["body"], size=st["size"])
        y -= st["size"] + 4
    doc.text(70, y, "TOTAL TVS 2026 (compte 6358)", font=st["bold"], size=st["size"]); doc.text(460, y, fmt2(tvs["montant"]), font=st["bold"], size=st["size"])
    rel = "04_Fiscal_Impots/CERFA-3855-SD-2026.pdf"
    doc.save(os.path.join(OUT, rel))
    record("CERFA-3855-SD-2026", "cerfa_tvs", tvs["date_paiement"], rel, "DGFiP", "6358", tvs["montant"], 0.0, tvs["montant"], "BQ")


def check_cerfa_content():
    """Auto-contrôle : réextrait le texte des CERFA générés et vérifie les chiffres clés."""
    import re as _re
    def texte_pdf(path):
        b = open(path, "rb").read().decode("latin1")
        out = []
        for m in _re.finditer(r"stream\n([\s\S]*?)\nendstream", b):
            for t in _re.finditer(r"\(((?:\\.|[^\\)])*)\)\s*Tj", m.group(1)):
                out.append(t.group(1).replace("\\(", "(").replace("\\)", ")").replace("\\\\", "\\"))
        return " ".join(out).replace("\x80", "€")
    cr = expected["compte_de_resultat"]; a = expected["bilan"]["actif"]
    checks = {
        "04_Fiscal_Impots/CERFA-2050-SD-2026.pdf": ["TOTAL ACTIF", fmt2(a["total_actif"]), "TOTAL PASSIF", fmt2(expected["bilan"]["passif"]["total_passif"])],
        "04_Fiscal_Impots/CERFA-2052-SD-2026.pdf": ["RESULTAT_NET", fmt2(cr["resultat_net"]), "IS_695", fmt2(cr["is_695"])],
        "04_Fiscal_Impots/CERFA-2051-SD-2026.pdf": ["Total actif", fmt2(a["total_actif"]), fmt2(cr["resultat_net"])],
        "04_Fiscal_Impots/CERFA-2572-SD-2026.pdf": [fmt2(cr["is_695"]), fmt2(cr["resultat_net"])],
        "04_Fiscal_Impots/CERFA-3855-SD-2026.pdf": ["TOTAL TVS 2026", fmt2(1890.00)],
    }
    for rel, needles in checks.items():
        t = texte_pdf(os.path.join(OUT, rel))
        for n in needles:
            assert n in t, f"CERFA {rel} : chaîne attendue absente: {n!r}"
    return len(checks)


# ------------------------------------------------------------------ exécution
for s in sales:
    render_facture_client(s)
for p in purchases:
    render_facture_fournisseur(p)
for p in payroll:
    render_recap_paie(p)
    render_tr(p)
    for e in employees:
        render_bulletin(p, e)
for t in expected["tva"]["mensuel"]:
    render_ca3(t)
render_avis_impot("AVIS-CFE-2026", "AVIS DE CFE — COTISATION FONCIÈRE DES ENTREPRISES 2026", taxes["cfe"]["montant"], taxes["cfe"]["compte"], taxes["cfe"]["date_paiement"], "2026")
render_avis_impot("AVIS-TF-2026", "AVIS DE TAXE FONCIÈRE 2026", taxes["taxe_fonciere"]["montant"], taxes["taxe_fonciere"]["compte"], taxes["taxe_fonciere"]["date_paiement"], "2026")
render_cvae()
render_is()
for a in assets:
    render_facture_immo(a)
render_amort_table()
render_cadeaux()
render_sortie()
render_contrat_emprunt()
for m in range(1, 13):
    render_releve(f"2026-{m:02d}")
render_liasse()
render_analytique()
render_cerfa_2050()
render_cerfa_2052()
render_cerfa_2051()
render_cerfa_2572()
render_cerfa_3855()
n_cerfa = check_cerfa_content()

jwrite(os.path.join(OUT, "pieces_index.json"), {
    "societe": company["nom"], "exercice": company["exercice"],
    "nb_pieces_pdf": len(PIECES), "pieces": sorted(PIECES, key=lambda x: (x["date"], x["piece"]))})

# INDEX.md
folders = {}
for p in PIECES:
    folders.setdefault(p["pdf"].split("/")[0], []).append(p)
lines = ["# SuperCompany SAS — Index des pièces justificatives (exercice 2026)", "",
         f"{len(PIECES)} pièces PDF, classées par répertoire. Voir `pieces_index.json` pour le détail machine-readable.", ""]
for d in sorted(folders):
    lines.append(f"## {d}/ — {len(folders[d])} pièces")
    counts = {}
    for p in folders[d]:
        counts[p["type"]] = counts.get(p["type"], 0) + 1
    for t, n in sorted(counts.items()):
        lines.append(f"- `{t}` × {n}")
    lines.append("")
with open(os.path.join(OUT, "INDEX.md"), "w", encoding="utf-8") as f:
    f.write("\n".join(lines) + "\n")

print(f"OK — {len(PIECES)} PDF générés dans {OUT} (+ {n_cerfa} CERFA contrôlés en contenu)")
