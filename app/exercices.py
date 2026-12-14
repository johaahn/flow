"""Gestion des exercices comptables d'un client.

Règles :
- Un seul exercice par base client à la fois ; un exercice a une date de début et de fin.
- Toute écriture hors du range [date_debut, date_fin] de l'exercice actif passe en
  statut 'erreur' et bloque le traitement (les traitements ne lisent que les écritures
  'valide' de l'exercice actif).
- Clôture d'un exercice : plus aucune modification d'écriture possible (les écritures
  passent en lecture seule côté traitement). Seul l'administrateur peut ré-ouvrir.
- Nouvel exercice : créé à la suite du précédent ; les écritures d'ouverture sont
  générées automatiquement (report des soldes des comptes de bilan).
- Les liasses générées/éditées sont sauvegardées par exercice dans la table `liasses`.
"""

import sqlite3
from datetime import date, timedelta


def _exercice_actif(conn: sqlite3.Connection) -> dict | None:
    conn.row_factory = sqlite3.Row
    row = conn.execute(
        "SELECT * FROM exercices WHERE statut = 'ouvert' ORDER BY id DESC LIMIT 1"
    ).fetchone()
    return dict(row) if row else None


def list_exercices(conn: sqlite3.Connection) -> list[dict]:
    conn.row_factory = sqlite3.Row
    rows = conn.execute("SELECT * FROM exercices ORDER BY date_debut").fetchall()
    return [dict(r) for r in rows]


def creer_exercice(conn: sqlite3.Connection, date_debut: str, date_fin: str) -> tuple[bool, str, int | None]:
    """Crée un nouvel exercice. Si un exercice est ouvert, il doit être clôturé d'abord.
    Retourne (ok, erreur, exercice_id)."""
    actif = _exercice_actif(conn)
    if actif:
        return False, f"L'exercice du {actif['date_debut']} au {actif['date_fin']} est encore ouvert. Clôturez-le d'abord.", None
    try:
        date.fromisoformat(date_debut)
        date.fromisoformat(date_fin)
    except ValueError:
        return False, "Dates invalides (format AAAA-MM-JJ attendu)", None
    if date_debut > date_fin:
        return False, "La date de début doit être antérieure à la date de fin", None
    cur = conn.execute(
        "INSERT INTO exercices (date_debut, date_fin, statut) VALUES (?, ?, 'ouvert')",
        (date_debut, date_fin),
    )
    conn.commit()
    return True, "", cur.lastrowid


def creer_exercice_suivant(conn: sqlite3.Connection) -> tuple[bool, str, int | None]:
    """Crée l'exercice suivant automatiquement (lendemain de la fin du dernier exercice clôturé)
    et génère les écritures d'ouverture (à-nouveaux)."""
    conn.row_factory = sqlite3.Row
    dernier = conn.execute(
        "SELECT * FROM exercices ORDER BY date_fin DESC LIMIT 1"
    ).fetchone()
    if not dernier:
        return False, "Aucun exercice existant. Créez d'abord un exercice.", None
    if dernier["statut"] == "ouvert":
        return False, "Clôturez l'exercice en cours avant d'en créer un nouveau.", None
    d_fin = date.fromisoformat(dernier["date_fin"])
    d_debut = d_fin + timedelta(days=1)
    d_fin_new = date(d_debut.year, 12, 31) if d_debut.month != 1 or d_debut.day != 1 else date(d_debut.year + 1, d_debut.month - 1 if d_debut.month > 1 else 12, d_debut.day - 1) if False else date(d_debut.year, 12, 31)
    # Par défaut : exercice annuel calé sur l'année civile suivante si on dépasse le 31/12
    if d_debut.year != d_fin.year:
        d_fin_new = date(d_debut.year, 12, 31)
    ok, err, ex_id = creer_exercice(conn, d_debut.isoformat(), d_fin_new.isoformat())
    if not ok:
        return ok, err, ex_id
    generer_ecritures_ouverture(conn, ex_id, dernier["id"])
    return True, "", ex_id


