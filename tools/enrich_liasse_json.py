#!/usr/bin/env python3
"""Enrichit les `liasses/[id]-[millesime].json` avec les règles `source` (mapping compte → case)
issues de app/nomenclature.py (COMPTE_TO_CASE_*), et marque les cases non soldées.

- case trouvée dans un mapping → source = { comptes: "<prefix>*", op: "debit-credit"|"credit-debit" }
  (op déduit de la classe : 2xx/6xx = solde débit, 1xx/7xx = solde crédit ; 4xx selon mapping 2050/2051)
- case absente des mappings (texte, case à cocher, identité, total calculé) →
  source = { "type": "manuel" } (laissée vide côté client, remplie à la main ou calculée)

Affiche le % de couverture (cases avec source balance / cases totales) par liasse.
"""
from __future__ import annotations

import json
import re
from pathlib import Path

NOMENCLATURE = Path(__file__).resolve().parents[1] / "app" / "nomenclature.py"
LIASSES = Path(__file__).resolve().parents[1] / "app" / "static" / "liasses"

# formulaire JSON -> table nomenclature
FORM_TO_MAPPING = {
    "2050": "COMPTE_TO_CASE_2050",
    "2051": "COMPTE_TO_CASE_2051",
    "2052": "COMPTE_TO_CASE_2052",
    "2072": "COMPTE_TO_CASE_2072",
    "3310CA3": "COMPTE_TO_CASE_3310CA3",
    "2051": "COMPTE_TO_CASE_2051",
    "2052": "COMPTE_TO_CASE_2052",
}

RESULTAT_FORMS = {"2065", "2031", "2033", "2035", "2058C"}


def load_mappings() -> dict[str, dict[str, str]]:
    src = NOMENCLATURE.read_text(encoding="utf-8")
    out = {}
    for m in re.finditer(r"(COMPTE_TO_CASE_\w+)\s*=\s*\{(.*?)\n\}", src, re.S):
        body = m.group(2)
        pairs = re.findall(r'"([0-9]+\*?)"\s*:\s*"([0-9A-Z]+)"', body)
        out[m.group(1)] = dict(pairs)
    return out


