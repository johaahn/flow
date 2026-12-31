#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
make_data.py — Génération déterministe (seed fixe) des données JSON de
SuperCompany SAS pour l'exercice 2026.

Sortie : test/SuperCompany/data/*.json  (une pièce = un enregistrement JSON)
"""
import json
import os
import random
from datetime import date, timedelta

random.seed(20260101)

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "data")
os.makedirs(DATA, exist_ok=True)

TVA = 20.0
JOURS_OUVRES_MOIS = 21
VALEUR_TICKET = 10.0
PART_EMPLOYEUR_TICKET = 0.50


def eur(x):
    return round(x + 1e-9, 2)


def jwrite(name, obj):
    with open(os.path.join(DATA, name), "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, indent=2)
        f.write("\n")


def siren_fake(i):
    base = 842517936 + i * 7
    s = str(base)
    clef = (12 + 3 * (int(s) % 97)) % 97
    return f"{s[:3]} {s[3:6]} {s[6:9]} {clef:02d}"


# ---------------------------------------------------------------- société
company = {
    "nom": "SuperCompany SAS",
    "forme": "SAS",
    "siren": "842 517 936",
    "rcs": "Paris B 842 517 936",
    "adresse": "12 rue des Forgerons",
    "cp": "75011",
    "ville": "Paris",
    "code_ape": "2593A",
    "activite": "Fabrication de tubes en acier inoxydable",
    "capital": 100000.00,
    "date_creation": "2024-03-01",
    "exercice": {"label": "Exercice 2026", "debut": "2026-01-01", "fin": "2026-12-31"},
    "regime_tva": "Réel mensuel — déclaration CA3",
    "taux_tva": TVA,
    "effectif": 5,
    "banque": {"nom": "Banque Populaire Ile-de-France", "iban": "FR76 3000 4000 0500 0123 4567 890", "compte_comptable": "512BP"},
    "expert_comptable": "Cabinet Fiduciaire & Associes SARL",
}
jwrite("company.json", company)

# ------------------------------------------------------- plan de comptes
chart = [
    {"compte": "101", "libelle": "Capital social"},
    {"compte": "12", "libelle": "Resultat de l'exercice (benefice ou perte)"},
    {"compte": "164", "libelle": "Emprunts aupres des etablissements de credit"},
    {"compte": "2154", "libelle": "Materiel industriel (machines)"},
    {"compte": "2182", "libelle": "Materiel de transport (vehicules)"},
    {"compte": "28154", "libelle": "Amortissements du materiel industriel"},
    {"compte": "28182", "libelle": "Amortissements du materiel de transport"},
    {"compte": "401", "libelle": "Fournisseurs"},
    {"compte": "404", "libelle": "Fournisseurs d'immobilisations"},
    {"compte": "411", "libelle": "Clients"},
    {"compte": "421", "libelle": "Personnel — remunerations dues"},
    {"compte": "431", "libelle": "Securite sociale et autres organismes sociaux"},
    {"compte": "44551", "libelle": "TVA due"},
    {"compte": "44566", "libelle": "TVA deductible sur ABS"},
    {"compte": "44567", "libelle": "Credit de TVA a reporter"},
    {"compte": "44571", "libelle": "TVA collectee"},
    {"compte": "444", "libelle": "Etat — impot sur les benefices"},
    {"compte": "486", "libelle": "Charges constatees d'avance"},
    {"compte": "512", "libelle": "Banque (512BP)"},
    {"compte": "601", "libelle": "Achats stockes — matieres premieres (acier)"},
    {"compte": "602", "libelle": "Achats stockes — emballages"},
    {"compte": "6061", "libelle": "Fournitures non stockees — eau et energie"},
    {"compte": "6064", "libelle": "Fournitures administratives"},
    {"compte": "6132", "libelle": "Locations immobilieres (loyer)"},
    {"compte": "6155", "libelle": "Entretien et reparations sur biens mobiliers"},
    {"compte": "616", "libelle": "Primes d'assurance"},
    {"compte": "626", "libelle": "Autres services exterieurs (telecom, internet)"},
    {"compte": "627", "libelle": "Services bancaires et assimiles"},
    {"compte": "6226", "libelle": "Honoraires (expert-comptable)"},
    {"compte": "6234", "libelle": "Cadeaux a la clientele et au personnel"},
    {"compte": "6241", "libelle": "Transports de biens sur achats"},
    {"compte": "6256", "libelle": "Missions et receptions (sortie annuelle)"},
    {"compte": "6351", "libelle": "Taxe fonciere"},
    {"compte": "666", "libelle": "Pertes de change"},
    {"compte": "671", "libelle": "Charges exceptionnelles (penalites)"},
    {"compte": "675", "libelle": "Valeur nette comptable des elements d'actif cedes"},
    {"compte": "74", "libelle": "Subventions d'investissement"},
    {"compte": "764", "libelle": "Produits des autres valeurs et creances"},
    {"compte": "775", "libelle": "Produits des cessions d'elements d'actif"},
    {"compte": "777", "libelle": "Reprise sur subvention d'investissement"},
    {"compte": "139", "libelle": "Subventions d'investissement transferees au resultat (etalement)"},
    {"compte": "44552", "libelle": "TVA autoliquidee (importations hors UE)"},
    {"compte": "462", "libelle": "Creances sur cessions d'immobilisations"},
    {"compte": "6354", "libelle": "Cotisation fonciere des entreprises (CFE)"},
    {"compte": "6358", "libelle": "Taxe sur les vehicules de societe (TVS)"},
    {"compte": "6355", "libelle": "Cotisation sur la valeur ajoutee (CVAE)"},
    {"compte": "641", "libelle": "Salaires et traitements"},
    {"compte": "645", "libelle": "Cotisations sociales (part patronale)"},
    {"compte": "6478", "libelle": "Titres-restaurant (part employeur)"},
    {"compte": "6611", "libelle": "Interets des emprunts"},
    {"compte": "6811", "libelle": "Dotations aux amortissements"},
    {"compte": "695", "libelle": "Impots sur les benefices"},
    {"compte": "701", "libelle": "Ventes de produits finis (tubes)"},
]
jwrite("chart_of_accounts.json", chart)

# ---------------------------------------------------------------- clients
families = ["Martin", "Dupont", "Bernard", "Petit", "Durand", "Leroy", "Moreau", "Simon",
            "Laurent", "Lefevre", "Roux", "David", "Bertrand", "Morel", "Fournier", "Girard",
            "Bonnet", "Mercier", "Lambert", "Fontaine", "Rousseau", "Vincent", "Muller",
            "Lefebvre", "Garnier", "Chevalier", "Caron", "Robert", "Masson", "Sanchez",
            "Rolland", "Faure", "Blanchard", "Guerin", "Marchand", "Legrand", "Gauthier",
            "Perrin", "Lecomte", "Roche", "Noel", "Meyer", "Fischer", "Schmitt", "Lemoine",
            "Boucher", "Renard", "Marchal", "Dubois", "Vidal", "Giraud", "Andre"]
activities = ["Metallurgie", "Logistique", "Batiment", "Distribution", "Energies", "Transports",
              "Agroalimentaire", "Imprimerie", "Informatique", "Chimie", "Menuiserie", "Plomberie"]
forms = ["SARL", "SAS", "EURL", "SASU", "SNC"]
villes = ["Paris", "Lyon", "Marseille", "Toulouse", "Bordeaux", "Nantes", "Lille", "Strasbourg",
          "Rennes", "Nice", "Grenoble", "Dijon", "Tours", "Clermont-Ferrand", "Angers"]

clients = []
raw = [random.uniform(300, 1400) for _ in range(50)]
somme = sum(raw)
scale = (485000.0 / 12.0) / somme  # total recurrent annuel cible : 485 000 EUR HT
ht_mensuels = [int(round(r * scale)) for r in raw]
ht_mensuels[0] += int(round(485000.0 / 12.0)) - sum(ht_mensuels)  # ajustement d'arrondi
for i in range(50):
    clients.append({
        "id": f"CLI-{i+1:03d}",
        "nom": f"{families[i]} {activities[i % len(activities)]} {forms[i % len(forms)]}",
        "siren": siren_fake(i + 1),
        "adresse": f"{random.randint(1, 99)} rue de la {activities[i % len(activities)].lower()}",
        "cp": f"{random.randint(75000, 94999)}",
        "ville": villes[i % len(villes)],
        "email": f"contact@{families[i].lower()}{activities[i % len(activities)].lower()}.fr",
        "delai_paiement_jours": 30,
        "ht_mensuel": ht_mensuels[i],
        "taux_tva": TVA,
    })
jwrite("clients.json", clients)

# ------------------------------------------------------------ fournisseurs
suppliers = [
    {"id": "FOU-001", "nom": "Aciers du Nord SAS", "produit": "Barres et plaques acier inox 304L", "compte_charge": "601", "ht_mensuel": 5800, "taux_tva": TVA, "delai_paiement_jours": 45},
    {"id": "FOU-002", "nom": "Emballages Express SARL", "produit": "Cartons, films et palettes", "compte_charge": "602", "ht_mensuel": 1200, "taux_tva": TVA, "delai_paiement_jours": 45},
    {"id": "FOU-003", "nom": "EDF Energie Entreprises", "produit": "Electricite et gaz naturel du site", "compte_charge": "6061", "ht_mensuel": 950, "taux_tva": TVA, "delai_paiement_jours": 30},
    {"id": "FOU-004", "nom": "SCI Les Forgerons", "produit": "Loyer atelier 12 rue des Forgerons 75011 Paris", "compte_charge": "6132", "ht_mensuel": 3500, "taux_tva": TVA, "delai_paiement_jours": 30},
    {"id": "FOU-005", "nom": "Transports Geodis SA", "produit": "Transport et livraisons clients", "compte_charge": "6241", "ht_mensuel": 650, "taux_tva": TVA, "delai_paiement_jours": 45},
    {"id": "FOU-006", "nom": "Maintenance Industrielle Service SARL", "produit": "Maintenance preventive machines", "compte_charge": "6155", "ht_mensuel": 900, "taux_tva": TVA, "delai_paiement_jours": 45},
    {"id": "FOU-007", "nom": "Cabinet Fiduciaire & Associes SARL", "produit": "Tenue comptable et liasse fiscale", "compte_charge": "6226", "ht_mensuel": 500, "taux_tva": TVA, "delai_paiement_jours": 30},
    {"id": "FOU-008", "nom": "AXA Assurance Entreprises", "produit": "Multirisque locaux et flotte automobile", "compte_charge": "616", "ht_mensuel": 350, "taux_tva": TVA, "delai_paiement_jours": 30},
    {"id": "FOU-009", "nom": "Orange Business SAS", "produit": "Telephonie fixe, mobiles et fibre", "compte_charge": "626", "ht_mensuel": 250, "taux_tva": TVA, "delai_paiement_jours": 30},
    {"id": "FOU-010", "nom": "Fournitures Bureau Plus SARL", "produit": "Fournitures de bureau et papeterie", "compte_charge": "6064", "ht_mensuel": 250, "taux_tva": TVA, "delai_paiement_jours": 45},
]
for i, s in enumerate(suppliers):
    s["siren"] = siren_fake(100 + i)
    s["adresse"] = f"{random.randint(1, 60)} avenue de l'Industrie"
    s["cp"] = f"{random.randint(59000, 93999)}"
    s["ville"] = villes[(i * 3) % len(villes)]
jwrite("suppliers.json", suppliers)

# --------------------------------------------------------------- salariés
employees = [
    {"id": "SAL-001", "nom": "Bernard", "prenom": "Lucas", "poste": "Ouvrier production — soudage", "section": "PROD", "brut_mensuel": 2200.00},
    {"id": "SAL-002", "nom": "Leroy", "prenom": "Sophie", "poste": "Ouvriere production — decoupe", "section": "PROD", "brut_mensuel": 2200.00},
    {"id": "SAL-003", "nom": "Benali", "prenom": "Karim", "poste": "Ouvrier production — cintrage", "section": "PROD", "brut_mensuel": 2100.00},
    {"id": "SAL-004", "nom": "Dubois", "prenom": "Claire", "poste": "Commerciale", "section": "COM", "brut_mensuel": 3000.00},
    {"id": "SAL-005", "nom": "Moreau", "prenom": "Paul", "poste": "Assistant administratif", "section": "ADM", "brut_mensuel": 1800.00},
]
TAUX_PATRONAL = 0.45
TAUX_SALARIAL = 0.23
for e in employees:
    e["taux_cotisations_patronales"] = TAUX_PATRONAL
    e["taux_cotisations_salariales"] = TAUX_SALARIAL
jwrite("employees.json", employees)

# ------------------------------------------------- factures de vente (clients)
sales = []
quarter_ends = {1: date(2026, 3, 31), 2: date(2026, 6, 30), 3: date(2026, 9, 30), 4: date(2026, 12, 31)}
quarter_labels = {1: "janv.-mars 2026", 2: "avr.-juin 2026", 3: "juil.-sept. 2026", 4: "oct.-déc. 2026"}
for c in clients:
    for q in (1, 2, 3, 4):
        ht = eur(c["ht_mensuel"] * 3)
        tva = eur(ht * TVA / 100.0)
        d = quarter_ends[q]
        sales.append({
            "numero": None, "type": "facture_client", "date": d.isoformat(),
            "client_id": c["id"], "client_nom": c["nom"], "client_siren": c["siren"],
            "client_adresse": f"{c['adresse']}, {c['cp']} {c['ville']}",
            "periode": quarter_labels[q],
            "lignes": [{"libelle": f"Fabrication de tubes inox sur mesure — {quarter_labels[q]}", "quantite": 1, "pu_ht": ht, "total_ht": ht}],
            "total_ht": ht, "taux_tva": TVA, "tva": tva, "total_ttc": eur(ht + tva),
            "delai_paiement_jours": c["delai_paiement_jours"],
            "date_encaissement": (d + timedelta(days=c["delai_paiement_jours"])).isoformat(),
            "mode_reglement": "Virement bancaire",
        })
# ajustement d'arrondi : le CA récurrent trimestriel doit totaliser exactement 485 000 EUR HT
residu = 485000 - sum(s["total_ht"] for s in sales)
for s in reversed(sales):
    if s["periode"] == "oct.-déc. 2026":
        s["lignes"][0]["pu_ht"] = eur(s["lignes"][0]["pu_ht"] + residu)
        s["lignes"][0]["total_ht"] = eur(s["lignes"][0]["total_ht"] + residu)
        s["total_ht"] = eur(s["total_ht"] + residu)
        s["tva"] = eur(s["total_ht"] * TVA / 100.0)
        s["total_ttc"] = eur(s["total_ht"] + s["tva"])
        break
# 10 commandes spéciales ponctuelles (total HT ajuste a 15 000 EUR)
special_raw = [random.uniform(800, 2200) for _ in range(10)]
specials = [int(round(r * 15000.0 / sum(special_raw))) for r in special_raw]
specials[0] += 15000 - sum(specials)
for i in range(10):
    c = random.choice(clients)
    mois = random.randint(2, 11)
    d = date(2026, mois, random.randint(5, 25))
    ht = specials[i]
    tva = eur(ht * TVA / 100.0)
    sales.append({
        "numero": None, "type": "commande_speciale", "date": d.isoformat(),
        "client_id": c["id"], "client_nom": c["nom"], "client_siren": c["siren"],
        "client_adresse": f"{c['adresse']}, {c['cp']} {c['ville']}",
        "periode": d.strftime("%B %Y"),
        "lignes": [{"libelle": f"Commande speciale tubes inox — cahier des charges {c['id']}-SP{i+1}", "quantite": 1, "pu_ht": ht, "total_ht": ht}],
        "total_ht": eur(ht), "taux_tva": TVA, "tva": tva, "total_ttc": eur(ht + tva),
        "delai_paiement_jours": 30, "date_encaissement": (d + timedelta(days=30)).isoformat(),
        "mode_reglement": "Virement bancaire",
    })
sales.sort(key=lambda s: s["date"])
for i, s in enumerate(sales):
    s["numero"] = f"FAC-2026-{i+1:04d}"
jwrite("sales_invoices.json", sales)

# ------------------------------------------------- factures d'achat (fournisseurs)
purchases = []
for s in suppliers:
    for m in range(1, 13):
        variation = random.uniform(0.95, 1.05)
        ht = eur(s["ht_mensuel"] * variation)
        tva = eur(ht * TVA / 100.0)
        d = date(2026, m, random.randint(20, 28))
        purchases.append({
            "numero": None, "type": "facture_fournisseur", "date": d.isoformat(),
            "fournisseur_id": s["id"], "fournisseur_nom": s["nom"], "fournisseur_siren": s["siren"],
            "fournisseur_adresse": f"{s['adresse']}, {s['cp']} {s['ville']}",
            "libelle": s["produit"], "mois": f"2026-{m:02d}",
            "compte_charge": s["compte_charge"],
            "total_ht": ht, "taux_tva": TVA, "tva": tva, "total_ttc": eur(ht + tva),
            "delai_paiement_jours": s["delai_paiement_jours"],
            "date_paiement": (d + timedelta(days=s["delai_paiement_jours"])).isoformat(),
        })
purchases.sort(key=lambda p: (p["date"], p["fournisseur_id"]))
for i, p in enumerate(purchases):
    p["numero"] = f"ACH-2026-{i+1:04d}"
jwrite("purchase_invoices.json", purchases)

# ---------------------------------------------------------------- paie (12 mois)
payroll = []
for m in range(1, 13):
    lignes = []
    brut_total = cotis_sal_total = net_total = cotis_pat_total = 0.0
    for e in employees:
        brut = e["brut_mensuel"]
        cs = eur(brut * TAUX_SALARIAL)
        cp = eur(brut * TAUX_PATRONAL)
        net = eur(brut - cs)
        lignes.append({"id": e["id"], "nom": f"{e['prenom']} {e['nom']}", "poste": e["poste"],
                       "section": e["section"], "brut": brut, "cotisations_salariales": cs,
                       "cotisations_patronales": cp, "net": net})
        brut_total += brut; cotis_sal_total += cs; net_total += net; cotis_pat_total += cp
    tr_nb = len(employees) * JOURS_OUVRES_MOIS
    tr_valeur = eur(tr_nb * VALEUR_TICKET)
    payroll.append({
        "mois": f"2026-{m:02d}", "date_paie": f"2026-{m:02d}-25",
        "date_paiement_cotisations": (date(2026, m, 15) + timedelta(days=32)).replace(day=15).isoformat(),
        "lignes": lignes,
        "brut_total": eur(brut_total), "cotisations_salariales_total": eur(cotis_sal_total),
        "cotisations_patronales_total": eur(cotis_pat_total),
        "net_total": eur(net_total),
        "titres_restaurant": {"nb_titres": tr_nb, "valeur_unitaire": VALEUR_TICKET,
                               "valeur_totale": tr_valeur, "part_employeur": eur(tr_valeur * PART_EMPLOYEUR_TICKET),
                               "part_salariale": eur(tr_valeur * (1 - PART_EMPLOYEUR_TICKET))},
    })
jwrite("payroll.json", payroll)

# ------------------------------------------------------- immobilisations
fixed_assets = [
    {"id": "IMM-2026-001", "designation": "Découpe laser Trumpf TruLaser 3030", "compte_immo": "2154", "fournisseur": "Machines Outils France SAS", "date_mise_en_service": "2026-01-05", "valeur_ht": 120000.00, "duree_ans": 5},
    {"id": "IMM-2026-002", "designation": "Cintreuse CNC hydraulique", "compte_immo": "2154", "fournisseur": "Machines Outils France SAS", "date_mise_en_service": "2026-01-05", "valeur_ht": 80000.00, "duree_ans": 5},
    {"id": "IMM-2026-003", "designation": "Vehicule Peugeot 308 — commerciale (Mme Dubois)", "compte_immo": "2182", "fournisseur": "Concession Auto Premium SARL", "date_mise_en_service": "2026-01-05", "valeur_ht": 30000.00, "duree_ans": 4, "tva_nondeductible": 6000.00},
    {"id": "IMM-2026-004", "designation": "Vehicule Renault Clio — direction (M. Moreau)", "compte_immo": "2182", "fournisseur": "Concession Auto Premium SARL", "date_mise_en_service": "2026-01-05", "valeur_ht": 30000.00, "duree_ans": 4},
]
for a in fixed_assets:
    if a.get("tva_nondeductible"):
        a["tva"] = 0.0  # TVA non deductible : incluse dans le cout d'acquisition
        a["ttc"] = eur(a["valeur_ht"] + a["tva_nondeductible"])
        a["valeur_comptable"] = a["ttc"]
    else:
        a["tva"] = eur(a["valeur_ht"] * TVA / 100.0)
        a["ttc"] = eur(a["valeur_ht"] + a["tva"])
        a["valeur_comptable"] = a["valeur_ht"]
    a["compte_amort"] = "28" + a["compte_immo"][1:]
    a["dotation_annuelle"] = eur(a["valeur_comptable"] / a["duree_ans"])  # amortissement sur le cout d'acquisition (TVA non deductible incluse)
    a["dotation_mensuelle"] = eur(a["dotation_annuelle"] / 12.0)
    a["facture"] = f"IMM-{a['id'][-3:]}-2026"
jwrite("fixed_assets.json", fixed_assets)

# ------------------------------------------------------------------ emprunt
loan = {
    "numero": "EMP-2026-001", "banque": "Banque Populaire Ile-de-France", "montant": 300000.00,
    "date": "2026-01-02", "taux_annuel": 3.0, "duree_ans": 5, "remboursement": "in fine",
    "interets_annuels": eur(300000.0 * 0.03), "interets_mensuels": eur(300000.0 * 0.03 / 12.0),
    "compte_emprunt": "164", "compte_interets": "6611",
}
jwrite("loan.json", loan)

# ------------------------------------------------------------------- impôts
taxes = {
    "tva": {"regime": "CA3 mensuelle", "taux": TVA, "declaration_jours": "avant le 24 du mois suivant"},
    "cfe": {"montant": 1200.00, "compte": "6354", "date_paiement": "2026-12-15", "exercice": "2026"},
    "taxe_fonciere": {"montant": 3600.00, "compte": "6351", "date_paiement": "2026-10-15", "exercice": "2026"},
    "cvae": {"montant": 0.0, "compte": "6355", "seuil_ca_ht": 500000.0,
             "note": "CA HT 2026 = 500 000 EUR : sous le seuil de perception de la CVAE (0 EUR). Declaration 1330-CVAE jointe a la liasse 2027."},
    "is": {"taux": 0.25, "compte_charge": "695", "compte_dette": "444", "acompte_2026": 0.0,
           "date_paiement_solde": "2027-05-15", "note": "IS 2026 calcule au taux normal de 25 % sur le benefice, payable le 15/05/2027 (aucun acompte verse en 2026)."},
}
jwrite("taxes.json", taxes)

# ------------------------------------------------------- charges diverses
other_expenses = {
    "cadeaux_chocolat": {
        "facture": "CHOC-2026-001", "fournisseur": "Chocolaterie Pralus Lyon SARL",
        "date": "2026-12-10", "compte": "6234", "taux_tva": TVA,
        "lignes": [
            {"libelle": "Coffrets chocolat Noel — 50 clients (45 EUR HT / coffret)", "total_ht": 2250.00},
            {"libelle": "Coffrets chocolat Noel — 5 salaries (40 EUR HT / coffret)", "total_ht": 200.00},
        ],
        "total_ht": 2450.00, "note_plafond": "Cadeaux deductibles dans la limite de 65 EUR TTC par beneficiaire et par an (coffrets < 65 EUR TTC : TVA deductible).",
    },
    "sortie_annuelle": {
        "facture": "SEM-2026-001", "prestataire": "Seminaires & Incentive SARL",
        "date": "2026-12-18", "compte": "6256", "taux_tva": TVA,
        "libelle": "Sortie annuelle du personnel — journee au domaine de Chantilly (dejeuner, activites, transport)",
        "total_ht": 4800.00, "participants": 5,
        "note": "Frais de reception deductibles (non somptuaires) ; TVA deductible.",
    },
}
jwrite("other_expenses.json", other_expenses)

# ------------------------------------------------------- compta analytique
analytical = {
    "axes": ["Section analytique"],
    "sections": [
        {"code": "PROD", "libelle": "Production de tubes"},
        {"code": "COM", "libelle": "Commercial"},
        {"code": "ADM", "libelle": "Administration"},
    ],
    "repartition": {
        "601": {"PROD": 1.0}, "602": {"PROD": 1.0}, "6061": {"PROD": 0.8, "ADM": 0.2},
        "6064": {"ADM": 1.0}, "6132": {"PROD": 0.6, "COM": 0.2, "ADM": 0.2},
        "6155": {"PROD": 1.0}, "616": {"ADM": 1.0}, "626": {"ADM": 1.0},
        "627": {"ADM": 1.0}, "6226": {"ADM": 1.0}, "6234": {"COM": 1.0},
        "6241": {"COM": 1.0}, "6256": {"ADM": 1.0}, "6351": {"ADM": 1.0},
        "6354": {"ADM": 1.0}, "6355": {"ADM": 1.0},
        "641": {"PROD": eur((2200+2200+2100)/11300), "COM": eur(3000/11300), "ADM": eur(1800/11300)},
        "645": {"PROD": eur((2200+2200+2100)/11300), "COM": eur(3000/11300), "ADM": eur(1800/11300)},
        "6478": {"PROD": 0.6, "COM": 0.2, "ADM": 0.2},
        "6611": {"ADM": 1.0}, "6358": {"ADM": 1.0}, "6811": {"PROD": eur(42000/58500), "COM": eur(8250/58500), "ADM": eur(8250/58500)},
        "666": {"ADM": 1.0}, "671": {"ADM": 1.0}, "675": {"PROD": 1.0}, "777": {"ADM": 1.0},
        "764": {"ADM": 1.0}, "74": {"ADM": 1.0}, "775": {"PROD": 1.0},
        "695": {"ADM": 1.0}, "701": {"PROD": 1.0},
    },
}
# normalisation des poids a 1.0
for compte, rep in analytical["repartition"].items():
    tot = sum(rep.values())
    if tot:
        for k in rep:
            rep[k] = round(rep[k] / tot, 6)
jwrite("analytical.json", analytical)

# ------------------------------------------------------- opérations diverses
misc = {
    "ouverture_2025": {
        "exercice": "2025", "date_cloture": "2025-12-31",
        "actif": {"2154": 20000.00, "28154": -4000.00, "512": 120000.00},
        "passif": {"101": 100000.00, "12": 20000.00},
        "note": "Exercice 2025 clôture : ancienne perceuse (2154) 20 000 EUR, amortissements cumules 4 000 EUR, capital 100 000 EUR, résultat 2025 = 20 000 EUR, banque 120 000 EUR.",
    },
    "cession_immo": {
        "id": "CES-2026-001", "date": "2026-06-30", "designation": "Ancienne perceuse (acquise 01/01/2025)",
        "compte_immo": "2154", "compte_amort": "28154", "valeur_brute": 20000.00,
        "dotation_2026": 2000.00, "amort_cumule_cession": 6000.00,
        "prix_ht": 15000.00, "taux_tva": TVA, "date_encaissement": "2026-07-30",
        "compte_pv": "775", "compte_vnc": "675",
    },
    "subvention": {
        "id": "SUB-2026-001", "date": "2026-03-15", "montant": 10000.00, "duree_ans": 5,
        "compte": "74", "compte_etalement": "139", "compte_reprise": "777",
        "note": "Subvention d'investissement reçue le 15/03/2026 ; etalement sur 5 ans -> reprise 2026 = 2 000 EUR (777), solde 139 = 8 000 EUR.",
    },
    "import_etranger": {
        "id": "IMP-2026-001", "fournisseur": "TubeSteel GmbH (Allemagne, hors UE)", "date": "2026-09-10",
        "ht": 20000.00, "taux_tva": TVA, "compte_achat": "601", "compte_tva_autoliq": "44552",
        "date_paiement": "2026-10-25", "ttc": 20000.00, "ecart_change": 500.00,
        "note": "Achat hors UE : TVA autoliquidee (44552 D / 44566 C). Paiement en devise avec perte de change de 500 EUR (666).",
    },
    "note_frais": {
        "id": "NF-2026-001", "date": "2026-12-05", "salarie": "Claire Dubois (SAL-004)",
        "libelle": "Repas d'affaires client Martin Metallurgie SARL", "ht": 500.00, "taux_tva": 10.0,
        "compte": "6256", "date_paiement": "2026-12-31", "ttc": 550.00,
    },
    "penalites": {"id": "PEN-2026-001", "date": "2026-02-20", "montant": 150.00,
                   "libelle": "Pénalités de retard — TVA janvier 2026", "compte": "671"},
    "produits_financiers": {"id": "FIN-2026-001", "date": "2026-12-28", "montant": 120.00,
                             "libelle": "Intérêts créditeurs Livret A", "compte": "764"},
    "tvs": {"id": "TVS-2026", "date_paiement": "2026-12-31", "montant": 1890.00, "compte": "6358",
            "vehicules": [{"immatriculation": "AB-123-CD", "designation": "Peugeot 308", "cv": 6, "co2": 112}, {"immatriculation": "EF-456-GH", "designation": "Renault Clio", "cv": 5, "co2": 98}],
            "note": "TVS 2026 déclarée sur CERFA 3855-SD."},
    "achat_usd": {"id": "IMP-US-2026-001", "fournisseur": "LaserTech Inc. (Etats-Unis)", "date": "2026-05-12",
                  "designation": "Outil de mesure laser (immobilisé)", "devise": "USD", "montant_ht_devise": 10000.00,
                  "cours_facture": 1.20, "taux_tva": 20.0, "date_paiement": "2026-06-15", "cours_paiement": 1.22,
                  "compte_immo": "2154", "duree_ans": 5},
    "achat_taux_reduit": {"id": "ACH-2026-5.5", "fournisseur": "Librairie Eyrolles", "date": "2026-11-20",
                         "libelle": "Ouvrages techniques et normes (taux réduit 5,5 %)", "ht": 800.00, "taux_tva": 5.5,
                         "compte": "6064", "date_paiement": "2026-12-20"},
}
jwrite("misc_operations.json", misc)

print(f"OK — {len(clients)} clients, {len(suppliers)} fournisseurs, {len(sales)} factures de vente, {len(purchases)} factures d'achat, {len(payroll)} mois de paie, {len(employees)} salaries")
