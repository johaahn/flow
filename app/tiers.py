"""Module dédié aux tiers (fournisseurs, clients, salariés, actionnaires) :
CRUD, recherche par nom normalisé, solde et nombre d'écritures (EF-33)."""

import re
import sqlite3

from app.releve import label_norm

TYPES_TIERS = ("fournisseur", "client", "salarie", "actionnaire")

ETATS_COMPTABLES = ("brouillon", "valide")


def siret_norm(siret: str | None) -> str:
    return re.sub(r"\D", "", siret or "")


def creer_tiers(
    conn: sqlite3.Connection,
    type_tiers: str,
    nom: str,
    siret: str | None = None,
    compte_aux: str | None = None,
) -> tuple[int | None, str | None, bool]:
    """Crée un tiers ; anti-doublon sur (nom_norm, type) -> renvoie l'existant.

    Retourne (tiers_id, erreur, created).
    """
    if type_tiers not in TYPES_TIERS:
        return None, f"type invalide : {type_tiers}", False
    nom = (nom or "").strip()
    if not nom:
        return None, "nom vide", False
    norm = label_norm(nom)
    row = conn.execute(
        "SELECT id FROM tiers WHERE nom_norm = ? AND type = ?", (norm, type_tiers)
    ).fetchone()
    if row:
        return row[0], None, False
    cur = conn.execute(
        "INSERT INTO tiers (type, nom, nom_norm, siret, compte_aux) VALUES (?, ?, ?, ?, ?)",
        (type_tiers, nom, norm, siret_norm(siret) or None, compte_aux),
    )
    return cur.lastrowid, None, True


def modifier_tiers(
    conn: sqlite3.Connection,
    tiers_id: int,
    nom: str | None = None,
    siret: str | None = None,
    compte_aux: str | None = None,
) -> str | None:
    row = conn.execute("SELECT id, type FROM tiers WHERE id = ?", (tiers_id,)).fetchone()
    if not row:
        return "tiers introuvable"
    if nom is not None:
        nom = nom.strip()
        if not nom:
            return "nom vide"
        conn.execute(
            "UPDATE tiers SET nom = ?, nom_norm = ? WHERE id = ?",
            (nom, label_norm(nom), tiers_id),
        )
    if siret is not None:
        conn.execute(
            "UPDATE tiers SET siret = ? WHERE id = ?", (siret_norm(siret) or None, tiers_id)
        )
    if compte_aux is not None:
        conn.execute(
            "UPDATE tiers SET compte_aux = ? WHERE id = ?", (compte_aux, tiers_id)
        )
    return None


def supprimer_tiers(conn: sqlite3.Connection, tiers_id: int) -> str | None:
    """Suppression refusée si des écritures ou des lignes de relevé y sont rattachées."""
    if not conn.execute("SELECT id FROM tiers WHERE id = ?", (tiers_id,)).fetchone():
        return "tiers introuvable"
    ref_ecr = conn.execute(
        "SELECT COUNT(*) FROM ecritures WHERE tiers_id = ?", (tiers_id,)
    ).fetchone()[0]
    ref_lgn = conn.execute(
        "SELECT COUNT(*) FROM releve_lignes WHERE tiers_id = ?", (tiers_id,)
    ).fetchone()[0]
    if ref_ecr or ref_lgn:
        return "tiers référencé par des écritures ou des lignes de relevé"
    conn.execute("DELETE FROM tiers WHERE id = ?", (tiers_id,))
    return None


def rechercher_tiers(
    conn: sqlite3.Connection, q: str, type_tiers: str | None = None
) -> list[dict]:
    norm = label_norm(q)
    if not norm:
        return []
    sql = "SELECT id, type, nom, siret, compte_aux FROM tiers WHERE nom_norm LIKE ?"
    params: list = [f"%{norm}%"]
    if type_tiers:
        sql += " AND type = ?"
        params.append(type_tiers)
    sql += " ORDER BY nom"
    return [
        dict(zip(("id", "type", "nom", "siret", "compte_aux"), r))
        for r in conn.execute(sql, params).fetchall()
    ]


def solde_tiers(conn: sqlite3.Connection, tiers_id: int) -> float:
    """Solde = somme débit − crédit des écritures comptables du tiers (brouillon/validé)."""
    row = conn.execute(
        """SELECT COALESCE(SUM(debit - credit), 0) FROM ecritures
           WHERE tiers_id = ? AND etat IN ('brouillon', 'valide')""",
        (tiers_id,),
    ).fetchone()
    return row[0]


def lister_tiers(conn: sqlite3.Connection, type_tiers: str) -> list[dict]:
    """Liste les tiers d'un type avec compte, nom, solde et nombre d'écritures (V-TRS-1)."""
    if type_tiers not in TYPES_TIERS:
        return []
    rows = conn.execute(
        "SELECT id, type, nom, siret, compte_aux FROM tiers WHERE type = ? ORDER BY nom",
        (type_tiers,),
    ).fetchall()
    out = []
    for tiers_id, ttype, nom, siret, compte_aux in rows:
        nb = conn.execute(
            """SELECT COUNT(*) FROM ecritures
               WHERE tiers_id = ? AND etat IN ('brouillon', 'valide')""",
            (tiers_id,),
        ).fetchone()[0]
        out.append(
            {
                "id": tiers_id,
                "type": ttype,
                "nom": nom,
                "siret": siret,
                "compte_aux": compte_aux,
                "solde": solde_tiers(conn, tiers_id),
                "nb_ecritures": nb,
            }
        )
    return out
