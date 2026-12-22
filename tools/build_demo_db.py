#!/usr/bin/env python3
"""Construit une base de démonstration Flow dans un répertoire de données serveur.

Crée un compte de démonstration (administrateur de son cabinet) et un blob de
synchro chiffré AES-GCM contenant des illustrations sur chaque fonctionnalité
(compta, documents commerciaux, tiers, catalogue, banque, notes de frais,
messagerie, analytique…). Le serveur reste zéro connaissance : le blob n'est
lisible qu'avec le mot de passe de démo (dérivation PBKDF2 identique au client).

Usage :
    python tools/build_demo_db.py --data-dir ./data [--reset]
    FLOW_DEMO_EMAIL=... FLOW_DEMO_PASSWORD=... python tools/build_demo_db.py --data-dir /data --reset
"""

import argparse
import base64
import hashlib
import json
import os
import shutil
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from app import vault
from app.auth import get_user_cabinet, get_user_salt, register_user

SCHEMA_VERSION = 13  # schéma local client (db-local.js DB_VERSION)
PBKDF2_ITERATIONS = 100_000


def _demo_dump() -> dict:
    """Données de démonstration : une illustration par fonctionnalité."""
    now = "2026-12-22T10:00:00.000Z"
    return {
        "schema_version": SCHEMA_VERSION,
        "exercices": [
            {"id": 1, "libelle": "Exercice 2026", "date_debut": "2026-01-01",
             "date_fin": "2026-12-31", "cloture": False},
        ],
        "journaux": [
            {"id": 1, "code": "VTE", "libelle": "Ventes"},
            {"id": 2, "code": "ACH", "libelle": "Achats"},
            {"id": 3, "code": "BQ", "libelle": "Banque"},
            {"id": 4, "code": "OD", "libelle": "Opérations diverses"},
        ],
        "comptes": [
            {"id": 1, "numero": "411000", "libelle": "Clients"},
            {"id": 2, "numero": "401000", "libelle": "Fournisseurs"},
            {"id": 3, "numero": "512000", "libelle": "Banque — compte courant"},
            {"id": 4, "numero": "706000", "libelle": "Prestations de services"},
            {"id": 5, "numero": "607000", "libelle": "Achats de marchandises"},
            {"id": 6, "numero": "606400", "libelle": "Fournitures d'entretien"},
            {"id": 7, "numero": "445660", "libelle": "TVA collectée"},
            {"id": 8, "numero": "445710", "libelle": "TVA déductible"},
            {"id": 9, "numero": "621000", "libelle": "Abonnements logiciels"},
        ],
        "ecritures": [
            {"id": 1, "date": "2026-01-15", "journal": "VTE", "compte": "411000",
             "libelle": "Facture F-2026-001 — Client Exemple SARL", "debit": 1200.0,
             "credit": 0.0, "ecriture_num": "VTE-1", "etat": "valide", "exercice_id": 1},
            {"id": 2, "date": "2026-01-15", "journal": "VTE", "compte": "706000",
             "libelle": "Facture F-2026-001 — prestation conseil", "debit": 0.0,
             "credit": 1000.0, "ecriture_num": "VTE-1", "etat": "valide", "exercice_id": 1},
            {"id": 3, "date": "2026-01-15", "journal": "VTE", "compte": "445660",
             "libelle": "TVA sur F-2026-001", "debit": 0.0, "credit": 200.0,
             "ecriture_num": "VTE-1", "etat": "valide", "exercice_id": 1},
            {"id": 4, "date": "2026-02-03", "journal": "ACH", "compte": "401000",
             "libelle": "Facture FA-118 — Fournitures bureau SARL", "debit": 0.0,
             "credit": 240.0, "ecriture_num": "ACH-1", "etat": "valide", "exercice_id": 1},
            {"id": 5, "date": "2026-02-03", "journal": "ACH", "compte": "606400",
             "libelle": "Fournitures d'entretien", "debit": 200.0, "credit": 0.0,
             "ecriture_num": "ACH-1", "etat": "valide", "exercice_id": 1},
            {"id": 6, "date": "2026-02-03", "journal": "ACH", "compte": "445710",
             "libelle": "TVA déductible sur FA-118", "debit": 40.0, "credit": 0.0,
             "ecriture_num": "ACH-1", "etat": "valide", "exercice_id": 1},
            {"id": 7, "date": "2026-02-28", "journal": "BQ", "compte": "512000",
             "libelle": "Règlement facture F-2026-001", "debit": 0.0, "credit": 1200.0,
             "ecriture_num": "BQ-1", "etat": "valide", "exercice_id": 1},
            {"id": 8, "date": "2026-02-28", "journal": "BQ", "compte": "411000",
             "libelle": "Soldage client Exemple SARL", "debit": 1200.0, "credit": 0.0,
             "ecriture_num": "BQ-1", "etat": "valide", "exercice_id": 1},
        ],
        "tiers": [
            {"id": 1, "type": "client", "raison_sociale": "Client Exemple SARL",
             "siren": "812345678", "adresse": "1 rue de la Démo", "cp": "75001",
             "ville": "Paris", "pays": "FR", "delai_paiement_jours": 30},
            {"id": 2, "type": "fournisseur", "raison_sociale": "Fournitures bureau SARL",
             "siren": "823456789", "adresse": "5 avenue du Stock", "cp": "69002",
             "ville": "Lyon", "pays": "FR", "delai_paiement_jours": 45},
        ],
        "catalogue": [
            {"id": 1, "type": "service", "libelle": "Prestation conseil (jour)",
             "prix_ht": 800.0, "tva_taux": 20, "unite": "jour", "compte": "706000"},
            {"id": 2, "type": "marchandise", "libelle": "Ramette de papier A4",
             "prix_ht": 4.5, "tva_taux": 20, "unite": "unité", "compte": "607000",
             "stock": 42},
        ],
        "doc_commerciaux": [
            {"id": 1, "type": "devis", "sens": "out", "numero": "DEV-2026-001",
             "tiers_id": 1, "date": "2026-01-10", "echeance": "2026-02-09",
             "lignes": [{"catalogue_id": 1, "description": "Conseil — accompagnement janvier",
                          "qty": 1.25, "prix_ht": 800.0, "tva_taux": 20, "remise": 0}],
             "totaux": {"ht": 1000.0, "tva": 200.0, "ttc": 1200.0},
             "statut": "converti", "devis_id": None, "pdf_ref": None, "paiement": None,
             "source": "manuel", "created_at": now},
            {"id": 2, "type": "facture", "sens": "out", "numero": "F-2026-001",
             "tiers_id": 1, "date": "2026-01-15", "echeance": "2026-02-14",
             "lignes": [{"catalogue_id": 1, "description": "Prestation conseil janvier",
                          "qty": 1.25, "prix_ht": 800.0, "tva_taux": 20, "remise": 0}],
             "totaux": {"ht": 1000.0, "tva": 200.0, "ttc": 1200.0},
             "statut": "payee", "devis_id": 1,
             "paiement": {"date": "2026-02-28", "montant": 1200.0, "mode": "virement"},
             "pdf_ref": None, "source": "manuel", "created_at": now},
            {"id": 3, "type": "facture", "sens": "in", "numero": "FA-118",
             "tiers_id": 2, "date": "2026-02-03", "echeance": "2026-03-20",
             "lignes": [{"catalogue_id": 2, "description": "Fournitures d'entretien",
                          "qty": 40, "prix_ht": 5.0, "tva_taux": 20, "remise": 0}],
             "totaux": {"ht": 200.0, "tva": 40.0, "ttc": 240.0},
             "statut": "recu", "devis_id": None, "pdf_ref": None, "paiement": None,
             "source": "manuel", "created_at": now},
        ],
        "sections_analytiques": [
            {"id": 1, "code": "PROJ-A", "libelle": "Projet Alpha", "type": "projet",
             "description": "Mission conseil récurrente", "active": True, "created_at": now},
            {"id": 2, "code": "SIEGE", "libelle": "Siège social", "type": "centre",
             "description": "Frais généraux du siège", "active": True, "created_at": now},
        ],
        "repartitions_analytiques": [
            {"id": 1, "ecriture_id": 2, "section_id": 1, "taux": 100.0},
        ],
        "notesfrais": [
            {"id": 1, "titre": "Déplacement client — janvier", "user_id": "demo",
             "date": "2026-01-20", "statut": "validee", "lignes": [],
             "created_at": now},
        ],
        "sessions_nf": [
            {"id": 1, "titre": "Note de frais — janvier 2026", "user_id": "demo",
             "statut": "approuvee", "lignes": [
                 {"id": 11, "date": "2026-01-20", "nature": "Transport — km",
                  "ht": 38.50, "tva": 0.0, "ttc": 38.50, "indication": "Aller-retour Paris-Lyon",
                  "section_analytique_id": 1, "km": 460, "cv": 5},
                 {"id": 12, "date": "2026-01-21", "nature": "Panier repas",
                  "ht": 15.0, "tva": 0.0, "ttc": 15.0, "indication": "Déjeuner client",
                  "section_analytique_id": 2},
             ], "created_at": now},
        ],
        "pieces_nf": [
            {"id": 1, "session_id": 1, "ligne_id": 11, "nom": "peage-lyon.pdf",
             "type": "application/pdf", "taille": 84211, "contenu": None,
             "created_at": now},
        ],
        "config_nf": {"bareme_km_cv": {"5": 0.0837}, "forfait_panier": 15.0},
        "banque_powens": [
            {"id": "powens-config", "provider": "powens",
             "base_url": "https://demo.powens.example", "client_id": "demo",
             "client_secret": "demo", "redirect_uri": "http://localhost:5000/",
             "scope": "ais", "access_token": None,
             "comptes": [{"id": "cp-1", "label": "Compte courant — démo", "solde": 8450.25}],
             "dernier_sync": now, "updated_at": now},
            {"id": "tx-1", "compte_id": "cp-1", "date": "2026-02-28",
             "libelle": "VIREMENT CLIENT EXEMPLE SARL", "montant": -1200.0,
             "ecriture_id": 7, "updated_at": now},
            {"id": "tx-2", "compte_id": "cp-1", "date": "2026-02-10",
             "libelle": "PRELEVEMENT EDF", "montant": 86.40, "ecriture_id": None,
             "updated_at": now},
        ],
        "releve_lignes": [
            {"id": 1, "date": "2026-02-28", "libelle": "VIREMENT CLIENT EXEMPLE SARL",
             "montant": -1200.0, "compte": "411000", "ecriture_id": 7},
        ],
        "messages": [
            {"id": 1, "client_id": "default", "from_role": "client", "from_user_id": "demo",
             "body": "Bonjour, la facture F-2026-001 est réglée. Pouvez-vous valider la liasse 2026 ?",
             "doc_id": None, "ts": now, "lu": False},
            {"id": 2, "client_id": "default", "from_role": "expert", "from_user_id": None,
             "body": "Bonjour, bien reçu — je finalise la liasse et vous la soumets pour relecture.",
             "doc_id": None, "ts": now, "lu": True},
        ],
        "liasses": [
            {"id": 1, "exercice_id": 1, "type": "bilan", "statut": "brouillon",
             "genere_le": None, "contenu": None},
        ],
        "fec_imports": [],
        "releves_mensuels": [],
        "connecteurs": [],
        "cycles": [],
        "feuilles_revision": [],
        "fiches_lcb": [],
        "declarations_lcb": [],
        "immobilisations": [
            {"id": 1, "libelle": "Ordinateur portable — démo", "date_acquisition": "2025-03-01",
             "valeur_origine": 1200.0, "compte_immo": "218300", "duree_mois": 36,
             "amort_cumule": 300.0},
        ],
        "sessions_inventaire": [],
        "ecritures_inventaire": [],
        "documents": [],
        "apprentissage": [],
        "sessions_import": [],
        "theme_doc": {"couleur": "#1f6feb", "police": "helvetica"},
        "logos": [],
        "actions_proposees": [],
        "sync_log": [],
    }


