# Todo — Écarts entre la spécification cible et l'implémentation actuelle

> **⚠️ Important** : toutes les propositions listées ci-dessous doivent être **validées par le métier / le porteur du projet avant toute implémentation**. Ce document est une liste de propositions, pas un ordre de travail. Chaque item nécessite une décision explicite (fait / pas fait / priorité / responsable) avant développement.

Date de rédaction : 2026-12-14
Source : comparaison entre la spécification fonctionnelle fournie et le code du dépôt `johaahn/flow`.

---

## ❌ Non conformes (fonctionnalités absentes)

| # | Section | Ce qui manque | Ce qu'il faut faire | Apport réel | Statut validation |
|---|---------|---------------|---------------------|-------------|-------------------|
| 1 | 2. Auth — Hachage | PBKDF2-SHA256 au lieu d'Argon2 | Remplacer `hash_password()` dans `app/auth.py` par Argon2 (`argon2-cffi`) | ✅ Oui : Argon2 résistant aux attaques GPU/ASIC, recommandé OWASP | ☐ À valider |
| 2 | 2. Auth — Journal d'audit | Pas de table append-only (qui/quoi/quand/quel client) | Créer table `audit_log` + insertions dans chaque route sensible | ✅ Oui : obligation légale (art. L123-12, RGPD), traçabilité contrôle fiscal | ☐ À valider |
| 3 | 2. Auth — Reset password | Aucune route | Géré par l'administrateur (pas de self-service) | ✅ Fait (hors périmètre) | ✅ Fait |
| 4 | 3.2 — Backups | Pas de copie quotidienne ni externe | Cron APScheduler + SFTP second site + rétention 35j + table `backups` | ✅ Oui : critique, perte de données = perte de comptabilité légale | ☐ À valider |
| 5 | 6.1 — Banque open banking | Aucun appel Bridge/Powens, pas de DSP2 | Module JS client : webview DSP2, virements SEPA, consentement 180j, synchro auto | ✅ Oui : différenciant majeur, cœur du relevé bancaire automatique | ☐ À valider |
| 6 | 6.3 — Mode test | Pas de mocks banque/Teledec | Endpoints `/api/test/*` + switch `TEST_MODE` client + isolation test/prod | ✅ Oui : Teledec sans sandbox public, mock obligatoire pour tester | ☐ À valider |
| 7 | 7 — 3 écrans consultation | Un seul écran liste filtrable | Vues dédiées Journal / Compte (solde à date, mouvementé, PJ) / Tous les comptes | ✅ Oui : productivité quotidienne du comptable | ☐ À valider |
| 8 | 7 — Lettrage | Aucun | Sélection multiple + rapprochement auto + validation manuelle + état "lettré" | ✅ Oui : indispensable, suivi créances/dettes | ☐ À valider |
| 9 | 7 — Multi-onglets + plein écran | Onglet unique | Multi-onglets navigateur (Electron ou multi-fenêtres) + bouton cacher les menus pour listing pleine fenêtre | ⚠️ Confort : utile pour la comparaison visuelle de 2 comptes | ☐ À valider |
| 10 | 7 — Statistiques | Pas de tableau croisé mois × journaux | Écran dédié `GROUP BY month, journal` | ⚠️ Nice-to-have : calculable ailleurs | ☐ À valider |
| 11 | 9 — Facturation | Pas de module | CRUD factures + SuperPDP + injection factures reçues IA locale (ONNX/TF.js) | ✅ Oui : différenciant fort, obligation e-invoicing | ☐ À valider |
| 12 | 10 — Balances client/fournisseur | Pas de grand livre auxiliaire | Vues dédiées comptes 401/411 | ✅ Oui : suivi légal des créances/dettes | ☐ À valider |
| 13 | 11 — Immobilisations | Pas de module | Table `immobilisations`, amortissements, TVS, transfert N/N+1 | ⚠️ Utile si clients avec actifs ; moins prioritaire si cible TPE | ☐ À valider |
| 14 | 12 — Export XLS/FEC/ASCII | Seulement import FEC | ~~Génération XLS, export FEC, export ASCII~~ | ✅ Fait (EF-31) : `app/exporter.py` + 3 routes + tests | ✅ Fait |
| 15 | 13 — Acomptes IS trimestriels | Calcul IS annuel seul | Échéancier 15/04, 15/07, 15/10, 15/12 + transmission Teledec | ⚠️ Utile si sociétés à l'IS ; calculable manuellement sinon | ☐ À valider |
| 16 | 14 — Espace expert-comptable | Juste le rôle | Révision par cycle, LCB-FT, acceptation mission, contrôle qualité, bascule client | ✅ Oui : différenciant B2B, outils de travail du cabinet | ☐ À valider |
| 17 | 15 — Flux directs client | Teledec stub côté serveur | Appel REST Teledec en fetch JS depuis le navigateur | ✅ Oui : privacy by design, serveur ne voit pas les données fiscales | ☐ À valider |