# Correspondance libellé de case -> comptes PCG (la liasse re-presente la balance
# par groupes de comptes ; regles ordonnees, du plus specifique au plus generique).
# op: "debit-credit" (solde debit, actif/charge) ou "credit-debit" (solde credit, produit/passif).
CLASS_RULES = [
    (["fonds commercial"], ["207*"], "debit-credit"),
    (["frais d'\u00e9tablissement", "frais d'etablissement"], ["201*"], "debit-credit"),
    (["concession", "brevet"], ["205*"], "debit-credit"),
    (["frais de d\u00e9veloppement", "frais de recherche"], ["203*"], "debit-credit"),
    (["autres immobilisations incorporelles"], ["206*", "208*", "209*"], "debit-credit"),
    (["immobilisations incorporelles"], ["20*"], "debit-credit"),
    (["terrains"], ["211*"], "debit-credit"),
    (["constructions"], ["213*", "212*"], "debit-credit"),
    (["installations techniques"], ["215*"], "debit-credit"),
    (["autres immobilisations corporelles"], ["218*"], "debit-credit"),
    (["immobilisations corporelles en cours"], ["23*"], "debit-credit"),
    (["immobilisations corporelles"], ["21*"], "debit-credit"),
    (["participations"], ["261*", "262*"], "debit-credit"),
    (["cr\u00e9ances rattach\u00e9es \u00e0 des participations"], ["266*", "267*"], "debit-credit"),
    (["titres immobilis\u00e9s de l'activit\u00e9 de portefeuille", "titres immobilis\u00e9s de l'activite de portefeuille"], ["269*"], "debit-credit"),
    (["autres titres immobilis\u00e9s", "autres titres immobilises"], ["270*", "271*", "272*", "273*"], "debit-credit"),
    (["pr\u00eats"], ["274*"], "debit-credit"),
    (["autres immobilisations financi\u00e8res", "autres immobilisations financieres"], ["275*", "276*", "277*", "278*"], "debit-credit"),
    (["immobilisations financi\u00e8res", "immobilisations financieres"], ["26*", "27*"], "debit-credit"),
    (["mati\u00e8res premi\u00e8res"], ["31*"], "debit-credit"),
    (["en cours de production"], ["32*", "33*", "34*"], "debit-credit"),
    (["produits interm\u00e9diaires"], ["35*"], "debit-credit"),
    (["marchandises"], ["37*"], "debit-credit"),
    (["stocks"], ["3*"], "debit-credit"),
    (["avances et acomptes vers\u00e9s"], ["409*"], "debit-credit"),
    (["clients et comptes rattach\u00e9s", "cr\u00e9ances clients"], ["411*"], "debit-credit"),
    (["valeurs mobili\u00e8res de placement"], ["50*"], "debit-credit"),
    (["disponibilit\u00e9s"], ["51*", "52*", "53*", "54*", "55*", "56*", "57*", "58*", "59*"], "debit-credit"),
    (["charges constat\u00e9es d'avance"], ["486*"], "debit-credit"),
    (["autres cr\u00e9ances"], ["409*", "42*", "43*", "44*", "45*"], "debit-credit"),
    (["capital souscrit appel\u00e9, non vers\u00e9"], ["109*"], "debit-credit"),
    (["capital"], ["10*"], "credit-debit"),
    (["primes de remboursement des emprunts"], ["169*"], "credit-debit"),
    (["primes"], ["10*"], "credit-debit"),
    (["report \u00e0 nouveau"], ["11*", "12*"], "credit-debit"),
    (["r\u00e9serves"], ["11*"], "credit-debit"),
    (["subventions"], ["13*", "77*"], "credit-debit"),
    (["provisions r\u00e9glement\u00e9es", "provisions pour risques"], ["15*"], "credit-debit"),
    (["provisions"], ["14*", "15*"], "credit-debit"),
    (["emprunts"], ["16*"], "credit-debit"),
    (["dettes sur immobilisations"], ["404*", "405*"], "credit-debit"),
    (["dettes fournisseurs", "fournisseurs et comptes rattach\u00e9s"], ["40*"], "credit-debit"),
    (["dettes fiscales et sociales"], ["42*", "43*", "44*"], "credit-debit"),
    (["autres dettes"], ["46*", "47*", "48*", "419*"], "credit-debit"),
    (["produits constat\u00e9s d'avance"], ["487*"], "credit-debit"),
    (["\u00e9carts de conversion passif"], ["477*"], "credit-debit"),
    (["petit outillage"], ["6063*"], "debit-credit"),
    (["chauffage", "eau", "\u00e9lectricit\u00e9"], ["6061*"], "debit-credit"),
    (["entretien et r\u00e9parations", "entretien et reparations"], ["615*"], "debit-credit"),
    (["frais de r\u00e9ception", "r\u00e9ception", "repr\u00e9sentation", "congr\u00e8s"], ["6183*"], "debit-credit"),
    (["frais de d\u00e9placement", "voyages", "d\u00e9placement"], ["6251*"], "debit-credit"),
    (["personnel int\u00e9rimaire", "personnel intermediaire"], ["6211*"], "debit-credit"),
    (["frais postaux", "t\u00e9l\u00e9communications", "t\u00e9l\u00e9com"], ["626*"], "debit-credit"),
    (["services bancaires"], ["627*"], "debit-credit"),
    (["honoraires"], ["6226*"], "debit-credit"),
    (["frais d'actes et de contentieux"], ["6227*"], "debit-credit"),
    (["cotisations syndicales"], ["6238*"], "debit-credit"),
    (["location de mat\u00e9riel"], ["6132*"], "debit-credit"),
    (["publicit\u00e9"], ["623*"], "debit-credit"),
    (["autres frais divers de gestion", "frais divers de gestion"], ["618*"], "debit-credit"),
    (["autres imp\u00f4ts", "autres impots"], ["635*"], "debit-credit"),
    (["frais financiers", "pertes financi\u00e8res"], ["66*"], "debit-credit"),
    (["production de biens vendue, france", "production de services vendue, france"], ["701*", "703*", "705*", "706*"], "credit-debit"),
    (["exportation", "intracommunautaire"], ["708*", "709*"], "credit-debit"),
    (["ventes de marchandises"], ["707*"], "credit-debit"),
    (["chiffre d'affaires", "chiffre d affaires"], ["70*", "71*", "72*", "73*"], "credit-debit"),
    (["production vendue", "production stock\u00e9e"], ["71*", "72*", "73*"], "credit-debit"),
    (["production immobilis\u00e9e"], ["72*"], "credit-debit"),
    (["subventions d'exploitation"], ["74*"], "credit-debit"),
    (["reprises sur provisions", "transferts de charges"], ["78*", "79*"], "credit-debit"),
    (["autres produits"], ["75*", "76*", "78*", "79*"], "credit-debit"),
    (["produits d'exploitation", "produits"], ["7*"], "credit-debit"),
    (["achats de marchandises"], ["607*"], "debit-credit"),
    (["achats de mati\u00e8res premi\u00e8res", "achats stock\u00e9s"], ["601*", "602*"], "debit-credit"),
    (["variation des stocks"], ["603*"], "debit-credit"),
    (["achats"], ["60*"], "debit-credit"),
    (["charges externes"], ["61*", "62*"], "debit-credit"),
    (["imp\u00f4ts et taxes", "impots et taxes"], ["63*"], "debit-credit"),
    (["salaires"], ["641*"], "debit-credit"),
    (["cotisations sociales"], ["645*"], "debit-credit"),
    (["dotations aux amortissements"], ["681*"], "debit-credit"),
    (["dotations aux provisions", "dotations"], ["68*"], "debit-credit"),
    (["charges financi\u00e8res", "charges financieres"], ["66*"], "debit-credit"),
    (["charges exceptionnelles"], ["67*"], "debit-credit"),
    (["charges"], ["6*"], "debit-credit"),
    (["produits financiers"], ["76*"], "credit-debit"),
    (["produits exceptionnels", "cessions d'\u00e9l\u00e9ments d'actif"], ["77*"], "credit-debit"),
    (["participation des salari\u00e9s"], ["691*"], "debit-credit"),
    (["imp\u00f4t sur les b\u00e9n\u00e9fices", "impot sur les benefices", "imp\u00f4t sur les soci\u00e9t\u00e9s"], ["695*", "698*"], "debit-credit"),
    (["sommes \u00e0 r\u00e9int\u00e9grer", "sommes a reintegrer"], ["6*"], "debit-credit"),
    (["sommes \u00e0 d\u00e9duire", "sommes a deduire"], ["7*"], "credit-debit"),
    (["imp\u00f4t sur les soci\u00e9t\u00e9s", "impot sur les societes"], ["695*", "698*"], "debit-credit"),
    (["taxe sur les v\u00e9hicules"], ["635*"], "debit-credit"),
    (["amendes et p\u00e9nalit\u00e9s", "amendes et penalites"], ["6713*"], "debit-credit"),
    (["loyers des biens pris en location"], ["613*"], "debit-credit"),
    (["tva collect\u00e9e", "tva due", "tva brute", "tva exigible"], ["44571*", "44572*", "44573*"], "credit-debit"),
    (["tva d\u00e9ductible", "tva sur autres biens", "tva sur immobilisations", "tva absorb\u00e9e"], ["4456*"], "debit-credit"),
    (["cr\u00e9dit de tva", "report de cr\u00e9dit", "reliquat de cr\u00e9dit"], ["44567*", "4459*"], "debit-credit"),
    (["tva"], ["445*"], "credit-debit"),
    (["comptes courants d'associ\u00e9s"], ["454*", "455*"], "credit-debit"),
    (["\u00e9carts de r\u00e9\u00e9valuation"], ["105*", "106*", "107*"], "credit-debit"),
    (["\u00e9carts de conversion actif"], ["476*"], "debit-credit"),
    (["frais d'\u00e9mission d'emprunt"], ["481*"], "debit-credit"),
    (["avances et acomptes re\u00e7us"], ["419*"], "credit-debit"),
    (["r\u00e9sultat fiscal", "resultat fiscal", "revenu brut social", "b\u00e9n\u00e9fice imposable", "benefice imposable", "d\u00e9ficit", "deficit", "r\u00e9sultat de l'exercice", "resultat de l'exercice", "b\u00e9n\u00e9fice comptable", "benefice comptable", "perte comptable", "r\u00e9sultat d'exploitation", "resultat d'exploitation", "r\u00e9sultat financier", "resultat financier", "r\u00e9sultat exceptionnel", "resultat exceptionnel"], None, "resultat"),
]