def cloturer_exercice(conn: sqlite3.Connection, exercice_id: int) -> tuple[bool, str]:
    conn.row_factory = sqlite3.Row
    ex = conn.execute("SELECT * FROM exercices WHERE id = ?", (exercice_id,)).fetchone()
    if not ex:
        return False, "Exercice introuvable"
    if ex["statut"] == "cloture":
        return False, "Exercice déjà clôturé"
    # Vérifie qu'il n'y a pas d'écritures en erreur
    nb_err = conn.execute(
        "SELECT COUNT(*) FROM ecritures WHERE exercice_id = ? AND etat = 'erreur'",
        (exercice_id,),
    ).fetchone()[0]
    if nb_err:
        return False, f"{nb_err} écriture(s) en erreur dans cet exercice. Corrigez avant clôture."
    conn.execute(
        "UPDATE exercices SET statut = 'cloture', cloture_at = datetime('now') WHERE id = ?",
        (exercice_id,),
    )
    conn.commit()
    return True, ""


def reouvrir_exercice(conn: sqlite3.Connection, exercice_id: int) -> tuple[bool, str]:
    """Réservé à l'administrateur. Ré-ouvre un exercice clôturé."""
    conn.row_factory = sqlite3.Row
    ex = conn.execute("SELECT * FROM exercices WHERE id = ?", (exercice_id,)).fetchone()
    if not ex:
        return False, "Exercice introuvable"
    if ex["statut"] == "ouvert":
        return False, "Exercice déjà ouvert"
    # Un seul exercice ouvert à la fois
    actif = _exercice_actif(conn)
    if actif:
        return False, f"L'exercice du {actif['date_debut']} au {actif['date_fin']} est ouvert. Clôturez-le d'abord."
    conn.execute(
        "UPDATE exercices SET statut = 'ouvert', cloture_at = NULL WHERE id = ?",
        (exercice_id,),
    )
    conn.commit()
    return True, ""


def valider_date_ecriture(conn: sqlite3.Connection, date_ecriture: str, exercice_id: int | None = None) -> bool:
    """True si la date est dans le range de l'exercice actif (ou de l'exercice indiqué)."""
    if exercice_id is not None:
        conn.row_factory = sqlite3.Row
        ex = conn.execute("SELECT date_debut, date_fin FROM exercices WHERE id = ?", (exercice_id,)).fetchone()
    else:
        ex = _exercice_actif(conn)
    if not ex:
        return False
    return ex["date_debut"] <= date_ecriture <= ex["date_fin"]


def marquer_erreurs_hors_range(conn: sqlite3.Connection) -> int:
    """Marque 'erreur' les écritures hors du range de leur exercice (ou de l'actif).
    Retourne le nombre d'écritures passées en erreur."""
    actif = _exercice_actif(conn)
    if not actif:
        return 0
    cur = conn.execute(
        """UPDATE ecritures SET etat = 'erreur'
           WHERE etat != 'erreur'
             AND (exercice_id IS NULL OR exercice_id = ?)
             AND (date < ? OR date > ?)""",
        (actif["id"], actif["date_debut"], actif["date_fin"]),
    )
    conn.commit()
    return cur.rowcount


def exercice_ouvert(conn: sqlite3.Connection) -> bool:
    return _exercice_actif(conn) is not None


def exercice_cloture(conn: sqlite3.Connection, exercice_id: int | None = None) -> bool:
    conn.row_factory = sqlite3.Row
    if exercice_id is not None:
        row = conn.execute("SELECT statut FROM exercices WHERE id = ?", (exercice_id,)).fetchone()
        return bool(row and row["statut"] == "cloture")
    actif = _exercice_actif(conn)
    if actif:
        return False
    return True