---

## ⚠️ Partiels (fonctionnalités existantes à compléter)

| # | Section | Ce qui existe | Ce qui manque | Ce qu'il faut faire | Apport réel | Statut validation |
|---|---------|---------------|---------------|---------------------|-------------|-------------------|
| 18 | 1 — Flux directs client | Serveur = stockage OK | Flux banque/fiscal passent encore par le serveur | Fetch directs depuis le navigateur | ✅ Oui : même raison que #17 | ☐ À valider |
| 19 | 2 — Sessions token | Session cookie Flask | Pas de JWT avec expiration configurable hors ligne | JWT signé + expiration glissante mode offline | ✅ Oui : rester connecté hors ligne sans dépendre du serveur | ☐ À valider |
| 20 | 2 — Matrice de droits | 3 rôles (admin/expert/comptable) | Pas de droits fins (suppression client, export FEC) | Table `permissions` + décorateurs par route | ✅ Oui : sécurité granulaire, évite fuites/suppressions | ☐ À valider |
| 21 | 3.3 — Conflits | LWW par timestamp serveur | Conflits résolus non journalisés | Log dans `audit_log` | ⚠️ Traçabilité : utile en cas de litige | ☐ À valider |
| 22 | 4 — Gestion clients | Liste + modif infos légales | Pas de recherche/filtrage, pas d'infos bancaires fiche | Barre de recherche + champs IBAN/banque | ⚠️ Confort admin | ☐ À valider |
| 23 | 6.2 — Teledec réel | Stub `teledec.py` | Pas d'implémentation réelle | Appel REST EDI-TDFC via SERES depuis le client | ✅ Oui : bloquant, pas de télédéclaration sans ça | ☐ À valider |
| 24 | 7 — Liens écriture→compte/journal | Édition inline OK | Liens cliquables absents | Liens dans la grille | 🟢 Confort navigation | ☐ À valider |
| 25 | 8 — Rapprochement auto | OCR PDF → proposition manuelle | Pas de génération auto, pas de resynchro 7j/1mois, pas DSP2 180j | Règles libellé → écriture auto + synchro agrégateur | ✅ Oui : gain de temps majeur sur la saisie banque | ☐ À valider |
| 26 | 12 — Import FEC | Import idempotent OK | N'écrase pas l'exercice, pas de snapshot restauration | Snapshot exercice avant import + option "écraser" | ✅ Oui : sécurité, protection erreur humaine | ☐ À valider |
| 27 | 13 — Clôture annuelle | Édition CERFA OK | Pas de privatisation fin d'année, pas de gestion N-1 | Workflow clôture + archivage N-1 | ⚠️ Processus annuel, faisable manuellement | ☐ À valider |
| 28 | 14 — Expert-comptable | Rôle + liste clients | Pas de révision, LCB-FT, mission, bascule | Module workflows dédié | ✅ Oui : voir #16 | ☐ À valider |
| 29 | 15 — Copies | Aucune | Pas de copie quotidienne | Voir #4 | ✅ Oui : même apport critique | ☐ À valider |

---

## 🎯 Synthèse par valeur ajoutée

| Catégorie | Items | Pourquoi |
|-----------|-------|----------|
| **Vrai apport (différenciant ou légal)** | #2, #4, #5, #8, #11, #12, #14, #16, #17, #18, #19, #20, #23, #25, #26, #29 | Obligations légales, différenciation métier, sécurité, productivité |
| **Confort / nice-to-have** | #3, #9, #10, #13, #15, #21, #22, #24, #27, #28 | Utiles mais contournables ou faisables manuellement |

---

## Prochaines étapes

1. Faire valider chaque ligne par le porteur du projet (colonne « Statut validation »)
2. Prioriser les items validés (🔴 bloquant → 🟢 basse)
3. Créer les tickets/issues correspondants
4. Implémenter uniquement les items validés et priorisés