def class_source(label: str):
    l = (label or "").lower().strip()
    if not l or l == ":**" or l.endswith("?"):
        return {"type": "option"}
    for keys, comptes, op in CLASS_RULES:
        if any(k in l for k in keys):
            if op == "resultat":
                return {"type": "resultat"}
            return {"comptes": comptes, "op": op}
    return None


# Catégories des cases non soldables (v2.91) — taguées dans la spec pour le traitement
# ultérieur (saisie assistée, ventilation analytique, pièces justificatives, etc.).
CATEGORIES = [
    ("detail-analytique", "Détail ligne à ligne hors solde de classe (éclatement d'un compte de charge/produit, ventilation analytique)"),
    ("cession-plus-values", "Cessions / plus-values — calcul spécifique (prix de cession − VNC), hors solde de classe"),
    ("dispositif-fiscal", "Dispositif fiscal référencé (art. CGI) — déduction/exonération calculée selon la loi"),
    ("option-qualitatif", "Option / case à cocher / information qualitative — booléen ou texte sans lien balance"),
    ("structure-participation", "Information structurelle / participation / échéance — données juridiques hors solde de classe"),
    ("identite-periode", "Identité / période / informations déclarant — profil client ou champ libre"),
    ("taxe-annexe", "Taxe annexe (CVAE/CFE/contribution exceptionnelle) — calcul dérivé spécifique hors solde direct"),
    ("montant-annexe", "Montant annexe déclaratif (RCM, cadeaux, fermages, distributions) — sans compte de résultat dédié"),
    ("manuel-autre", "Saisie opérateur — aucune source balance possible"),
]


