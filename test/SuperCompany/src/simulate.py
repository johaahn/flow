#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
simulate.py — Construit le grand livre de l'exercice 2026 de SuperCompany SAS
à partir des pièces JSON, puis calcule le bilan et le compte de résultat
attendus (étalon de vérification pour l'agent comptable).

Sorties :
  verification/grand_livre.json / grand_livre.csv   (toutes les écritures)
  verification/expected_results.json                (bilan, résultat, TVA, analytique)
  data/bank_operations.json                         (mouvements 512 -> relevés bancaires)
"""
import csv
import json
import os
from collections import defaultdict

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "data")
VERIF = os.path.join(ROOT, "verification")
os.makedirs(VERIF, exist_ok=True)


def jload(name):
    with open(os.path.join(DATA, name), encoding="utf-8") as f:
        return json.load(f)


def jwrite(path, obj):
    with open(path, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, indent=2)
        f.write("\n")


def eur(x):
    return round(x + 1e-9, 2)


company = jload("company.json")
clients = {c["id"]: c for c in jload("clients.json")}
suppliers = {s["id"]: s for s in jload("suppliers.json")}
employees = jload("employees.json")
sales = jload("sales_invoices.json")
purchases = jload("purchase_invoices.json")
payroll = jload("payroll.json")
assets = jload("fixed_assets.json")
loan = jload("loan.json")
taxes = jload("taxes.json")
other = jload("other_expenses.json")
analytical = jload("analytical.json")
misc = jload("misc_operations.json")

ENTRIES = []


def add(journal, d, piece, libelle, compte, debit=0.0, credit=0.0):
    debit, credit = eur(debit), eur(credit)
    assert not (debit and credit), "une ligne ne peut pas etre debitrice et creditrice"
    ENTRIES.append({"journal": journal, "date": d, "piece": piece, "libelle": libelle,
                    "compte": compte, "debit": debit, "credit": credit})


# --- constitution : capital + emprunt
add("OD", "2026-01-02", "OD-2026-001", "Apport en capital social", "512", debit=company["capital"])
add("OD", "2026-01-02", "OD-2026-001", "Apport en capital social", "101", credit=company["capital"])
add("BQ", loan["date"], loan["numero"], f"Emprunt {loan['banque']} — {loan['montant']:.0f} EUR, {loan['taux_annuel']}% , in fine {loan['duree_ans']} ans", "512", debit=loan["montant"])
add("BQ", loan["date"], loan["numero"], "Emprunt aupres etablissement de credit", "164", credit=loan["montant"])

# --- achats d'immobilisations (factures fournisseurs d'immo, payées le 31/01)
for a in assets:
    add("ACH", "2026-01-10", a["facture"], f"Achat {a['designation']}", a["compte_immo"], debit=a["valeur_comptable"])
    if a["tva"]:
        add("ACH", "2026-01-10", a["facture"], f"TVA deductible — {a['designation']}", "44566", debit=a["tva"])
    add("ACH", "2026-01-10", a["facture"], f"Fournisseur d'immo — {a['fournisseur']}", "404", credit=a["ttc"])
    add("BQ", "2026-01-31", a["facture"], f"Paiement {a['fournisseur']}", "404", debit=a["ttc"])
    add("BQ", "2026-01-31", a["facture"], f"Paiement {a['fournisseur']}", "512", credit=a["ttc"])

# --- dotation 2026 de l'ancienne perceuse (cession en juin) + cession d'immobilisation
ces = misc["cession_immo"]
add("OD", "2026-06-30", "DOT-PERCEUSE-2026", "Dotation amortissement perceuse (6 mois)", "6811", debit=ces["dotation_2026"])
add("OD", "2026-06-30", "DOT-PERCEUSE-2026", "Amortissement perceuse", ces["compte_amort"], credit=ces["dotation_2026"])
vnc = eur(ces["valeur_brute"] - ces["amort_cumule_cession"])
add("OD", ces["date"], ces["id"], f"Sortie VNC — {ces['designation']}", ces["compte_vnc"], debit=vnc)
add("OD", ces["date"], ces["id"], f"Reprise amortissements — {ces['designation']}", ces["compte_amort"], debit=ces["amort_cumule_cession"])
add("OD", ces["date"], ces["id"], f"Sortie valeur brute — {ces['designation']}", ces["compte_immo"], credit=ces["valeur_brute"])
pv = eur(ces["prix_ht"] - vnc)
add("VTE", ces["date"], ces["id"], f"Creance sur cession — {ces['designation']}", "462", debit=eur(ces["prix_ht"] * 1.2))
add("VTE", ces["date"], ces["id"], f"Cession — {ces['designation']} (PV {pv:.2f})", ces["compte_pv"], credit=ces["prix_ht"])
add("VTE", ces["date"], ces["id"], f"TVA collectee — cession {ces['designation']}", "44571", credit=eur(ces["prix_ht"] * ces["taux_tva"] / 100))
add("BQ", ces["date_encaissement"], ces["id"], f"Encaissement cession — {ces['designation']}", "512", debit=eur(ces["prix_ht"] * 1.2))
add("BQ", ces["date_encaissement"], ces["id"], f"Encaissement cession — {ces['designation']}", "462", credit=eur(ces["prix_ht"] * 1.2))

# --- subvention d'investissement (réception + étalement à la clôture)
sub = misc["subvention"]
add("BQ", sub["date"], sub["id"], "Subvention d'investissement reçue", "512", debit=sub["montant"])
add("BQ", sub["date"], sub["id"], "Subvention d'investissement", sub["compte"], credit=sub["montant"])
reprise = eur(sub["montant"] / sub["duree_ans"])
add("OD", "2026-12-31", sub["id"], "Etalement subvention — solde du compte 74", sub["compte"], debit=sub["montant"])
add("OD", "2026-12-31", sub["id"], "Subvention restant à étaler (passif 139)", sub["compte_etalement"], credit=eur(sub["montant"] - reprise))
add("OD", "2026-12-31", sub["id"], "Reprise subvention au résultat (quote-part 2026, 777)", sub["compte_reprise"], credit=reprise)

# --- import hors UE : TVA autoliquidée + perte de change
imp = misc["import_etranger"]
add("ACH", imp["date"], imp["id"], f"Achat acier import — {imp['fournisseur']}", imp["compte_achat"], debit=imp["ht"])
add("ACH", imp["date"], imp["id"], f"Fournisseur étranger — {imp['fournisseur']}", "401", credit=imp["ht"])
add("TVA", imp["date"], imp["id"], "TVA autoliquidee deductible (importation hors UE)", "44566", debit=eur(imp["ht"] * imp["taux_tva"] / 100))
add("TVA", imp["date"], imp["id"], "TVA due autoliquidee (44552)", imp["compte_tva_autoliq"], credit=eur(imp["ht"] * imp["taux_tva"] / 100))
add("BQ", imp["date_paiement"], imp["id"], f"Paiement {imp['fournisseur']} (devise)", "401", debit=eur(imp["ttc"] + imp["ecart_change"]))
add("BQ", imp["date_paiement"], imp["id"], f"Paiement {imp['fournisseur']} (devise)", "512", credit=eur(imp["ttc"] + imp["ecart_change"]))
add("BQ", imp["date_paiement"], imp["id"], "Perte de change sur paiement en devise", "666", debit=imp["ecart_change"])
add("BQ", imp["date_paiement"], imp["id"], "Perte de change sur paiement en devise", "401", credit=imp["ecart_change"])

# --- note de frais (TVA taux réduit 10 %) + pénalités + produits financiers
nf = misc["note_frais"]
add("ACH", nf["date"], nf["id"], f"Note de frais — {nf['libelle']} ({nf['salarie']})", nf["compte"], debit=nf["ht"])
add("ACH", nf["date"], nf["id"], "TVA déductible taux réduit 10 % — note de frais", "44566", debit=eur(nf["ht"] * nf["taux_tva"] / 100))
add("ACH", nf["date"], nf["id"], f"Note de frais à payer — {nf['salarie']}", "401", credit=nf["ttc"])
add("BQ", nf["date_paiement"], nf["id"], "Remboursement note de frais", "401", debit=nf["ttc"])
add("BQ", nf["date_paiement"], nf["id"], "Remboursement note de frais", "512", credit=nf["ttc"])
pen = misc["penalites"]
add("BQ", pen["date"], pen["id"], pen["libelle"], pen["compte"], debit=pen["montant"])
add("BQ", pen["date"], pen["id"], pen["libelle"], "512", credit=pen["montant"])
fin = misc["produits_financiers"]
add("BQ", fin["date"], fin["id"], fin["libelle"], "512", debit=fin["montant"])
add("BQ", fin["date"], fin["id"], fin["libelle"], fin["compte"], credit=fin["montant"])

# --- ventes clients
for s in sales:
    add("VTE", s["date"], s["numero"], f"Vente tubes — {s['client_nom']} ({s['periode']})", "411", debit=s["total_ttc"])
    add("VTE", s["date"], s["numero"], f"Vente produits finis — {s['client_nom']}", "701", credit=s["total_ht"])
    add("VTE", s["date"], s["numero"], f"TVA collectee — {s['numero']}", "44571", credit=s["tva"])
    if s["date_encaissement"] <= "2026-12-31":
        add("BQ", s["date_encaissement"], s["numero"], f"Encaissement {s['client_nom']} — {s['numero']}", "512", debit=s["total_ttc"])
        add("BQ", s["date_encaissement"], s["numero"], f"Encaissement {s['client_nom']} — {s['numero']}", "411", credit=s["total_ttc"])

# --- achats fournisseurs
for p in purchases:
    add("ACH", p["date"], p["numero"], f"{p['libelle']} — {p['fournisseur_nom']} ({p['mois']})", p["compte_charge"], debit=p["total_ht"])
    add("ACH", p["date"], p["numero"], f"TVA deductible — {p['numero']}", "44566", debit=p["tva"])
    add("ACH", p["date"], p["numero"], f"Fournisseur — {p['fournisseur_nom']}", "401", credit=p["total_ttc"])
    if p["date_paiement"] <= "2026-12-31":
        add("BQ", p["date_paiement"], p["numero"], f"Paiement {p['fournisseur_nom']} — {p['numero']}", "401", debit=p["total_ttc"])
        add("BQ", p["date_paiement"], p["numero"], f"Paiement {p['fournisseur_nom']} — {p['numero']}", "512", credit=p["total_ttc"])

# --- charges diverses (cadeaux, sortie annuelle) — factures non reglees a la cloture
cad = other["cadeaux_chocolat"]
add("ACH", cad["date"], cad["facture"], "Cadeaux chocolat Noel clients et salaries", cad["compte"], debit=cad["total_ht"])
add("ACH", cad["date"], cad["facture"], "TVA deductible — cadeaux", "44566", debit=eur(cad["total_ht"] * taxes["tva"]["taux"] / 100))
add("ACH", cad["date"], cad["facture"], f"Fournisseur — {cad['fournisseur']}", "401", credit=eur(cad["total_ht"] * 1.2))
sor = other["sortie_annuelle"]
add("ACH", sor["date"], sor["facture"], sor["libelle"], sor["compte"], debit=sor["total_ht"])
add("ACH", sor["date"], sor["facture"], "TVA deductible — sortie annuelle", "44566", debit=eur(sor["total_ht"] * taxes["tva"]["taux"] / 100))
add("ACH", sor["date"], sor["facture"], f"Prestataire — {sor['prestataire']}", "401", credit=eur(sor["total_ht"] * 1.2))

# --- paie mensuelle + titres-restaurant
for p in payroll:
    m = p["mois"]
    add("PAY", p["date_paie"], f"PAY-{m}", f"Salaires {m}", "641", debit=p["brut_total"])
    add("PAY", p["date_paie"], f"PAY-{m}", f"Cotisations salariales {m}", "431", credit=p["cotisations_salariales_total"])
    add("PAY", p["date_paie"], f"PAY-{m}", f"Net a payer {m}", "421", credit=p["net_total"])
    add("PAY", p["date_paie"], f"PAY-{m}", f"Cotisations patronales {m}", "645", debit=p["cotisations_patronales_total"])
    add("PAY", p["date_paie"], f"PAY-{m}", f"Cotisations patronales {m}", "431", credit=p["cotisations_patronales_total"])
    add("BQ", p["date_paie"], f"PAY-{m}", f"Virement salaires {m}", "421", debit=p["net_total"])
    add("BQ", p["date_paie"], f"PAY-{m}", f"Virement salaires {m}", "512", credit=p["net_total"])
    if p["date_paiement_cotisations"] <= "2026-12-31":
        add("BQ", p["date_paiement_cotisations"], f"PAY-{m}", f"Paiement cotisations sociales {m}", "431", debit=eur(p["cotisations_salariales_total"] + p["cotisations_patronales_total"]))
        add("BQ", p["date_paiement_cotisations"], f"PAY-{m}", f"Paiement cotisations sociales {m}", "512", credit=eur(p["cotisations_salariales_total"] + p["cotisations_patronales_total"]))
    tr = p["titres_restaurant"]["part_employeur"]
    add("ACH", f"{m}-28", f"TR-{m}", f"Titres-restaurant {m} — part employeur ({p['titres_restaurant']['nb_titres']} titres)", "6478", debit=tr)
    add("ACH", f"{m}-28", f"TR-{m}", f"Titres-restaurant {m} — part employeur", "512", credit=tr)

# --- frais bancaires + intérêts d'emprunt mensuels
for m in range(1, 13):
    add("BQ", f"2026-{m:02d}-28", f"BNQ-{m:02d}", "Frais et commissions bancaires", "627", debit=100.00)
    add("BQ", f"2026-{m:02d}-28", f"BNQ-{m:02d}", "Frais et commissions bancaires", "512", credit=100.00)
    add("BQ", f"2026-{m:02d}-28", f"INT-{m:02d}", f"Interets emprunt janvier-decembre {m}/12", "6611", debit=loan["interets_mensuels"])
    add("BQ", f"2026-{m:02d}-28", f"INT-{m:02d}", f"Interets emprunt {m}/12", "512", credit=loan["interets_mensuels"])

# --- dotations aux amortissements (lineaire, prorata mensuel, ajustement en décembre)
for a in assets:
    mensuel = a["dotation_mensuelle"]
    for m in range(1, 13):
        dot = mensuel if m < 12 else eur(a["dotation_annuelle"] - mensuel * 11)
        add("OD", f"2026-{m:02d}-28", f"DOT-{a['id']}-{m:02d}", f"Dotation amortissement {a['designation']}", "6811", debit=dot)
        add("OD", f"2026-{m:02d}-28", f"DOT-{a['id']}-{m:02d}", f"Amortissement {a['designation']}", a["compte_amort"], credit=dot)

# --- impôts payés dans l'année
add("BQ", taxes["cfe"]["date_paiement"], "IMP-CFE-2026", "CFE 2026", taxes["cfe"]["compte"], debit=taxes["cfe"]["montant"])
add("BQ", taxes["cfe"]["date_paiement"], "IMP-CFE-2026", "CFE 2026", "512", credit=taxes["cfe"]["montant"])
add("BQ", taxes["taxe_fonciere"]["date_paiement"], "IMP-TF-2026", "Taxe fonciere 2026", taxes["taxe_fonciere"]["compte"], debit=taxes["taxe_fonciere"]["montant"])
add("BQ", taxes["taxe_fonciere"]["date_paiement"], "IMP-TF-2026", "Taxe fonciere 2026", "512", credit=taxes["taxe_fonciere"]["montant"])

# --- TVS 2026 (CERFA 3855-SD) + achat outil USA en USD + achat taux réduit 5,5 %
tvs = misc["tvs"]
add("BQ", tvs["date_paiement"], tvs["id"], "TVS 2026 (2 vehicules de societe) — CERFA 3855-SD", tvs["compte"], debit=tvs["montant"])
add("BQ", tvs["date_paiement"], tvs["id"], "TVS 2026", "512", credit=tvs["montant"])

usd = misc["achat_usd"]
ht_eur = eur(usd["montant_ht_devise"] / usd["cours_facture"])
tva_eur = eur(ht_eur * usd["taux_tva"] / 100)
ttc_eur = eur(ht_eur + tva_eur)
add("ACH", usd["date"], usd["id"], f"Achat {usd['designation']} — {usd['fournisseur']} ({usd['montant_ht_devise']:.0f} USD @ {usd['cours_facture']})", usd["compte_immo"], debit=ht_eur)
add("ACH", usd["date"], usd["id"], "TVA a l'importation (douane), deductible", "44566", debit=tva_eur)
add("ACH", usd["date"], usd["id"], f"Fournisseur d'immo étranger — {usd['fournisseur']}", "404", credit=ttc_eur)
ttc_pay = eur((ht_eur + tva_eur) * usd["cours_facture"] / usd["cours_paiement"])
ecart = eur(ttc_eur - ttc_pay)
add("BQ", usd["date_paiement"], usd["id"], f"Paiement {usd['fournisseur']} en USD @ {usd['cours_paiement']}", "404", debit=ttc_pay)
add("BQ", usd["date_paiement"], usd["id"], f"Paiement {usd['fournisseur']} en USD", "512", credit=ttc_pay)
add("BQ", usd["date_paiement"], usd["id"], "Perte de change sur reglement en USD", "666", debit=ecart)
add("BQ", usd["date_paiement"], usd["id"], "Perte de change sur reglement en USD", "404", credit=ecart)
# dotation 2026 de l'outil laser (5 ans)
dot_usd = eur(ht_eur / usd["duree_ans"])
for m in range(5, 13):
    d = eur(dot_usd / 12) if m < 12 else eur(dot_usd - eur(dot_usd / 12) * 7)
    add("OD", f"2026-{m:02d}-28", f"DOT-US-{m:02d}", "Dotation amortissement outil laser USD", "6811", debit=d)
    add("OD", f"2026-{m:02d}-28", f"DOT-US-{m:02d}", "Amortissement outil laser USD", "28154", credit=d)

tr = misc["achat_taux_reduit"]
add("ACH", tr["date"], tr["id"], f"{tr['libelle']} — {tr['fournisseur']}", tr["compte"], debit=tr["ht"])
add("ACH", tr["date"], tr["id"], "TVA taux reduit 5,5 %", "44566", debit=eur(tr["ht"] * tr["taux_tva"] / 100))
add("ACH", tr["date"], tr["id"], f"Fournisseur — {tr['fournisseur']}", "401", credit=eur(tr["ht"] * (1 + tr["taux_tva"] / 100)))
add("BQ", tr["date_paiement"], tr["id"], f"Paiement {tr['fournisseur']}", "401", debit=eur(tr["ht"] * 1.055))
add("BQ", tr["date_paiement"], tr["id"], f"Paiement {tr['fournisseur']}", "512", credit=eur(tr["ht"] * 1.055))

# --- TVA mensuelle (CA3) : apurement 44571/44566, solde en 44551 (due) ou 44567 (credit)
tva_mensuelle = []
for m in range(1, 13):
    mois = f"2026-{m:02d}"
    collectee = eur(sum(s["tva"] for s in sales if s["date"].startswith(mois)))
    deductible = eur(sum(p["tva"] for p in purchases if p["date"].startswith(mois))
                     + (sum(a["tva"] for a in assets) if m == 1 else 0)
                     + eur(cad["total_ht"] * 0.2) * (1 if m == 12 else 0)
                     + eur(sor["total_ht"] * 0.2) * (1 if m == 12 else 0)
                     + eur(nf["ht"] * nf["taux_tva"] / 100) * (1 if m == 12 else 0)
                     + (eur(imp["ht"] * imp["taux_tva"] / 100) if m == 9 else 0)
                     + (tva_eur if m == 5 else 0)
                     + (eur(tr["ht"] * tr["taux_tva"] / 100) if m == 11 else 0))
    collectee = eur(collectee + (eur(ces["prix_ht"] * ces["taux_tva"] / 100) if m == 6 else 0))  # TVA de cession (créditée en 44571 par VTE)
    autoliq = eur(imp["ht"] * imp["taux_tva"] / 100) if m == 9 else 0.0
    add("TVA", f"{mois}-20", f"CA3-{mois}", f"TVA collectee {mois}", "44571", debit=collectee)
    if autoliq:
        add("TVA", f"{mois}-20", f"CA3-{mois}", f"TVA autoliquidee {mois} (44552)", "44552", debit=autoliq)
    add("TVA", f"{mois}-20", f"CA3-{mois}", f"TVA deductible {mois}", "44566", credit=deductible)
    solde = eur(collectee + autoliq - deductible)
    if solde >= 0:
        add("TVA", f"{mois}-20", f"CA3-{mois}", f"TVA due {mois}", "44551", credit=solde)
    else:
        add("TVA", f"{mois}-20", f"CA3-{mois}", f"Credit de TVA {mois}", "44567", debit=-solde)
    tva_mensuelle.append({"mois": mois, "collectee": eur(collectee + autoliq), "deductible": deductible, "due": max(solde, 0.0), "credit": max(-solde, 0.0)})
    # paiement de la TVA due le 20 du mois suivant
    if solde > 0:
        d_pay = (f"2026-{m+1:02d}-20" if m < 12 else "2027-01-20")
        if d_pay <= "2026-12-31":
            add("BQ", d_pay, f"CA3-{mois}", f"Paiement TVA due {mois}", "44551", debit=solde)
            add("BQ", d_pay, f"CA3-{mois}", f"Paiement TVA due {mois}", "512", credit=solde)

# --- IS de clôture (payable 15/05/2027 -> dette 444)
soldes = defaultdict(float)
for e in ENTRIES:
    soldes[e["compte"]] += e["debit"] - e["credit"]
charges_avant_is = eur(sum(v for c, v in soldes.items() if c.startswith("6") and c != "695"))
produits = eur(-sum(v for c, v in soldes.items() if c.startswith("7")))
resultat_avant_is = eur(produits - charges_avant_is)
is_montant = eur(resultat_avant_is * taxes["is"]["taux"]) if resultat_avant_is > 0 else 0.0
add("OD", "2026-12-31", "IS-2026", f"Impôt sur les benefices 2026 (25 % de {resultat_avant_is:.2f})", "695", debit=is_montant)
add("OD", "2026-12-31", "IS-2026", "Impôt sur les benefices du", "444", credit=is_montant)

# --- regroupement par compte (solde final)
soldes = defaultdict(float)
for e in ENTRIES:
    soldes[e["compte"]] += e["debit"] - e["credit"]
charges_tot = eur(sum(v for c, v in soldes.items() if c.startswith("6")))
resultat_net = eur(produits - charges_tot)

# --- bilan
actif = {
    "immobilisations_nettes": {
        "2154 Materiel industriel (brut)": eur(soldes.get("2154", 0)),
        "28154 Amortissements materiel industriel": eur(-soldes.get("28154", 0)),
        "2182 Materiel de transport (brut)": eur(soldes.get("2182", 0)),
        "28182 Amortissements materiel de transport": eur(-soldes.get("28182", 0)),
    },
    "actif_circulant": {
        "411 Clients": eur(soldes.get("411", 0)),
        "44552 TVA autoliquidee": eur(soldes.get("44552", 0)),
        "44566 TVA deductible": eur(soldes.get("44566", 0)),
        "44567 Credit de TVA": eur(soldes.get("44567", 0)),
        "512 Banque": eur(soldes.get("512", 0)),
        "486 Charges constatees d'avance": eur(soldes.get("486", 0)),
    },
}
actif["total_immobilisations_nettes"] = eur(soldes.get("2154", 0) + soldes.get("2182", 0) + soldes.get("28154", 0) + soldes.get("28182", 0))
actif["total_actif_circulant"] = eur(sum(actif["actif_circulant"].values()))
actif["total_actif"] = eur(actif["total_immobilisations_nettes"] + actif["total_actif_circulant"])

passif = {
    "capitaux_propres": {
        "101 Capital social": eur(-soldes.get("101", 0)),
        "12 Resultat de l'exercice (benefice)": resultat_net,
        "139 Subventions d'investissement (solde à étaler)": eur(-soldes.get("139", 0)),
    },
    "dettes": {
        "164 Emprunts aupres etablissements de credit": eur(-soldes.get("164", 0)),
        "401 Fournisseurs": eur(-soldes.get("401", 0)),
        "404 Fournisseurs d'immobilisations": eur(-soldes.get("404", 0)),
        "421 Personnel — remunerations dues": eur(-soldes.get("421", 0)),
        "431 Securite sociale et autres organismes sociaux": eur(-soldes.get("431", 0)),
        "44551 TVA due": eur(-soldes.get("44551", 0)),
        "444 Etat — impot sur les benefices": eur(-soldes.get("444", 0)),
    },
}
passif["total_capitaux_propres"] = eur(sum(passif["capitaux_propres"].values()))
passif["total_dettes"] = eur(sum(passif["dettes"].values()))
passif["total_passif"] = eur(passif["total_capitaux_propres"] + passif["total_dettes"])

# --- compte de résultat
compte_resultat = {
    "produits": {"701 Ventes de produits finis": produits, "total_produits": produits},
    "charges": {c: eur(v) for c, v in sorted(soldes.items()) if c.startswith("6")},
    "total_charges": charges_tot,
    "resultat_avant_is": resultat_avant_is,
    "is_695": eur(soldes.get("695", 0)),
    "resultat_net": resultat_net,
}

# --- analytique
recap_analytique = {s["code"]: {"produits": 0.0, "charges": 0.0} for s in analytical["sections"]}
for compte, rep in analytical["repartition"].items():
    solde = soldes.get(compte, 0.0)
    for section, poids in rep.items():
        if compte.startswith("7"):
            recap_analytique[section]["produits"] = eur(recap_analytique[section]["produits"] - solde * poids)
        else:
            recap_analytique[section]["charges"] = eur(recap_analytique[section]["charges"] + solde * poids)
for s in recap_analytique.values():
    s["resultat"] = eur(s["produits"] - s["charges"])

# --- mouvements bancaires (compte 512) pour les relevés
ops = []
solde = 0.0
for e in sorted([x for x in ENTRIES if x["compte"] == "512"], key=lambda x: (x["date"], x["piece"])):
    solde = eur(solde + e["debit"] - e["credit"])
    ops.append({"date": e["date"], "piece": e["piece"], "libelle": e["libelle"],
                "debit": e["debit"], "credit": e["credit"], "solde": solde})
jwrite(os.path.join(DATA, "bank_operations.json"), {
    "banque": company["banque"]["nom"], "iban": company["banque"]["iban"],
    "compte_comptable": company["banque"]["compte_comptable"], "operations": ops})

# --- vérifications internes
total_d = eur(sum(e["debit"] for e in ENTRIES))
total_c = eur(sum(e["credit"] for e in ENTRIES))
checks = {
    "grand_livre_equilibre": total_d == total_c,
    "total_debits": total_d, "total_credits": total_c,
    "actif_egale_passif": abs(actif["total_actif"] - passif["total_passif"]) < 0.02,
    "resultat_net_coherent": abs(resultat_net - (resultat_avant_is - is_montant)) < 0.02,
    "ca_ht_total": eur(sum(s["total_ht"] for s in sales)),
}
assert checks["grand_livre_equilibre"], "grand livre non equilibre"
assert checks["actif_egale_passif"], f"actif {actif['total_actif']} != passif {passif['total_passif']}"
assert checks["resultat_net_coherent"]
assert checks["ca_ht_total"] == 500000.0, f"CA HT = {checks['ca_ht_total']}"

expected = {
    "societe": company["nom"], "siren": company["siren"], "exercice": company["exercice"],
    "devise": "EUR",
    "grand_livre": {"nb_ecritures_lignes": len(ENTRIES), "total_debits": total_d, "total_credits": total_c},
    "soldes_par_compte": {c: eur(v) for c, v in sorted(soldes.items())},
    "bilan": {"actif": actif, "passif": passif},
    "compte_de_resultat": compte_resultat,
    "tva": {"collectee": eur(sum(t["collectee"] for t in tva_mensuelle)),
            "deductible": eur(sum(t["deductible"] for t in tva_mensuelle)),
            "due_annee": eur(sum(t["due"] for t in tva_mensuelle)),
            "credit_fin_annee": eur(soldes.get("44567", 0)),
            "mensuel": tva_mensuelle},
    "analytique": recap_analytique,
    "checks": checks,
}
jwrite(os.path.join(VERIF, "expected_results.json"), expected)
jwrite(os.path.join(VERIF, "grand_livre.json"), ENTRIES)
with open(os.path.join(VERIF, "grand_livre.csv"), "w", encoding="utf-8", newline="") as f:
    w = csv.writer(f, delimiter=";")
    w.writerow(["journal", "date", "piece", "libelle", "compte", "debit", "credit"])
    for e in ENTRIES:
        w.writerow([e["journal"], e["date"], e["piece"], e["libelle"], e["compte"], f"{e['debit']:.2f}", f"{e['credit']:.2f}"])

print(f"OK — {len(ENTRIES)} lignes, D=C={total_d:.2f} EUR | CA HT={checks['ca_ht_total']:.2f} | "
      f"resultat avant IS={resultat_avant_is:.2f} | IS={is_montant:.2f} | resultat net={resultat_net:.2f} | "
      f"total actif={actif['total_actif']:.2f} = total passif={passif['total_passif']:.2f}")
