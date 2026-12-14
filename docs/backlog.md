# Backlog — Tâches à valider puis implémenter

> Toutes les tâches ci-dessous doivent être **validées par le porteur du projet** avant développement.
> Source : comparaison spec fonctionnelle vs code actuel (`Todo.md`).

## 🔴 Bloquant

- [ ] **#4** — Backups quotidiens + copie externe second site + rétention 35j
- [ ] **#29** — Copies quotidiennes (voir #4)

## 🟠 Haute priorité

- [ ] **#1** — Argon2 (remplacer PBKDF2-SHA256)
- [ ] **#7** — 3 écrans consultation (Journal / Compte avec solde / Tous comptes)
- [ ] **#11** — Module facturation (CRUD + SuperPDP + IA locale injection factures reçues)
- [ ] **#12** — Balances client/fournisseur (grand livre auxiliaire 401/411)
- [ ] **#19** — JWT avec expiration configurable mode offline
- [ ] **#20** — Matrice de droits fine (suppression client, export FEC, etc.)
- [ ] **#26** — Snapshot avant import FEC + option "écraser" avec restauration

## 🟡 Moyenne

- [ ] **#9** — Multi-onglets navigateur (Electron ou multi-fenêtres) + mode plein écran (cacher les menus pour le listing en pleine fenêtre)
- [ ] **#15** — Acomptes IS trimestriels (échéancier + Teledec)
- [ ] **#16** — Espace expert-comptable (révision par cycle, LCB-FT, mission, bascule client)
- [ ] **#21** — Journalisation des conflits résolus dans `audit_log`
- [ ] **#22** — Recherche/filtrage liste clients + infos bancaires fiche
- [ ] **#27** — Clôture annuelle (privatisation fin d'année, archivage N-1)
- [ ] **#28** — Workflows expert-comptable (voir #16)

## 🟢 Basse (API non disponibles pour l'instant)

- [ ] **#5** — Banque open banking Bridge/Powens (DSP2, webview, virements SEPA, consentement 180j) — *en attente clés API*
- [ ] **#6** — Mode test (mocks banque/Teledec + switch `TEST_MODE`) — *en attente clés API*
- [ ] **#10** — Écran statistiques (tableau croisé mois × journaux)
- [ ] **#17** — Flux banque/fiscal en direct depuis le client — *en attente clés API*
- [ ] **#18** — Idem flux directs navigateur (fetch, privacy by design) — *en attente clés API*
- [ ] **#23** — Teledec réel (appel REST EDI-TDFC via SERES) — *en attente clés API*
- [ ] **#24** — Liens cliquables écriture → compte/journal dans la grille
- [ ] **#25** — Rapprochement bancaire auto (règles libellé → écriture auto) — *en attente clés API banque*

## ✅ Fait

- [x] **#2** — Journal d'audit immuable (EF-32 : users.db + base client v11, triggers immuables, routes + onglet IHM, 14 tests)
- [x] **#3** — Reset password (géré par l'administrateur, pas de self-service requis)
- [x] **#8** — Lettrage (EF-34 : sélection multiple, code LTR, rapprochement, délettrer admin, schéma v10, 8 tests)
- [x] **#13** — Immobilisations (EF-33 : table immos, CRUD, amortissements, onglet IHM, schéma v10, 11 tests)
- [x] **#14** — Exports XLS / FEC / ASCII (EF-31, `app/exporter.py` + 3 routes + 10 tests)