def categorize(label: str) -> str:
    """Catégorie d'une case non soldable, d'après son libellé (v2.91)."""
    import re as _re
    l = (label or "").lower()
    if _re.search(r"art\.|article|cgi|44 (sex|sept|oct|nov|quater|quindecies|sexdecies|terdecies)|151 septies|39 duodecies|39 decies", l):
        return "dispositif-fiscal"
    if any(k in l for k in ["nom ", "prénom", "adresse", "dénomination", "désignation", "siège", "commune", "code postal", "tél", "email", "activité exercée", "nature de l'activité", "forme juridique", "code ape", "date de clôture", "date de cessation", "date de début", "date de création", "période de référence", "siret", "siren", "numero"]):
        return "identite-periode"
    if any(k in l for k in ["exonér", "abattement", "franchise", "option pour", "dispense", "agrément", "adhésion", "inscription à", "soumission à", "comptabilité informatisée", "logiciel utilisé", "comptable salarié", "conseil salarié", "visa", "ecf", "prestataire", "exercice du relevé", "déposé néant"]):
        return "option-qualitatif"
    if any(k in l for k in ["plus-value", "plus value", "moins-value", "moins value", "pv ", "cession", "valeur réévaluée", "prix d'acquisition", "valeur comptable", "valeur résiduelle", "prix de cession", "régularisation", "fraction", "titres immobilisés de l", "cession de parts"]):
        return "cession-plus-values"
    if any(k in l for k in ["revenus de valeurs et capitaux mobiliers", "revenus de capitaux mobiliers", "bénéfices distribués", "année de distribution", "cadeaux", "représentations, missions", "rétrocessions", "prélèvements effectués à titre personnel", "fermages", "loyers encaissés", "quote-part de subvention", "indemnités d'assurance", "œuvres d'art", "abondement pour l'épargne salariale"]):
        return "montant-annexe"
    if any(k in l for k in ["cvae", "valeur ajoutée", "effectifs", "taxe professionnelle", "cfe", "contribution exceptionnelle estimé", "assiette de la contribution", "taxe sur les salaires", "résultat comme si"]):
        return "taxe-annexe"
    if any(k in l for k in ["créances à plus d'un an", "dettes à plus d'un an", "part à plus d'un an", "coût de revient des immobilisations", "crédit bail", "clause de réserve de propriété", "nature de l'immobilisation", "investissements et souscriptions outre-mer", "associé personne", "pourcentage de détention", "nombre total de parts", "montant nominal des parts", "divers bic", "déductions diverses", "associé", "réserve légale", "réserve spéciale", "écart de réévaluation", "écart de conversion passif", "instrument financier"]):
        return "structure-participation"
    if any(k in l for k in ["dépenses professionnelles", "détail des", "divers à", "frais de véhicule", "motorisation", "recettes, à déduire", "résultat net imposé", "bénéfice société civile", "insuffisance", "avances et acomptes", "concours bancaires", "production de biens vendue", "production de services vendue", "résultat courant", "reprises sur dépréciations", "différences de change", "différences positives", "différences négatives", "bénéfice ou perte", "intérêts concernant les entreprises liées", "cotisations personnelles", "charge antérieure", "produit antérieur", "dont cotisations facultatives", "réintégrations", "loyers des biens pris en location", "autres répartitions", "précisions sur", "quote-part dans", "quote part dans", "écarts de valeurs liquidatives", "écart des valeurs liquidatives", "majoration d'amortissement", "investissements réalisés dans les col", "autres plus-values", "autres plus values", "autres impôts", "autres comptes", "autres distributions", "montant des amendes", "taxe sur les véhicules", "loyers encaissés", "résultat de la société comme si", "résultat d'ensemble", "imputations de la société"]):
        return "detail-analytique"
    return "manuel-autre"