def _encrypt_blob(password: str, salt_hex: str, dump: dict) -> str:
    """Reproduit la dérivation client (crypto-client.js) : PBKDF2-SHA256 100k
    itérations sur le sel (base64-décodé comme côté navigateur), puis AES-GCM ;
    blob = base64(iv 12 octets | ciphertext+tag)."""
    salt_bytes = base64.b64decode(salt_hex)
    key = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt_bytes,
                              PBKDF2_ITERATIONS, dklen=32)
    iv = os.urandom(12)
    ct = AESGCM(key).encrypt(iv, json.dumps(dump, ensure_ascii=False).encode("utf-8"), None)
    return base64.b64encode(iv + ct).decode("ascii")


def build_demo_db(data_dir: str, email: str, password: str, reset: bool = False) -> None:
    if reset and os.path.isdir(data_dir):
        for entry in os.listdir(data_dir):
            path = os.path.join(data_dir, entry)
            shutil.rmtree(path) if os.path.isdir(path) else os.remove(path)
    os.makedirs(data_dir, exist_ok=True)

    ok, err = register_user(data_dir, email, password, role="administrateur")
    if not ok and "existe déjà" not in err:
        raise SystemExit(f"création du compte démo impossible : {err}")

    cabinet = get_user_cabinet(data_dir, email)
    if not cabinet:
        raise SystemExit("cabinet de démo introuvable après inscription")
    cabinet_id = cabinet["id"]

    # Schéma de vault.db (table transmissions).
    conn = vault._conn(data_dir)
    conn.close()

    salt = get_user_salt(data_dir, email)
    blob = _encrypt_blob(password, salt, _demo_dump())
    result = vault.put_vault(data_dir, cabinet_id, "default", blob,
                             head="demo", label="base de démonstration",
                             schema_version=SCHEMA_VERSION)
    if not result.get("ok"):
        raise SystemExit(f"écriture du blob démo impossible : {result}")

    print(f"Base de démonstration prête dans {data_dir}")
    print(f"  compte : {email} / mot de passe : {'(env FLOW_DEMO_PASSWORD)' if os.environ.get('FLOW_DEMO_PASSWORD') else password}")
    print(f"  cabinet #{cabinet_id}, client 'default', schéma local v{SCHEMA_VERSION}")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", default=os.path.join(
        os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data"))
    parser.add_argument("--reset", action="store_true",
                        help="écrase le contenu existant du répertoire de données")
    parser.add_argument("--email", default=os.environ.get("FLOW_DEMO_EMAIL", "demo@flow.local"))
    parser.add_argument("--password", default=os.environ.get("FLOW_DEMO_PASSWORD", "demo-demo-demo"))
    args = parser.parse_args()
    build_demo_db(args.data_dir, args.email, args.password, reset=args.reset)


if __name__ == "__main__":
    main()