def generer_ecritures_ouverture(conn: sqlite3.Connection, nouvel_exercice_id: int, ancien_exercice_id: int) -> int:
    """Génère les écritures d'ouverture (à-nouveaux) du nouvel exercice :
    report des soldes des comptes de bilan (classes 1-5) de l'ancien exercice."""
    conn.row_factory = sqlite3.Row
    ex_new = conn.execute("SELECT date_debut FROM exercices WHERE id = ?", (nouvel_exercice_id,)).fetchone()
    if not ex_new:
        return 0
    d_ouv = ex_new["date_debut"]

    # Journal AN
    j = conn.execute("SELECT id FROM journaux WHERE code = 'AN'").fetchone()
    if j:
        journal_id = j["id"]
    else:
        journal_id = conn.execute("INSERT INTO journaux (code, libelle) VALUES ('AN', 'À-nouveaux')").lastrowid

    # Soldes des comptes de bilan (classes 1 à 5) sur l'ancien exercice, écritures validées
    soldes = conn.execute(
        """SELECT e.compte_id, c.numero, SUM(e.debit - e.credit) AS solde
           FROM ecritures e JOIN comptes c ON c.id = e.compte_id
           WHERE (e.exercice_id = ? OR e.exercice_id IS NULL) AND e.etat = 'valide'
             AND substr(c.numero, 1, 1) IN ('1','2','3','4','5')
           GROUP BY e.compte_id
           HAVING ABS(SUM(e.debit - e.credit)) > 0.001""",
        (ancien_exercice_id,),
    ).fetchall()

    nb = 0
    for row in soldes:
        solde = row["solde"]
        compte_id = row["compte_id"]
        compte = conn.execute("SELECT numero, libelle FROM comptes WHERE id = ?", (compte_id,)).fetchone()
        libelle = f"Report {compte['numero']} — {compte['libelle']}"
        if solde > 0:  # solde débiteur -> débit à nouveau
            conn.execute(
                """INSERT INTO ecritures (date, journal_id, compte_id, libelle, debit, credit, etat, exercice_id)
                   VALUES (?, ?, ?, ?, ?, 0, 'valide', ?)""",
                (d_ouv, journal_id, compte_id, libelle, round(solde, 2), nouvel_exercice_id),
            )
        else:  # solde créditeur -> crédit à nouveau
            conn.execute(
                """INSERT INTO ecritures (date, journal_id, compte_id, libelle, debit, credit, etat, exercice_id)
                   VALUES (?, ?, ?, ?, 0, ?, 'valide', ?)""",
                (d_ouv, journal_id, compte_id, libelle, round(-solde, 2), nouvel_exercice_id),
            )
        nb += 1
    conn.commit()
    return nb


# --- Liasse sauvegardée par exercice ---

def sauvegarder_liasse(conn: sqlite3.Connection, exercice_id: int, type_societe: str, cerfa: str, xml: str) -> None:
    conn.execute(
        """INSERT INTO liasses (exercice_id, type_societe, cerfa, xml, updated_at)
           VALUES (?, ?, ?, ?, datetime('now'))
           ON CONFLICT(exercice_id, cerfa) DO UPDATE SET xml = excluded.xml,
               type_societe = excluded.type_societe, updated_at = datetime('now')""",
        (exercice_id, type_societe, cerfa, xml),
    )
    conn.commit()


def charger_liasse(conn: sqlite3.Connection, exercice_id: int, cerfa: str) -> str | None:
    conn.row_factory = sqlite3.Row
    row = conn.execute(
        "SELECT xml FROM liasses WHERE exercice_id = ? AND cerfa = ?",
        (exercice_id, cerfa),
    ).fetchone()
    return row["xml"] if row else None


def lister_liasses(conn: sqlite3.Connection, exercice_id: int) -> list[dict]:
    conn.row_factory = sqlite3.Row
    rows = conn.execute(
        "SELECT cerfa, type_societe, updated_at FROM liasses WHERE exercice_id = ? ORDER BY cerfa",
        (exercice_id,),
    ).fetchall()
    return [dict(r) for r in rows]