def justify_unmapped(code: str, label: str) -> dict:
    """Justification d'impossibilité de mapping automatique pour une case non soldée."""
    l = (label or "").lower()
    cat = categorize(label)
    cat_label = dict(CATEGORIES).get(cat, cat)
    if any(k in l for k in ["nom", "adresse", "siret", "siren", "mél", "mail", "tél", "désignation", "siège", "dénomination"]):
        return {"type": "identite", "champ": "profile", "reason": "identité entreprise — lue dans le profil client, pas dans la balance"}
    if any(k in l for k in ["total", "général", "general"]):
        return {"type": "total", "cases": [], "reason": "total calculé = somme des autres cases du formulaire"}
    if any(k in l for k in ["cocher", "case à", "oui", "non", "option", "néant", "neant"]):
        return {"type": "option", "reason": "case à cocher — dérivée du profil/régime ou de la balance (ex. Néant si tous soldes nuls)"}
    if any(k in l for k in ["commentaire", "observation", "précision", "précisez", "autre"]):
        return {"type": "manuel", "categorie": cat, "categorie_label": cat_label,
                "reason": "champ libre — saisi par l'opérateur, aucune source balance possible"}
    return {"type": "manuel", "categorie": cat, "categorie_label": cat_label,
            "reason": "hors balance — saisie opérateur ou pièce justificative jointe"}


def op_for(prefix: str) -> str:
    """Sens du solde selon la classe comptable du préfixe."""
    if prefix[0] in "267":  # actif immobilisé/charges → solde débit
        return "debit-credit"
    if prefix[0] in "13":   # capitaux/passif → solde crédit
        return "credit-debit"
    if prefix[0] == "7":    # produits → crédit
        return "credit-debit"
    if prefix[0] == "6":    # charges → débit
        return "debit-credit"
    return "credit-debit"   # 4xx (tiers) : selon bilan, crédit par défaut


def enrich(form: str, mapping: dict[str, str], spec: dict) -> tuple[int, int]:
    """Ajoute source aux cases ; retourne (nb avec source balance, nb total)."""
    existing = {c["code"]: c for c in spec.get("cases", [])}
    if mapping:  # formulaire couvert par nomenclature : reconstruit les cases depuis le mapping
        case_to_prefix: dict[str, str] = {}
        for prefix, case in mapping.items():
            case_to_prefix.setdefault(case, prefix)
        cases = []
        for code in sorted(case_to_prefix):
            prefix = case_to_prefix[code]
            c = existing.get(code, {"code": code, "label": "", "type": "montant"})
            c["source"] = {"comptes": prefix + ("*" if len(prefix) < 6 else ""), "op": op_for(prefix)}
            cases.append(c)
        # cases OCR non reconnues (hors mapping) : manuelles
        for code, c in existing.items():
            if code not in case_to_prefix:
                cs = class_source(c.get("label", ""))
                c["source"] = cs if cs else justify_unmapped(code, c.get("label", ""))
                cases.append(c)
        spec["cases"] = cases
        if form in RESULTAT_FORMS:
            spec["cases"].append({"code": "RESULTAT", "label": "Resultat fiscal (benefice/deficit)", "type": "montant", "source": {"type": "resultat"}})
            return len(case_to_prefix) + 1, len(spec["cases"])
        return len(case_to_prefix), len(cases)
    # pas de mapping nomenclature : source par classe de comptes, sinon justification
    for c in spec.get("cases", []):
        cs = class_source(c.get("label", ""))
        c["source"] = cs if cs else justify_unmapped(c["code"], c.get("label", ""))
    if form in RESULTAT_FORMS:
        spec["cases"].append({"code": "RESULTAT", "label": "Resultat fiscal (benefice/deficit)", "type": "montant", "source": {"type": "resultat"}})
        return 1, len(spec["cases"])
    return 0, len(spec.get("cases", []))


def main() -> int:
    mappings = load_mappings()
    print(f"{'liasse':10s} {'cases':>5s} {'avec source':>12s} {'couverture':>10s}")
    for f in sorted(LIASSES.glob("*-2026.json")):
        spec = json.loads(f.read_text(encoding="utf-8"))
        form = spec["id"]
        mapping = mappings.get(FORM_TO_MAPPING.get(form, ""), {})
        n_src, total = enrich(form, mapping, spec)
        f.write_text(json.dumps(spec, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        pct = f"{100 * n_src / total:.0f}%" if total else "—"
        print(f"{form:10s} {total:5d} {n_src:12d} {pct:>10s}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
