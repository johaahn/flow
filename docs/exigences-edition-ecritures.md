# Document d'exigences — Édition des écritures (Flow)

- **Statut** : amorcé (v0.1) — document vivant, à mettre à jour à chaque évolution du projet
- **Date de création** : 2026-12-13
- **Périmètre** : onglet « Écritures » de l'interface web (édition, multi-fenêtres, filtres, recherche progressive)

## Historique des versions

| Version | Date | Auteur | Changements |
|---|---|---|---|
| 0.1 | 2026-12-13 | Flow | Amorce : périmètre, EF-1 à EF-5, règles de gestion, critères d'acceptation |
| 0.2 | 2026-12-13 | Flow | Détail de EF-5 : règles de matching, tri, clavier, composant, critères d'acceptation |
| 0.3 | 2026-12-13 | Flow | Ajout EF-6 (CRUD comptes), EF-7 (onglet exercices avec bornes de dates), EF-8 (état brouillon/validé/erreur), EF-9 (grille éditable + navigation clavier) |
| 0.4 | 2026-12-13 | Flow | Ajout EF-10 : versionnage du schéma des bases client, négociation synchrone client/serveur, refus des incréments d'ancienne version, règles de migration des nouveaux champs |
| 0.5 | 2026-12-13 | Flow | Ajout EF-11 : rôles utilisateurs (administrateur, expert-comptable, comptable) et droits d'accès associés |
| 0.6 | 2026-12-13 | Flow | Ajout EF-12 : exigences de chaque visualisation et du menu de navigation entre les vues |
| 0.7 | 2026-12-13 | Flow | Restructuration : une section par visualisation, exigences uniques (V-xxx) avec critère de vérification pour chacune |
| 0.8 | 2026-12-13 | Flow | Ajout EF-13 : vue « Traitement » avec sous-sections Bilan (grand livre, compte de résultat, plaquette en XML/PDF), IS et TVA |
| 0.9 | 2026-12-13 | Flow | EF-13 éclatée en fichiers fils d'exigences par document (docs/traitements/) avec références officielles gouvernementales |
| 1.0 | 2026-12-13 | Flow | Ajout EF-14 : vue dédiée « Cerfa & EDI » accessible depuis la vue Traitement ; modules Python dédiés (liasse, IS, TVA) ; génération des cerfa et transmission EDI |
| 1.1 | 2026-12-13 | Flow | EF-14 : la transmission EDI se fera via Teledec (partenaire EDI agréé) ; API fournie ultérieurement, module client dédié app/teledec.py |
| 1.2 | 2026-12-13 | Flow | Ajout EF-15 : gestion de thème (clair/sombre), contraste conforme WCAG 2.2 / RGAA, persistance du choix |
| 1.3 | 2026-12-13 | Flow | Ajout EF-16 : tout champ/bouton/sélecteur de l'IHM a un id unique et fait l'objet d'un test unitaire (méta-test de couverture) |
| 1.4 | 2026-12-13 | Flow | Ajout EF-17 : section Banque dans Traitement (import API à définir / OCR de PDF du partage Google Drive, conversion en brouillons par apprentissage) |
| 1.5 | 2026-12-13 | Flow | Ajout EF-18 : le protocole de stockage = protocole client/serveur — liste d'actions datées sur les écritures, hash chaîné par action (style git), sync bidirectionnel par pull, règles de merge simples |
| 1.6 | 2026-12-13 | Flow | EF-17 revu : plus de Drive — vue de transformation de PDF uploadés (multi-fichiers, drag & drop) en liste d'écritures à valider par l'opérateur avant insertion compta |
| 1.7 | 2026-12-13 | Flow | EF-17 : moteur OCR hors ligne PaddleOCR (self-hosted, optionnel) en fallback des PDF scannés ; couche texte prioritaire |
| 1.8 | 2026-12-13 | Flow | EF-17 : post-traitement LLM optionnel après OCR (regex d'abord, LLM en raffinage si parsing insuffisant) |
| 1.9 | 2026-12-13 | Flow | EF-17 : LLM 100 % hors ligne — poids téléchargés une fois via huggingface_hub (repo HF) puis cache local, inférence via llama.cpp embarqué |
| 2.0 | 2026-12-13 | Flow | Ajout EF-19 : sous-section Documents dans Traitement — dépose multi-documents (drag & drop / multi-fichiers / répertoire), pipeline OCR -> LLM avec tools (ocr, proposer_compte depuis l'apprentissage) -> brouillons à valider |
| 2.1 | 2026-12-13 | Flow | Ajout EF-20 : champ lien document/écriture (table documents + ecritures.document_id) ; la validation renvoie tous les éléments du même fournisseur et l'écriture liée (recherche serveur), à défaut le LLM interprète la facture |
| 2.2 | 2026-12-13 | Flow | Ajout EF-21 : pièce jointe enrichie par écriture — piece_ref = nom de fichier, PDF réduit NB taille écran, JSON OCR, hash SHA-256 ; rejet duplicata (hash) et flag doublon (date+montant+fournisseur) |
| 2.3 | 2026-12-13 | Flow | Ajout EF-22 : tableau des propositions — colonne état (doublon/duplicata/erroné/brouillon/valide), lien PJ transformée, bouton validé/brouillon, combo type de document pour le LLM ; un document peut générer plusieurs écritures |
| 2.4 | 2026-12-13 | Flow | Correction EF-21/EF-22 : le duplicata n'est plus un rejet HTTP 409 mais une réponse 200 avec `duplicata: true`, statut `duplicata`, aucune écriture créée |
| 2.5 | 2026-12-13 | Flow | Ajout EF-23 : interface MCP de contrôle de l'application par un LLM externe (saisie/vérification/traitement de toutes les fonctions, mêmes contrôles d'accès et pipeline d'idempotence) |
| 2.6 | 2026-12-13 | Flow | Ajout EF-24 : architecture cible — app locale Electron, serveur réduit (connexion/sync/backup/mise à jour/EDI), MCP en HTTP local, chiffrement AES des commits côté serveur (hash en clair), clé admin associée à l'URL ; stratégie de test figée dans docs/strategie-tests.md |
| 2.7 | 2026-12-13 | Flow | EF-24 implémentation démarrée : socle Electron (electron/main.js, ui-server local, store local avec sync_log hashé + clés d'idempotence persistantes), serveur MCP HTTP 127.0.0.1 (electron/mcp-server.js, 11 outils, contrôle par rôle) ; 12 nouveaux tests vitest (mcp-server.test.js) |
| 2.8 | 2026-12-13 | Flow | EF-24 V-ARC-6 : UI web Flask et UI Electron en parallèle, mêmes templates/statiques sans divergence (règle des 2 variables Jinja) |
| 2.9 | 2026-12-13 | Flow | EF-24 V-ARC-7 : débogage du Python embarqué dans Electron (hors Electron, logs sous-processus FLOW_LOG, --inspect main process, MCP testable en HTTP local, mode FLOW_DEBUG=1) |
| 2.10 | 2026-12-13 | Flow | Ajout EF-25 : poids LLM/OCR téléchargés à la 1re exécution, état d'avancement exposé (GET /api/models) et visible dans l'IHM (panneau Modèles avec barre de progression) |
| 2.11 | 2026-12-13 | Flow | Corrections de cohérence : V-MCP-6 aligné sur V-ARC-2 (HTTP local, plus de stdio), V-ARC-3 chiffres de tests à jour, V-ARC-1 précise « hors ligne après 1er téléchargement des poids (EF-25) », précision chiffrement (base serveur jamais en clair) |
| 2.12 | 2026-12-13 | Flow | Implémentation : V-ARC-4 chiffrement AES-GCM des commits (app/crypto.py, clé admin + URL, hash en clair, schéma v8) ; V-ARC-7 mode FLOW_DEBUG=1 + spawn journalisé du sous-processus Python dans electron/main.js ; EF-25 déjà livré (téléchargement poids + UI) |
| 2.13 | 2026-12-13 | Flow | Ajout EF-26 : base utilisateurs = base client chiffrée (même clé AES côté client, jamais au serveur) + identification par flow_api_key (fichier JSON serveur api_key -> features métier) |
| 2.14 | 2026-12-13 | Flow | Ajout EF-27 : modèle de données clarifié (users -> clients -> écritures) + outils d'analyse serveur /api/admin/analyze (admin) avec clé fournie en variable d'environnement FLOW_ANALYZE_KEY, jamais persistée |
| 2.15 | 2026-12-13 | Flow | EF-27 corrigé : l'analyse est un script autonome (tools/analyze.py) à côté du serveur, pas une API ; clé en variable FLOW_ANALYZE_KEY, jamais persistée |
| 2.16 | 2026-12-13 | Flow | Ajout EF-28 : notification quasi temps réel entre postes — flux SSE GET /api/sync/events?since=<head> (hash uniquement), pull+merge auto à réception, repli polling <= 5 s |
| 2.17 | 2026-12-13 | Flow | Ajout EF-30 : liasse fiscale éditable par type de société (SCI_IR/SCI_IS/SAS_IS) avec n° de cases, sauvegardée par exercice ; conversion PDF→XML ; gestion des exercices (un seul ouvert, clôture/réouverture admin, écritures d'ouverture) ; schéma v9 |
| 2.17 | 2026-12-13 | Flow | Ajout EF-29 : visualisation connexion (conn-status) + nb d'opérations en attente de synchro (sync-status) ; EF-26/27/28 implémentés (api_key, tools/analyze.py, SSE /api/sync/events) |
| 2.18 | 2026-12-14 | Flow | Ajout EF-31 : ergonomie générale de l'IHM (confirmations de suppression, états vides, compteur de résultats, formatage fr-FR, navigation clavier des onglets + raccourcis Ctrl+1..9, lien d'évitement, export CSV de la vue filtrée, états de chargement) |
| 2.19 | 2026-12-14 | Flow | EF-31 (suite, structurel) livrée : tri cliquable des colonnes (aria-sort), pagination 100/page de la liste des écritures, annulation Ctrl+Z applicative sur les écritures (pile d'annulation + blocs de changement inverses idempotents), formulaire de saisie en grille compacte, badges d'en-tête regroupés |
| 2.20 | 2026-12-14 | Flow | EF-31 : annulation Ctrl+Z étendue à toutes les vues (écritures, comptes, exercices — grilles et formulaires) ; CI GitHub Actions à la racine (`.github/workflows/tests.yml` : pytest backend + Vitest + Playwright) ; devDependencies déclarées dans `ai-ui-tests/package.json` |
| 2.30 | 2026-12-15 | Flow | Ajout EF-41 : TVA intracommunautaire — détection contrepartie UE (n° TVA/code pays), autoliquidation achat UE (44552 débit / 4452 crédit, fournisseur soldé au HT), flag `intracom`, agrégation TVA (tva_due_intracom, TVA à payer = collectée + due intracom − déductible) (V-INTRA-1/2) |
| 2.102 | 2026-12-21 | Flow | Ajout EF-42 : lettrage banque↔facture bidirectionnel, porté par les écritures (`lettre_avec`/`lettre_montant`/`lettre_statut` sur lignes/écritures, pas de store dédié) — listing de lettrage dédié sous les lignes proposées, priorité « référence » (libellé bancaire contenant la réf. facture), validation en deux temps : écriture validée d'abord, lettrage validé ensuite (V-LET-1…4) |
| 2.29 | 2026-12-15 | Flow | Pipeline d'import unique `app/static/js/import-pipeline.js` (Banque PDF, Facture-X XML/PDF, Notes de frais, SuperPDP) : document toujours attaché (`documents` + `document_id` sur lignes -> écriture, lien PJ) ; niveaux d'affectation précisés : facture/note de frais = GROUPE (document), relevé bancaire = LIGNE du relevé (V-PIPE-1) |
| 2.28 | 2026-12-15 | Flow | Précision EF-39 (read-only SuperPDP) : Flow ne pousse AUCUN statut vers la plateforme ; en revanche la compta s'adapte aux changements lus — facture refusée/rejetée (fr:210/fr:213) → lignes du groupe en statut 'erreur' + écritures du groupe en etat='erreur' (hors traitements, EF-30), fr:212 payée → affiché seulement (V-PDP-2) |
| 2.27 | 2026-12-15 | Flow | Ajout EF-39 : statut SuperPDP des factures importées — `statut_pdp` stocké à l'import (champ `status` de la facture), colonne « Statut PDP » dans les grilles de lignes, bouton « Rafraîchir les statuts PDP » (`GET /v1.beta/invoices/{id}`) ; changement d'état local d'une ligne déjà importée = colonne « État » éditable, ou « ↺ » si duplicata (V-PDP-1) |
| 2.26 | 2026-12-15 | Flow | Ajout EF-38 : bouton « ↺ Régénérer » sur un groupe de lignes — après suppression des écritures du groupe (via le lien « Écritures »), les lignes sont régénérées depuis le `donnees_json` source (même pipeline `lignesDepuisFactureJson`) et remises à « proposé » ; si des écritures existent encore, la régénération est refusée avec message (V-REG-1) |
| 2.25 | 2026-12-15 | Flow | Lien facture validée -> vue Écritures filtrée/surlignée sur le groupe (édition/suppression post-validation) : colonne « Écritures » dans les grilles de lignes, filtre `groupe_id` + classe `ecriture-liee` dans la vue Écritures, helper `ecrituresDuGroupe` (V-LIEN-2) |
| 2.24 | 2026-12-15 | Flow | Ajout EF-36 : sous-section « Notes de frais » (PDF salarié/gérant/associé, drop répertoire/multifichier, OCR/LLM serveur, charge 6xx + TVA 4456 au débit, remboursement 421/455 au crédit) ; correction comptable : une facture = UNE écriture (ecriture_num + journal AC/VE/OD/BQ partagés par le groupe) — V-NF-1…V-NF-4 |
| 2.23 | 2026-12-15 | Flow | Ajout EF-35 : sous-section « Facture-X » dans Traitement — insertion de factures XML (Factur-X/UBL/CII, parsé localement, découpé HT+TVA+tiers) ou PDF (bouton « OCR/LLM serveur », proxy zéro rétention `/api/banque/ocr`) ; lignes non validées surlignées en rouge (V-FX-1…V-FX-5) |
| 2.22 | 2026-12-15 | Flow | Ajout EF-34 : connecteur SuperPDP (PA agréée) 100 % côté client — récupération des factures d'achat (inbound) et de vente (outbound) via l'API SuperPDP appelée directement par le navigateur ; credentials stockés en local (store `connecteurs` IndexedDB, chiffrés dans le blob de synchro) ; onglet « SuperPDP » dans Traitement |
| 2.21 | 2026-12-15 | Flow | Ajout EF-32 (sessions d'import + relevés mensuels, doc fils `docs/traitements/imports.md`, IMP-1…IMP-11 : 4 types de documents, récupération PDF ou numérique, apprentissage compte+tiers 2D depuis le JSON d'entrée, correction opérateur réinjectée) et EF-33 (vue « Tiers » : sous-sections Fournisseurs/Clients/Salariés/Actionnaires, solde + nb écritures, navigation vers la vue Écritures filtrée, V-TRS-1…V-TRS-7) ; 100 % côté client (IndexedDB) : schéma local v10, stores `tiers`/`sessions_import`/`releves_mensuels`, champs `ecritures.tiers_id`, `releve_lignes.*`, `apprentissage.tiers_id`, modules JS `tiers.js`/`imports.js` |
| 2.30 | 2026-12-16 | Flow | Ajout EF-41 : gestion des devises étrangères (doc fils `docs/traitements/devises.md`, DEV-1…DEV-8) — conversion EUR au taux de la date d'opération, écarts de change clôture (476/477) et règlement (666/767), champs Montantdevise/Idevise dans le FEC ; 100 % côté client : store `taux_change`, champs `devise`/`montant_devise`/`taux_change` sur `ecritures` et `releve_lignes` |
| 2.31 | 2026-12-16 | Flow | Ajout **EF-43** : matching flou par tokens pour l'apprentissage libellé → compte (remplace le repli sous-chaîne) ; **EF-44** : proposition de compte à la demande par chaîne LLM externe (tool-calling sur le MCP local, mode mock `FLOW_LLM_MOCK=1`) ; EF-5 étendu à tous les champs à liste préétablie/expert (`enhanceSelect`) |
| 2.32 | 2026-12-16 | Flow | CI : le job `ui` installe désormais Python + `requirements.txt` avant les tests e2e (flask manquait) ; tests Electron exécutés via `node --test` ; stratégie de test mise à jour dans `docs/strategie-tests.md` |
| 2.33 | 2026-12-16 | Flow | Ajout **EF-45** : espace expert-comptable (doc fils `docs/traitements/espace-expert-comptable.md`, EEC-1…EEC-17) — révision par cycle, feuille de travail LCB-FT (NPLAB), acceptation/maintien de mission, contrôle qualité (NPMQ), bascule client (art. 163 code de déontologie) ; 100 % côté client (IndexedDB, schéma local v11) |
| 2.34 | 2026-12-16 | Flow | EF-45 v0.2 : chaque exigence EEC détaillée en « travail sur le logiciel » (vues, stores, traitements, tests) avec séparation explicite « hors logiciel » (devoirs de l'expert-comptable non implémentés) ; EEC-16 recentrée sur le journal des bascules + checklist + modèle de courrier (la procédure art. 163 elle-même reste hors logiciel) |
| 2.35 | 2026-12-16 | Flow | EF-45 v0.3 : le doc fils est désormais une **spec logicielle pure** — toutes les sections « hors logiciel » supprimées des EEC-1…EEC-17 ; périmètre réaffirmé : spec du logiciel de l'expert-comptable, pas de son travail |
| 2.36 | 2026-12-16 | Flow | EF-45 v0.4 : EEC-4 complétée — vue dédiée par cycle avec onglet « Comptes du cycle » (solde, nb écritures, feuilles de révision liées, navigation vers Écritures filtrées) |
| 2.37 | 2026-12-16 | Flow | EF-45 v0.5 : **EEC-4 à EEC-9 implémentées** côté client — module `app/static/js/expert.js` (cycles + instanciation + comptes du cycle, feuilles de révision avec visa, verrouillage/réouverture de cycle, fiches LCB-FT avec classification de risque, journal déclarations, indicateurs NPLAB) ; schéma local v11 (DB v7, 4 nouveaux stores) ; 16 tests Vitest `expert.test.js` (203/203 OK) ; EEC-1..3 et EEC-10..17 en standby |
| 2.38 | 2026-12-16 | Flow | EF-45 : grosse passe de tests e2e Playwright `us-expert-comptable.spec.ts` — 26 tests EC-01..EC-26 (parcours expert-comptable complet : société/exercices allongé ou < 1 an, tenue, TVA, IS, liasse, révision par cycle, LCB-FT, clôture/ouverture, factures achat/vente, note de frais, lettrage, filtres, édition/suppression d'écriture, période/hors période) ; 26/26 OK, benchmark ≈ 330 ms/test en moyenne |
| 2.39 | 2026-12-16 | Flow | EF-45 : +3 tests e2e sur le vrai FEC `tests/data/123456789FEC20500930.txt` — EC-27 (import FEC 2022 + soldes de chaque compte vérifiés via le grand livre XML de la vue Bilan), EC-28 (import FEC + facture achat + relevé + lettrage soldé + liasse), EC-29 (import FEC + contrôle cycle par cycle : 8 cycles instanciés/vus/verrouillés) ; 29/29 e2e OK |
| 2.40 | 2026-12-16 | Flow | Ajout **EF-46** : IHM fluide — handle IndexedDB mis en cache (`db-local.js`), `putMany` + `yieldUi`, import FEC par batchs de 500 avec vraie barre de progression (`#fec-progress` + label %/lignes), spinner animé `button.busy` sur `withBusy`, mémoïsation des traitements (CR/TVA/grand livre/bilan) keyed sur `state.dataVersion` ; tests : 3 Vitest `fec-import.test.js` + e2e EC-30 ; 206/206 unit, 40/41 e2e (us-filtres préexistant) |
| 2.44 | 2026-12-17 | Flow | Ajout **EF-48** : affichage des montants conforme aux normes françaises — virgule décimale + espace fine insécable de milliers (Intl fr-FR), € après le montant précédé d'une espace insécable U+00A0 (JO 23/12/1975), montants négatifs entre parenthèses (convention comptable, autorisée par l'ANC règlement 2022-06 art. 831-2) dans `fmtMontantEur` ; test e2e EC-37 ; 217/217 unit, 47/48 e2e |
| 2.43 | 2026-12-16 | Flow | EF-47 exhaustif : +tests synchro/conflit — EC-34 double saisie concurrente (convergence), EC-35 session verrouillée au rechargement (overlay, 0 ligne, restauration au déverrouillage), EC-36 conflit delete-vs-update (convergence) ; unit : `sync.test.js` (session verrouillée, 409, ok, erreur réseau) + `changeblocks.test.js` (replay insert/update/delete) ; fix serveur : `connect()` sqlite timeout 30s + WAL + busy_timeout, schéma vault uniquement à la création (supprime les « database is locked » en multi-postes) ; 19/19 pytest, 217/217 unit, 46/47 e2e (us-filtres préexistant) |
| 2.42 | 2026-12-16 | Flow | EF-47 : +2 tests e2e de synchro/conflit — EC-32 (hors ligne : file d'attente puis synchro au retour en ligne, blob chiffré non lisible) et EC-33 (conflit 409 entre deux postes : push->pull->replay->push, convergence des deux côtés) ; EC-27 fiabilisé (attente état chargé avant export grand livre) ; 211/211 unit, 43/44 e2e (us-filtres préexistant) |
| 2.41 | 2026-12-16 | Flow | Ajout **EF-47** : badge « serveur en avance / à jour » (`#sync-ahead`) à côté du statut de synchro + progress de fusion (`#sync-progress`) ; planification des fusions dans `mergeplan.js` : auto à l'authentification, manuel via « Synchroniser », et auto quand l'opérateur « donne la main » (submit, clic onglet, 3 s d'inactivité) — jamais pendant un travail en cours (compteur `busyCount` : withBusy, formulaires dirty, édition de cellule, `asWork` sur tous les handlers de grille) ; conflit 409 : push → pull → réapplication des change_blocks → re-push ; polling 5 s toujours actif en filet de sécurité du SSE ; tests : 5 Vitest `mergeplan.test.js` + e2e EC-31 ; 211/211 unit, 41/42 e2e |
| 2.44 | 2026-12-17 | Flow | Ajout **EF-48** : modèle multi-cabinets — le serveur gère plusieurs cabinets ; chaque cabinet possède plusieurs clients et plusieurs utilisateurs de différents types ; le token d'identification regroupe cabinet + utilisateur (pas d'identifiant par client) ; seuls les utilisateurs d'un cabinet accèdent aux clients de ce cabinet ; création/modification des clients selon le type d'utilisateur ; bascule de client dans l'IHM sans quitter la session |
| 2.45 | 2026-12-17 | Flow | EF-48 V-CAB-7 précisée : la base serveur, bien que chiffrée, est **par cabinet et par client** — un fichier dédié par client de chaque cabinet (ex. `data/<cabinet_id>/clients/<client_id>.blob`), jamais de fichier mutualisé entre clients |
| 2.46 | 2026-12-17 | Flow | **EF-48 implémenté** (V-CAB-1…8) : tables `cabinets`/`clients` + `cabinet_id` sur users (`app/auth.py`) ; token session = (cabinet, user), scoping serveur systématique ; vault **un fichier par client et par cabinet** `data/cabinets/<cab>/clients/<client>/vault.json` + `history/` (`app/vault.py`) ; API `GET /api/me/clients`, `GET/POST /api/clients`, `/api/clients/<id>/update|delete` avec droits par rôle ; `/api/sync*`, `/api/db`, `/api/history`, `/api/restore` scoping `client` ; IHM : sélecteur `#client-select` (bascule = push ancien client → pull nouveau) + formulaire de création de client ; tests : `tests/test_cabinets.py` (V-CAB-1…7) + test Vitest scoping client — 30/30 pytest, 223/223 Vitest |
| 2.47 | 2026-12-17 | Flow | EF-48 e2e : `us-cabinets.spec.ts` (EC-37 création client via UI + sélecteur, EC-38 bascule A→B→A sans perte, EC-39 isolement cabinet) — serveur e2e amorce un admin dédié (`scripts/serve-e2e.py`) ; fix course critique `vault.py` (tmp unique par écriture) ; `pullAndMerge(client, force)` pour recharger après bascule ; 3/3 e2e OK, 48/50 e2e totales (us-filtres et EC-31 SSE préexistants, en échec aussi sur main) |
| 2.48 | 2026-12-17 | Flow | EF-48 création de client : initialisation par défaut de la base du nouveau client — **comptes PCG** (`app/static/js/pcg.js`, classes 1-7 ; comptes IS 444/695 ajoutés seulement pour les régimes `*_IS`, à vérifier selon le régime juridique) + **exercice de l'année en cours** + option **FEC N-1** (champ `#new-client-fec`) pour les écritures d'ouverture ; EC-37 e2e vérifie exercice + PCG + FEC importé (journal ANO) ; test Vitest `pcg.test.js` ; 30/30 pytest, 227/227 Vitest, 3/3 e2e cabinets |
| 2.49 | 2026-12-17 | Flow | Déclaration TVA **CA3 (3310-CA3)** générée côté client : module `app/static/js/ca3.js` (calcul par période mois depuis les écritures 4457*/4456*, crédit reporté, XML cerfa + EDI via `/api/cerfa/3310-CA3/transmettre`) ; UI sous Traitement > TVA (`#tva-periode`, `#btn-ca3`, `#dl-ca3-xml`, `#btn-ca3-edi`) ; tests : `ca3.test.js` (4 Vitest) + e2e EC-40 (`us-tva-ca3.spec.ts`) — 234/234 Vitest, 30/30 pytest |
| 2.50 | 2026-12-17 | Flow | **Annexe comptable** jointe à la liasse : `annexeXml`/`documentTexte('annexe')` dans `documents.js` (identité, exercice, méthodes, faits marquants éditables persistés dans le store `liasses`, XML/PDF téléchargeables depuis Traitement > Bilan) ; e2e EC-41 (`us-liasse-annexe.spec.ts`) — 237/237 Vitest, 30/30 pytest |
| 2.51 | 2026-12-17 | Flow | **CFE (1447-CFE) / CVAE (1335-CVAE)** générées côté client : module `app/static/js/cfe.js` (base = classe 2, CA = classe 7, CVAE si CA > 500 k€, taux saisis par l'opérateur) ; UI Traitement > CFE/CVAE + EDI `/api/cerfa/1447-CFE/transmettre` ; tests : `cfe.test.js` (3 Vitest) + e2e EC-42 (`us-cfe-cvae.spec.ts`) |
| 2.52 | 2026-12-17 | Flow | **Paie/DSN (périmètre minimal)** généré côté client : module `app/static/js/paie.js` (brut → charges salariales/patronales → net ; écritures 641/645/421/437 équilibrées ; résumé DSN XML) ; UI Traitement > Paie/DSN ; tests : `paie.test.js` (2 Vitest) + e2e EC-43 (`us-paie-dsn.spec.ts`) |
| 2.53 | 2026-12-17 | Flow | Fix tests e2e préexistants : us-filtres (selects améliorés enhanceSelect -> setSelect par value+change), EC-31 (clé hash scoping client `flow-vault-hash:default`), us-multi-postes (timeout 15 s) — **54/54 e2e flask, 253/253 Vitest, 30/30 pytest** |
| 2.54 | 2026-12-17 | Flow | **Recouvrement clients** : module `app/static/js/recouvrement.js` (échéancier des créances 411*, échéance = date + délai, statut en retard, lettres de relance PDF) ; UI Traitement > Recouvrement ; tests : `recouvrement.test.js` (2 Vitest) + e2e EC-44 (`us-recouvrement.spec.ts`) — 259/259 Vitest |
| 2.55 | 2026-12-17 | Flow | **Rapprochement bancaire** : module `app/static/js/rapprochement.js` (lignes de relevé validées ↔ écritures 512* par montant + tolérance de jours ; marquage `rapprochement` sur l'écriture, statut `rapprochee` sur la ligne) ; UI Traitement > Banque ; tests : `rapprochement.test.js` (2 Vitest) + e2e EC-45 (`us-rapprochement.spec.ts`) — **55/55 e2e flask, 264/264 Vitest, 30/30 pytest** |
| 2.56 | 2026-12-18 | Flow | Ajout **EF-49** : Teledec marque blanche — spec par type de déclaration dans `liasses/[id].json`, auth serveur (échange client_credentials -> jeton au navigateur, appels directs ensuite), polling `declaration-status`, **tous les motifs d'échec** capturés, statut serveur TELEDEC visible **uniquement à l'entrée du traitement Liasse** |
| 2.57 | 2026-12-18 | Flow | EF-49 V-TDC-7 : **découplage identifiants / déclaration** — les identifiants (credentials OAuth2, compte entreprise TELEDEC, identité SIRET/régime/forme juridique) sont gérés séparément de la déclaration (cases/montants), côté serveur chiffré ; la déclaration reste exclusivement côté client |
| 2.58 | 2026-12-18 | Flow | EF-49 V-TDC-1 précisée : les specs `liasses/[id]-[millesime].json` sont des définitions de formulaires **publiques, servies côté serveur** (aucune donnée société), avec `index.json` ; le client choisit la variante du millésime de l'exercice (règle TELEDEC : millésime = année suivant la clôture) |
| 2.59 | 2026-12-18 | Flow | EF-49 V-TDC-8 : **indicateur de version** — si les millésimes publiés changent en cours d'année (nouveau millésime ou schéma révisé dans `index.json`), un badge de version est affiché à l'entrée du traitement Liasse (avec le statut TELEDEC, V-TDC-5) |
| 2.60 | 2026-12-18 | Flow | EF-49 V-TDC-9 : listing des déclarations en cours via `GET /service/declarations` (scope `liste-declarations`), affiché dans la vue Cerfa & EDI ; métadonnées seules stockées côté serveur Flow |
| 2.62 | 2026-12-18 | Flow | EF-49 V-TDC-10 revue : le listing live reste côté TELEDEC (V-TDC-9) ; Flow ne garde qu'un **historique local des déclarations par client** (store `declarations` chiffré : type, client, millésime, référence, statut final, accusé, motifs d'échec, dates) — pas de duplication du statut live |
| 2.63 | 2026-12-18 | Flow | EF-49 : V-TDC-10 — l'historique local contient la liasse (payload JSON) pour réédition ; V-TDC-11 — module fonctionnel **hors ligne** : préparation des déclarations depuis la compta locale + spec ; seules auth (jeton), transmission et récupération du statut nécessitent internet |
| 2.64 | 2026-12-18 | Flow | EF-49 V-TDC-10 précisée : l'historique local `declarations` est **commun à tous les canaux** (Teledec marque blanche, EDI XML/PDF actuel, export manuel) — une déclaration préparée y figure quel que soit le mode de transmission choisi |
| 2.65 | 2026-12-18 | Flow | EF-49 V-TDC-1 : la source des specs est le **XLS/XLSX TELEDEC par formulaire et millésime** (feuille « Champs », ex. `2054.xlsx`, `2033C.xls`) ; un convertisseur `tools/xlsx_to_liasse_json.py` produit les `liasses/[id]-[millesime].json` embarqués |
| 2.66 | 2026-12-18 | Flow | EF-49 V-TDC-1 : les XLSX TELEDEC sources **ne sont pas versionnés** (`specs/teledec/` gitignoré, copie locale privée) — seuls les JSON dérivés `liasses/[id]-[millesime].json` sont commités et servis |
| 2.67 | 2026-12-18 | Flow | EF-49 V-TDC-1 : le **serveur Flow télécharge les specs TELEDEC à la volée** (endpoint api-doc/schemas / distribution XLSX), les convertit en JSON (tools/xlsx_to_liasse_json.py) avec cache serveur hors dépôt ; jamais de XLSX versionné ni stocké dans le dépôt — le client ne reçoit que du JSON |
| 2.68 | 2026-12-18 | Flow | EF-49 V-TDC-12 : testabilité sandbox — URLs TELEDEC surchargeables par env (TELEDEC_API_URL, TELEDEC_AUTH_URL, TELEDEC_SCHEMAS_URL/DIR), fixtures XLSX/JSON locales, mock Playwright (page.route) pour auth+API ; tests exécutables hors ligne |
| 2.69 | 2026-12-18 | Flow | EF-49 V-TDC-1 : source machine preferred = **JSON schemas** servis par `app.teledec.fr/service/api-doc/schemas` (`index.json`, `<form>-<millesime>.json`), équivalents machine de la feuille « Champs » des XLSX ; le convertisseur XLSX n'est qu'un repli si seuls les XLSX sont distribués |
| 2.70 | 2026-12-18 | Flow | EF-49 V-TDC-1 simplifiée : **pas de XLSX** — le serveur récupère les JSON schemas TELEDEC (`api-doc/schemas`) à la volée et les sert tels quels ; aucun convertisseur XLSX requis |
| 2.71 | 2026-12-18 | Flow | EF-49 V-TDC-14 : génération/contrôle des `[id]-[millesime].json` à partir de la **notice officielle DGFiP** du formulaire (cases, libellés, descriptions), cross-validée avec le JSON schema TELEDEC (api-doc) ; écart = alerte de version |
| 2.72 | 2026-12-18 | Flow | EF-49 : outil `tools/fetch_teledec_schemas.py` — télécharge les JSON schemas TELEDEC (index/envelope/<form>-<millesime>.json) pour chaque liasse dans le cache local hors dépôt (TELEDEC_SCHEMAS_URL/DIR) ; test hors ligne 32/32 pytest |
| 2.73 | 2026-12-18 | Flow | EF-49 : `tools/fetch_cerfa_dgfip.py` — télécharge les formulaires/notices officiels DGFiP (impots.gouv.fr, ex. 2065-SD 2026 = cerfa 11084*28) dans `specs/cerfa/` hors dépôt ; fixture notice 2065-2026 extraite du PDF officiel — 37/37 pytest |
| 2.74 | 2026-12-18 | Flow | EF-49 : `fetch_cerfa_dgfip.py --all` couvre **tous les cerfa supportés par TELEDEC** (liasse 2050/2033/2065/2031/2035/2072, TVA 3310-CA3 + 3517-SCA12, DAS2, 2571, 2572) |
| 2.75 | 2026-12-18 | Flow | EF-49 V-TDC-15 : les JSON `liasses/[id]-[millesime].json` sont **générés depuis les cerfa/notices DGFiP officiels** (publics) par `tools/generate_liasse_json.py` et **commités** ; les schémas TELEDEC restent non commités (fetch à la volée). Deux sources : DGFiP = contenu, TELEDEC = contrat API, cross-validés (V-TDC-14) |
| 2.76 | 2026-12-18 | Flow | EF-49 : **v1 des specs commitées** — `app/static/liasses/{2065,3310CA3,2050,2033,2031,2035,2571,2572}-2026.json` + `index.json`, générés depuis les PDF officiels DGFiP 2026 (OCR) ; extraction v1 (ex. 2050: 28 cases, CA3: 50) à compléter par cross-validation schéma TELEDEC — 40/40 pytest |
| 2.77 | 2026-12-18 | Flow | EF-49 V-TDC-16 : remplissage des cases depuis les **écritures** → balance par compte → règle `source` du JSON (préfixe compte + sens) ; mapper client `liasse-map.js` + Vitest |
| 2.78 | 2026-12-18 | Flow | EF-49 V-TDC-16 complétée : la plupart des cerfa se remplissent depuis la **balance** (écritures agrégées) ; **DAS2, 2065-bis G/H, 2031-bis, 2035, 2072-S** ont besoin des **écritures par tiers** (ecritures.tiers_id + store tiers) pour le détail par bénéficiaire/associé |
| 2.79 | 2026-12-18 | Flow | EF-49 : **balance par tiers** (`balanceParTiers`, `das2Beneficiaires` dans liasse-map.js) — solde du compte auxiliaire par tiers depuis les écritures (tiers_id ou préfixe compte_aux) — 272/272 Vitest |
| 2.80 | 2026-12-18 | Flow | **EF-49 implémentée (v1)** : vue Soldes (balance par compte + par tiers), prévisualisation JSON de chaque liasse avant transmission, client TELEDEC marque blanche (`teledec-client.js`), route `/api/teledec/token`, polling statut + **tous les motifs d'erreur** (états TELEDEC, erreurs DGFiP, transport 401/5xx, hors ligne) — e2e EC-46/47/48 mockés : 58/58 e2e, 284/284 Vitest, 40/40 pytest |
| 2.81 | 2026-12-18 | Flow | EF-49 : `tools/enrich_liasse_json.py` — règles `source` portées depuis nomenclature.py dans les JSON + **% de couverture** (2050: 47%) ; cases non soldées (texte/coches/identité/totaux) marquées `source.type=manuel`, laissées vides par le mapper — 285/285 Vitest, 40/40 pytest |
| 2.82 | 2026-12-18 | Flow | EF-49 : `fillCases` couvre **tous les types de cases** via balances+mapping : solde de compte (comptes+op), `total` (somme de cases), `identite` (profil client), `manuel` (reste vide) — 286/286 Vitest, 40/40 pytest, e2e TELEDEC 3/3 |
| 2.83 | 2026-12-18 | Flow | EF-49 : maximum en mapping — COMPTE_TO_CASE_3310CA3 porte de tva.py, source `resultat` (classe 7-6) pour 2065/2031/2033/2035 ; couverture: 2050 47%, 2065 50%, CA3 8%, globale ~27% (reste = cases TELEDEC/notice) — 287/287 Vitest |
| 2.84 | 2026-12-18 | Flow | **Décision EF-49** : une seule méthodologie de calcul — le calcul existant (XML/PDF) est conservé ; le document généré **remplace la télédéclaration TELEDEC** (transport seul, proxy EDI existant) ; **pas de réimplémentation du calcul** côté marque blanche (les règles `source` JSON restent de la validation/référence, pas un 2e moteur) |
| 2.85 | 2026-12-18 | Flow | EF-49 : rapport de couverture avec justification de chaque case non mappée → `docs/couverture-liasses-2026.md` (couverture globale 25% ; le reste = schéma TELEDEC à la volée / profil / totaux / nettoyage bruit OCR) |
| 2.86 | 2026-12-18 | Flow | EF-49 : specs liasses **complètes** depuis le dictionnaire EDI-TDFC officiel DGFiP (campagne 2026) + notices DGFiP — 914 cases, zéro justification « schéma à la volée »/« bruit OCR » ; `tools/tdfc_dict_to_liasse_json.py` — 41/41 pytest, 287/287 Vitest, 3/3 e2e |
| 2.87 | 2026-12-18 | Flow | EF-49 décision corrigée : **l'unique méthodologie de calcul = le mapping de solde** (écritures → balance → cases via `source`, `liasse-map.js`) ; XML/PDF = simple format de sortie ; l'ancien calcul Python (liasse_fiscale.py…) est remplacé/aligné, pas dupliqué |
| 2.88 | 2026-12-18 | Flow | EF-49 : port massif du mapping — 14 formulaires TDFC (1223 cases), mappings 2051 (40%) / 2052 (45%) / 2050 (21%) / CA3 (14%) ; couverture globale 7% (88/1223) — le reste = cases de détail/annexes à mapper ensuite |
| 2.89 | 2026-12-18 | Flow | EF-49 : **100% des cases justifiées** — 1228 cases : 134 mappées (solde/total/résultat, 11%), 1094 avec justification d'impossibilité explicite (manuel=1051 saisie opérateur, option=17, identite=26 profil) — plus aucune case sans raison |
| 2.90 | 2026-12-18 | Flow | Ajout **EF-51** : connecteurs API dual-mode — mode `own` (identifiants fournis par l'utilisateur, comportement historique) vs mode `flow` (provisionnement par l'app « master » de Flow) ; en mode `flow` les tokens reçus sont stockés **uniquement dans le coffre chiffré client**, zéro rétention serveur |
| 2.91 | 2026-12-20 | Flow | Ajout **EF-52** : pipeline documentaire multimodal configurable — proxy zéro rétention `POST /api/documents/extract` (`app/vision.py`) où le LLM reçoit l'image des pages **et** la sortie OCR (ancrage factuel) ; OCR optionnel (`ocr=off` → VLM pur) ; backends au choix : local (PaddleOCR + llama.cpp) ou Mistral API (`MISTRAL_API_KEY`, `FLOW_OCR_BACKEND`/`FLOW_LLM_BACKEND=mistral`, OCR via `/v1/ocr`, VLM via chat completions) ; outil d'évaluation hors ligne `tools/eval_pipeline.py` (FEC expert = ground truth, PieceRef = nom de fichier, répertoire `<docs>/<client>/<annee>/*.pdf`, score_global = 0,5×F1_lignes + 0,5×couverture_docs) ; spec : `docs/traitements/evaluation-ocr-llm.md` ; tests `tests/test_eval_pipeline.py` (12 tests, 65/65 pytest) |
| 2.92 | 2026-12-20 | Flow | Ajout **EF-53** : toutes les actions aboutissant à une écriture passent par un module central de **propositions d'actions** validées par l'expert — store `actions_proposees` (`app/static/js/propositions.js`) : dédup/obsolescence par clé métier (tiers = SIRET/nom, compte = n°, écriture = clé FEC), `insert_tiers`/`update_tiers` avec tous les champs légaux de la pièce, `depend_de`/`remplace`, validation = seul endroit où `etat='valide'` (MCP interdit de valider : `corriger_proposition` refuse `valide`) ; modules concernés : banque Powens, SuperPDP, fichiers PDF/XML, notes de frais, connecteurs Drive, import FEC N-1 (double écriture temporaire avec `releve_lignes`) ; LLM pur côté client `llm-ecritures.js` + skills `llm-skills.js` ; MCP Electron : `list_tiers`, `list_ecritures` filtré + `fec_text`, `lire_historique_fec`, `lire_document`, `list_propositions`, `corriger_proposition` ; benchmark `tools/benchmark_llm.py` + mock MCP `tools/benchmark_mcp.py` (pass 1 sans passé, corrections manuelles, pass 2 avec FEC N filtré `date >= date_ref`) ; vue Propositions (onglet + `propositions-ui.js`) ; spec : `docs/traitements/propositions-actions.md` ; tests : 71/71 pytest + 484/484 Vitest |
| 2.93 | 2026-12-20 | Flow | Ajout **EF-67** : normalisation des imports image/PDF (DPI max = ebooks 150, taille max A4 multipage, image réduite au stockage et avant injection LLM si limite d'octets) + visionneuse de pièce justificative embarquée (popup déplaçable sur un autre écran, mise à jour dynamiquement à la sélection d'une écriture) |
| 2.94 | 2026-12-20 | Flow | EF-53 suite : options OCR/LLM configurables dans le benchmark — `--ocr text|auto|paddle|mistral` (Mistral OCR API câblé, hébergement UE) servi par le MCP mock `lire_document` ; `--llm` avec registre `LLM_REGISTRY` (mock, mistral-vlm/mistral-text via API, smolvlm2-2b/500m, smollm2-360m text-only, qwen2.5-vl-3b en local HF) : l'image n'est envoyée au LLM que si le modèle est multimodal ; comparatif 2026 dans `docs/traitements/ocr-options.md` ; tests 11/11 `test_benchmark_llm.py` |
| 2.95 | 2026-12-20 | Flow | EF-53 suite : téléchargement automatique des poids des modèles locaux HF (`app.models.ensure_hf_model`, snapshot huggingface_hub dans `--models-dir`/`FLOW_MODELS_DIR`, cache `config.json`) — exécution 100 % locale ensuite pour les petits modèles (smolvlm2, smollm2, qwen2.5-vl), API distante pour mistral-vlm/mistral-text ; tests 78/78 pytest |
| 2.96 | 2026-12-21 | Flow | Ajout **EF-68** (fusion de la branche `vibe/ef32-conflits-merge-db2750`, ex-EF-32 de la branche) : détection des conflits de merge en local — écriture déplacée sur le compte d'attente 471 (créé si absent), état `conflit` + `merge_error` (`conflit_modification` / `conflit_suppression` / `conflit_doublon`), opération locale conservée en file d'attente, notification (bannière + compteur + vue dédiée « Conflits » avec choix local/distant) |
| 2.97 | 2026-12-21 | Flow | Ajout **EF-69** : multi-serveurs de synchro (app Electron) — serveurs configurables persistés dans le store chiffré (onglet « Serveurs de synchro »), synchro relais séquentielle de tous les serveurs avec hash suivi par serveur ; version d'API vault exposée publiquement (`GET /api/version` : `api_version`/`min_api_version`, indépendante de la version logicielle) et **refus de connexion à tout serveur d'api_version inférieure au minimum** (check avant login) ; conflits de merge EF-68 appliqués quel que soit le serveur d'origine de l'action distante |
| 2.98 | 2026-12-21 | Flow | **Règle d'architecture absolue ajoutée en section 1** : aucune différence web / Electron (mêmes templates, mêmes statiques, même IndexedDB côté renderer) — la seule différence admise est le serveur MCP local ; journal des commits unifié (sync_log IndexedDB des deux côtés) |
| 2.99 | 2026-12-21 | Flow | Restauration propagée : `POST /api/restore/<id>?client=<client>` recopie à l'aveugle le snapshot restauré comme blob courant du client (hash mis à jour) — propagation par SSE/polling vers les autres postes (pull + merge EF-68) et, côté app Electron, push immédiat du blob restauré vers tous les serveurs configurés (relais multi-serveurs) ; test `test_restore_est_par_client_et_propage_par_pull` |
| 2.100 | 2026-12-21 | Flow | **Plusieurs « gits »** : un journal principal (`sync_log` avec `client=null` : clients & données indépendantes des clients) + un journal par client (`client=<id>`, tagué via `setCurrentClient`) — la vue Historique affiche les deux (journal du client sélectionné + journal principal). **Rollback serveur réservé au rôle expert-comptable** (administrateur aussi) : `POST /api/restore/<id>` renvoie 403 pour comptable/client — un reset complet du serveur sur un client n'est possible que par l'expert-comptable, les autres utilisateurs ayant des modifs sur ce client étant protégés par la détection de conflits EF-68 à la re-synchro |
| 2.101 | 2026-12-21 | Flow | **EF-41 implémentée** (design simplifié) : pas de store d'historique de taux — chaque écriture porte `devise` + `montant_devise` + `taux_change` (montant EUR calculé au taux BCE à l'import) ; cours récupérés EN LIGNE (BCE via Frankfurter) au traitement si besoin ; écarts de clôture 476/477 et de règlement 666/767 générés en écritures OD **brouillon** (validation expert, vue Écritures) ; colonne Devise dans la grille Écritures |
| 2.102 | 2026-12-28 | Flow | **EF-23 : couverture MCP complète des rôles** — `electron/mcp-server.js` expose désormais toutes les fonctionnalités des rôles expert-comptable / comptable / client (172 outils au total, filtrage par rôle : client 60, comptable 119) : CRUD génériques par domaine (compta, client, sync, admin) sur toutes les tables du store, outils métier (alertes stock, dashboard, notes de frais, sessions d'import, conflits, exercices clôture/rouvre, serveurs de synchro), méta-outil `search_tools` + `tools/list` filtrable par `role`/`domain`/`query` (découverte progressive, stratégie « many tools » 2026), annotations `readOnlyHint`/`destructiveHint`/`idempotentHint` ; `electron/store.js` : `list()` défensif, tables métier ajoutées au vault (schema 7, additif), ops génériques `put`/`remove` journalisées dans `sync_log` avec idempotence ; la validation d'une proposition reste INTERDITE par MCP (EF-53) ; 11 tests `electron/mcp-server.test.js` (29/29 `node --test` electron) |

## 1. Contexte

Flow est une application comptable Flask « offline-first » : les écritures sont saisies
localement (IndexedDB), mises en file sous forme de **blocs de changement** et synchronisées
vers le serveur (`POST /api/sync`) à la reconnexion. Aujourd'hui, l'onglet « Écritures »
permet seulement d'ajouter et de supprimer des écritures.

> **RÈGLE D'ARCHITECTURE ABSOLUE — zéro connaissance serveur** : toute la comptabilité
> (écritures, comptes, tiers, sessions d'import, relevés mensuels, apprentissage, pièces
> jointes) vit **côté client en JavaScript/IndexedDB** (`app/static/js/`), chiffrée dans le
> blob de synchro. Le serveur Flask (`app/routes.py`, `app/vault.py`) ne tient que le
> **coffre chiffré** (blob AES-256-GCM illisible) + auth + proxys zéro rétention (OCR/LLM,
> EDI Teledec) : **aucun code métier comptable ne doit être écrit en Python côté serveur**,
> aucune route `/api/*` ne doit lire/écrire de données comptables en clair. Les seules
> exceptions Python admises : `app/db_manager.py` (migrations de schéma des bases *chiffrées*
> côté serveur, utilisées par l'analyse hors ligne) et les proxys zéro rétention.
> Toute exigence métier (EF-xx) s'implémente donc en JS client + tests Vitest, et sa spec
> doit dire « côté client » — ne jamais prévoir d'endpoint serveur métier.

> **RÈGLE D'ARCHITECTURE ABSOLUE — aucune différence web / Electron** : l'app Electron
> (EF-24) rend **les mêmes templates et les mêmes fichiers statiques** que la version web,
> et le renderer Electron (Chromium) utilise le **même code JS et le même IndexedDB**
> (`app/static/js/db-local.js`, schéma identique) que le navigateur. Aucune fonctionnalité,
> vue, store ou format de données ne doit exister dans une seule des deux versions : pas de
> branche « Electron uniquement » dans le code métier ou l'UI. **La seule différence admise
> est le serveur MCP local** (`electron/mcp-server.js` + pont IPC `flow:*` pour le vault
> chiffré de synchro et la configuration des serveurs), qui n'existe que parce que le
> process main Node possède des capacités qu'un navigateur n'a pas. Conséquence concrète :
> le journal des commits (`sync_log`) se lit via IndexedDB des deux côtés, la synchro multi-
> serveurs reste une config de l'app Electron mais le protocole vault est identique.

## 2. Objectifs

Rendre l'onglet « Écritures » pleinement éditable et utilisable simultanément depuis
plusieurs fenêtres/onglets, avec filtres et recherche progressive.

## 3. Exigences fonctionnelles

### EF-1 — Tous les champs des écritures sont éditables
- Chaque cellule de la liste des écritures est éditable : **date, journal, compte, libellé, débit, crédit**.
- L'édition se déclenche au clic (ou double-clic) sur la cellule ; la validation se fait par `Entrée` ou perte de focus, l'annulation par `Échap`.
- Validation à la saisie : date valide, débit/crédit numériques ≥ 0, libellé non vide.
- Une édition validée produit un bloc de changement `update_ecriture` mis en file locale puis synchronisé (comportement existant du pipeline de sync).

### EF-2 — Synchronisation multi-fenêtres
- Toute modification effectuée dans une fenêtre/onglet doit être **reçue et affichée** dans toutes les autres fenêtres ouvertes sur le même compte (même navigateur, même profil).
- Mécanisme prévu : `BroadcastChannel` (API web) avec repli sur l'événement `storage` ; les mises à jour reçues rafraîchissent l'état local sans recharger la page.
- La propagation ne doit pas boucler (une fenêtre qui applique une modification reçue ne la re-propage pas).

### EF-3 — Pas de duplication des ordres vers le serveur en multi-fenêtre
- Si plusieurs fenêtres sont ouvertes, une modification ne doit générer **qu'un seul** bloc de changement envoyé au serveur.
- Règle : chaque bloc porte une **clé d'idempotence** (type d'opération + identifiant d'écriture + empreinte du contenu). La file `change_blocks` ignore un bloc dont la clé est déjà présente ; `POST /api/sync` ne pousse chaque bloc qu'une fois.
- Côté serveur, les opérations restent idempotentes (`update_ecriture` par id, `insert_ecriture` avec clé FEC quand applicable).

### EF-4 — Filtres de la liste des écritures
- Filtre par **journal** (liste des journaux existants).
- Filtre par **compte** (liste des comptes existants).
- Filtre par **montant** (plage min/max sur débit ou crédit).
- Les filtres sont **cumulatifs** (ET) et s'appliquent en temps réel, sans rechargement.

### EF-5 — Recherche progressive (autocomplétion)

**Principe** : dès que l'utilisateur tape dans un champ concerné, l'UI propose la valeur
**la plus vraisemblable**, sans attendre la validation.

**5.1 Champs concernés**
- Formulaire de saisie : sélecteurs **journal** et **compte** (remplacés par des champs avec
  autocomplétion), champ **libellé** (suggestions issues de l'historique des libellés déjà saisis).
- Barre de filtres (EF-4) : filtres **journal** et **compte** avec autocomplétion + option « Tous ».
- L'édition inline (EF-1) réutilise le même composant pour journal/compte.
- **Tout champ à liste préétablie ou remplie par l'expert comptable** (v2.30) : état, exercice,
  tiers/fournisseurs, type de document (banque/documents/Facture-X), salarié des notes de frais,
  rôle utilisateur, formulaire de liasse. *Règle* : composant `enhanceSelect` — le `<select>`
  d'origine reste dans le DOM (caché) et demeure la **source de vérité** : sa `value` est
  synchronisée à chaque sélection (événement `change` émis), les écritures programmatiques
  `select.value = …` sont interceptées et le re-remplissage des options met à jour le libellé.

**5.2 Règles de matching**
- Normalisation avant comparaison : insensible à la casse et **aux accents** (é→e), espaces normalisés.
- Une valeur correspond si la requête est un **préfixe** de la valeur (ex. « ve » → « VTE — Ventes »)
  ou une **sous-chaîne** (ex. « ente » → « Ventes »). Les valeurs sans correspondance sont exclues.
- Recherche sur le texte affiché complet (code + libellé), ex. « 707 » ou « banque » trouvent
  « 512 — Banque ».

**5.3 Tri des propositions (du plus au moins vraisemblable)**
1. Correspondance par préfixe, triée alphabétiquement ;
2. Correspondance par sous-chaîne, triée alphabétiquement ;
3. À égalité de pertinence : **fréquence d'utilisation récente** (dernier usage d'abord), puis ordre alphabétique.
- La partie de la suggestion qui correspond à la requête est **mise en évidence** (gras).

**5.4 Interaction**
- Déclenchement dès le **1er caractère** ; liste vide masquée si aucune correspondance.
- Clavier : `↑`/`↓` naviguent dans la liste, `Entrée` valide la suggestion surlignée,
  `Échap` ferme la liste sans changer la valeur, `Tab` valide la suggestion surlignée si elle existe.
- Souris : clic sur une suggestion la valide ; clic ailleurs ferme la liste.
- Si aucune suggestion : le champ accepte la **saisie libre** (utile pour le libellé) ;
  pour les filtres journal/compte, afficher « Aucun résultat » et conserver le filtre « Tous ».
- La liste déroulante ne dépasse pas ~8 lignes visibles (ascenseur au-delà).

**5.5 Composant et accessibilité**
- Composant maison réutilisable `AutocompleteInput` (champ texte + liste déroulante) :
  pattern ARIA **combobox** (`role="combobox"`, `aria-expanded`, `aria-controls`, `aria-activedescendant` ;
  liste `role="listbox"`, suggestions `role="option"` avec `aria-selected`).
- Filtrage côté client en O(n) sur les données locales (journaux, comptes, libellés récents) ;
  aucune requête réseau. Debounce facultatif (~100 ms) si la liste dépasse 10 000 entrées.

**5.6 Critères d'acceptation EF-5**
- Taper « ve » dans le champ journal propose « VTE — Ventes » en première position.
- Taper « 512 » ou « banque » propose « 512 — Banque ».
- Les accents sont ignorés : « cheq » trouve « Chèque émis ».
- Navigation clavier complète (↑/↓/Entrée/Échap) testable en E2E.
- Un libellé saisi librement reste accepté quand aucune suggestion ne correspond.

### EF-6 — Visualisation et gestion des comptes
- Onglet dédié listant tous les **comptes** (numéro, libellé) sous forme de tableau éditable (EF-9).
- **Création** d'un compte (numéro unique, libellé) ; **suppression** d'un compte autorisé
  uniquement s'il n'est référencé par aucune écriture (sinon erreur explicite).
- Édition inline du libellé (le numéro reste la clé d'identification ; édition du numéro possible si non référencé).

### EF-7 — Onglet exercices
- Onglet dédié listant les **exercices**, chacun défini par une **date de début** et une **date de fin** (validation : début ≤ fin).
- Création / édition / suppression d'un exercice (tableau éditable EF-9).
- Chaque écriture est **associée à un exercice** (`exercice_id`) ; à la saisie, l'exercice dont les bornes
  contiennent la date de l'écriture est proposé automatiquement.
- **Règle bloquante** : une écriture ne peut pas avoir une date hors des bornes de son exercice
  (validation côté client et côté serveur à la sync ; l'écriture en erreur est rejetée avec un message explicite).

### EF-8 — État de l'écriture (brouillon / validé / erreur)
- Toute écriture porte un champ **état** : `brouillon` (défaut), `validé` ou `erreur`.
- L'état est éditable inline (liste déroulante) et peut aussi être posé automatiquement :
  `erreur` si la validation des bornes d'exercice échoue, `validé` sur choix explicite de l'utilisateur.
- L'état est stocké côté serveur, synchronisé comme les autres champs, et filtrable dans la liste (EF-4).

### EF-9 — Tableau éditable avec navigation rapide
- Les tableaux (écritures, comptes, exercices) sont des **grilles éditables** : clic sur une cellule → édition.
- Navigation rapide au clavier pour la saisie manuelle à la chaîne :
  - `Entrée` valide la cellule et passe à la cellule suivante (vers le bas, ou colonne suivante en fin de ligne selon préférence) ;
  - `Tab` / `Maj+Tab` déplacent d'une cellule à l'autre (cellule suivante / précédente) ;
  - `Échap` annule l'édition en cours ;
  - flèches `↑`/`↓`/`←`/`→` déplacent la sélection quand la cellule n'est pas en édition.
- Validation par cellule : `Entrée` ou perte de focus valident ; invalide → cellule marquée en erreur, valeur conservée, message affiché.

### EF-10 — Versionnage du schéma des bases client
- Chaque base client — fichier SQLite sur le serveur **et** copie IndexedDB du navigateur —
  porte un **numéro de version de schéma** (`SCHEMA_VERSION`), stocké via `PRAGMA user_version`
  côté serveur et dans les métadonnées locales côté client.
- Le serveur publie sa version courante et la **liste des migrations** via `GET /api/schema`
  (version, nom, champs ajoutés, règle de construction de chaque nouveau champ).
- **Négociation synchrone à la connexion** : le client envoie sa `schema_version` dans chaque
  `POST /api/sync`. Tant que les versions client et serveur diffèrent, le serveur **refuse les
  blocs de changement** (HTTP 409, `upgrade_required: true`, `server_version`, `client_version`) :
  un client hors ligne ancien qui a accumulé des ordres de l'ancienne version ne peut pas les
  pousser — c'est au client, une fois connecté, de décider de passer à la mise à jour.
- **Mise à jour déclenchée par le client connecté** : le client récupère `/api/schema`, applique
  les migrations sur sa copie locale (IndexedDB), bump sa version, puis resynchronise.
- **Règle de construction d'un nouveau champ** : définie dans la migration et appliquée
  identiquement des deux côtés. Exemples : `ecritures.etat` → `'brouillon'` par défaut ;
  `ecritures.exercice_id` → `NULL` ; nouvelle table `exercices` → vide.
- **Antériorité supportée par le serveur** : les bases de version ≥ `MIN_SUPPORTED_VERSION`
  sont acceptées ; à l'ouverture, le serveur applique les migrations manquantes et estampille
  la base avec la version courante.

### EF-11 — Rôles utilisateurs et droits d'accès
- Chaque utilisateur a un **rôle** : `administrateur`, `expert-comptable` ou `comptable`.
  Le **premier utilisateur inscrit devient administrateur** ; les suivants sont `comptable` par défaut.
- **Administrateur** : accès à tout, dont une interface de **gestion des utilisateurs**
  (création, modification du rôle/mot de passe, suppression — avec garde-fous :
  pas de suppression de soi-même ni du dernier administrateur).
- **Expert-comptable** : **pas d'accès à la liste des utilisateurs**, mais accès à la
  **gestion de la liste des clients** (informations légales : société, SIREN — éditables ;
  informations sur la base de données : taille, nombre d'écritures, version de schéma,
  dernier snapshot) et à la comptabilité.
- **Comptable** : accès **uniquement à la comptabilité** (ses écritures, comptes, exercices,
  blocs, historique) — aucun accès aux endpoints utilisateurs/clients.
- Le rôle est stocké avec l'utilisateur, exposé par `GET /api/me`, vérifié côté serveur
  sur chaque endpoint sensible (`403` si rôle insuffisant) et utilisé côté interface
  pour n'afficher que les onglets autorisés.
- API : `GET/POST /api/users`, `POST /api/users/<username>/update`,
  `POST /api/users/<username>/delete` (administrateur) ; `GET /api/clients`
  (administrateur + expert-comptable).

### EF-12 — Vues de l'application et menu de navigation
L'application est structurée en **vues** (onglets) accessibles via un **menu de navigation**.
Chaque vue fait l'objet d'une **section d'exigences dédiée** ci-dessous (V-xxx) ; les exigences
générales transverses restent en EF-1 à EF-11 et sont référencées, jamais répétées.

#### Vue « Écritures » (rôles : tous)
- **V-ECR-1** — La vue affiche la grille de toutes les écritures avec les colonnes date, journal, compte, libellé, débit, crédit, état, exercice et action (supprimer). *Vérifié par* : `GET /api/db` renvoie les champs `etat`/`exercice_id` ; test E2E Playwright sur les 9 en-têtes de colonnes.
- **V-ECR-2** — La barre de filtres (journal, compte, montant min/max, état) est cumulative et s'applique sans rechargement (détail en EF-4). *Vérifié par* : tests unitaires de `filteredEcritures` (journal + montant + état combinés).
- **V-ECR-3** — Le formulaire de saisie autocomplète journal/compte/libellé dès la frappe (détail en EF-5) et bloque la soumission si la date dépasse les bornes de l'exercice sélectionné (EF-7). *Vérifié par* : tests Vitest du matching ; test E2E de soumission hors bornes (message affiché, aucun bloc en file).
- **V-ECR-4** — Toute édition inline validée produit un bloc `update_ecriture` porteur d'une clé d'idempotence (EF-3/EF-9). *Vérifié par* : test backend — deux blocs de même clé dans un lot → `applied: 1`, `skipped: 1`.

#### Vue « Comptes » (rôles : tous)
- **V-CPT-1** — Grille éditable des comptes (numéro, libellé) + action supprimer (détail EF-6/EF-9). *Vérifié par* : `GET /api/db` renvoie `comptes` ; test E2E édition d'un libellé.
- **V-CPT-2** — Création d'un compte via formulaire ; le numéro est unique (doublon ignoré). *Vérifié par* : test backend `insert_compte` (INSERT OR IGNORE, `applied` inchangé au 2e envoi).
- **V-CPT-3** — La suppression d'un compte référencé par des écritures est refusée avec un message explicite. *Vérifié par* : `test_delete_compte_guard` (erreur « référencé », `applied: 0`).
- **V-CPT-4** — L'édition inline d'un compte produit un bloc `update_compte`. *Vérifié par* : test backend `update_compte`.

#### Vue « Exercices » (rôles : tous)
- **V-EXE-1** — Grille éditable des exercices (date_debut, date_fin) + création/suppression. *Vérifié par* : `GET /api/db` renvoie `exercices`.
- **V-EXE-2** — La création/édition valide `date_debut ≤ date_fin`. *Vérifié par* : `test_exercice_crud_and_bornes` (erreur « postérieure »).
- **V-EXE-3** — La suppression d'un exercice référencé par des écritures est refusée. *Vérifié par* : même test (erreur « référencé »).
- **V-EXE-4** — À la saisie d'une date d'écriture, l'exercice couvrant cette date est proposé automatiquement dans le formulaire. *Vérifié par* : test E2E (changement de date → valeur du sélecteur exercice).

#### Vue « Blocs de changement » (rôles : tous)
- **V-BLC-1** — La vue liste les blocs en attente (opération, libellé/id, date) et le bouton « Synchroniser maintenant » pousse les blocs vers `/api/sync`. *Vérifié par* : test backend `test_sync_*`.
- **V-BLC-2** — Le compteur de blocs en attente est affiché dans l'onglet du menu et mis à jour après chaque opération locale. *Vérifié par* : test E2E (ajout d'une écriture → compteur 1).
- **V-BLC-3** — Si le serveur répond 409 `upgrade_required` (EF-10), le client applique la mise à jour de schéma puis resynchronise automatiquement. *Vérifié par* : `test_sync_refuses_old_client_version` (409) + test du flux d'upgrade local.

#### Vue « Historique » (rôles : tous)
- **V-HIS-1** — La vue liste les snapshots (id, libellé, date) avec un bouton « Restaurer » par snapshot. *Vérifié par* : `test_history_and_restore` (restauration ramène l'état antérieur).

#### Vue « Clients » (rôles : administrateur, expert-comptable)
- **V-CLI-1** — La vue est interdite au rôle comptable (403) et aux autres rôles. *Vérifié par* : `test_expert_comptable_clients_but_not_users` et `test_comptable_has_only_accounting_access`.
- **V-CLI-2** — Chaque client affiche ses informations légales (société, SIREN) et les infos de sa base : taille en octets, nombre d'écritures, version de schéma, date du dernier snapshot. *Vérifié par* : assertions sur `db.*` dans `test_expert_comptable_clients_but_not_users`.
- **V-CLI-3** — L'expert-comptable et l'administrateur peuvent modifier société/SIREN d'un client, mais ni rôle ni mot de passe (403). *Vérifié par* : test d'update 403 sur `role`.

#### Vue « Utilisateurs » (rôle : administrateur)
- **V-UTI-1** — La vue est interdite aux rôles non administrateur (403). *Vérifié par* : `test_comptable_has_only_accounting_access` (`GET /api/users` → 403).
- **V-UTI-2** — Création d'un utilisateur (email, mot de passe ≥ 8, rôle parmi EF-11). *Vérifié par* : `test_admin_manages_users`.
- **V-UTI-3** — Modification du rôle/mot de passe avec garde-fous : pas de rétrogradation du dernier administrateur. *Vérifié par* : `test_admin_cannot_delete_self_or_last_admin` + test d'update.
- **V-UTI-4** — Suppression d'un utilisateur interdite pour son propre compte et pour le dernier administrateur. *Vérifié par* : `test_admin_cannot_delete_self_or_last_admin`.

#### Menu de navigation (tous rôles)
- **V-MENU-1** — Le menu est une barre d'onglets (`role="tablist"`) ; une seule vue est visible à la fois et l'onglet actif est marqué (`aria-selected="true"`, classe `active`). *Vérifié par* : test E2E Playwright (clic onglet → panneau visible, autres cachés).
- **V-MENU-2** — Les onglets « Clients » et « Utilisateurs » sont masqués selon le rôle (EF-11), au chargement via `GET /api/me`. *Vérifié par* : test E2E par rôle (attribut `hidden`).
- **V-MENU-3** — L'en-tête commun (titre, statut connexion, nom d'utilisateur + rôle, bouton déconnexion) est présent sur toutes les vues. *Vérifié par* : test E2E (présence de `#conn-status`, `.user-label`, `#btn-logout`).

### EF-13 — Vue « Traitement » (sous-sections Bilan, IS, TVA)
Nouvel onglet « Traitement » découpé en trois sous-sections. Les documents sont générés
côté serveur à partir de la base du client connecté, au format **XML ou PDF**.
Chaque document fait l'objet d'un **fichier fils d'exigences** dédié (exigences uniques,
testables, vérifiables, avec références officielles) :

- [Grand livre](traitements/grand-livre.md) (V-BIL-1)
- [Compte de résultat](traitements/compte-de-resultat.md) (V-BIL-2)
- [Plaquette — bilan actif/passif + compte de résultat](traitements/plaquette-bilan.md) (V-BIL-3)
- [IS](traitements/is.md) (V-IS-1)
- [TVA](traitements/tva.md) (V-TVA-1)

#### Sous-section Bilan (V-BIL)
- **V-BIL-1** — Génération du **grand livre** (XML ou PDF) : toutes les écritures regroupées
  par compte, avec solde par compte. *Vérifié par* : `GET /api/traitement/grand-livre?format=xml`
  renvoie un XML valide contenant chaque écriture ; `?format=pdf` renvoie un contenu commençant
  par `%PDF`.
- **V-BIL-2** — Génération du **compte de résultat** (XML ou PDF) : charges (classe 6),
  produits (classe 7), total charges, total produits, résultat (produits − charges).
  *Vérifié par* : test backend avec écritures 607/707 → `resultat` = produits − charges exact.
- **V-BIL-3** — Génération de la **plaquette** (XML ou PDF) : document unique contenant
  l'actif, le passif et le compte de résultat. *Vérifié par* : test backend — la plaquette
  contient les trois blocs (actif classe 2/4/5, passif classe 1, compte de résultat).

#### Sous-section IS (V-IS)
- **V-IS-1** — Calcul de l'**impôt sur les sociétés** à partir du résultat comptable
  (taux normal 25 %, IS = 0 si perte) affiché dans la vue et exposé en JSON.
  *Vérifié par* : `GET /api/traitement/is` renvoie `{benefice, taux, is}` exacts.

#### Sous-section TVA (V-TVA)
- **V-TVA-1** — Calcul de la **TVA** : collectée (comptes 4457), déductible (comptes 4456),
  TVA à payer = collectée − déductible. *Vérifié par* : `GET /api/traitement/tva` renvoie
  `{collectee, deductible, a_payer}` exacts.

#### Vue « Traitement » (V-TRT)
- **V-TRT-1** — L'onglet « Traitement » présente les trois sous-sections Bilan / IS / TVA,
  accessibles à tous les rôles connectés. *Vérifié par* : test E2E (présence des 3 sous-sections,
  onglet visible pour un comptable).
- **V-TRT-2** — Chaque document proposé au téléchargement offre le choix XML ou PDF.
  *Vérifié par* : test E2E (liens `format=xml` et `format=pdf` présents) + tests backend des deux formats.

### EF-14 — Vue dédiée « Cerfa & EDI » (accessible depuis la vue Traitement)
- La génération des **cerfa** (bilan 2050/2051, compte de résultat 2052, IS 2065, TVA 3310-CA3)
  et la **transmission EDI** se font sur une **vue dédiée « Cerfa & EDI »**, accessible depuis la
  vue Traitement (bouton/lien dédié). Détail : [docs/traitements/cerfa-edi.md](traitements/cerfa-edi.md).
- **Modules Python dédiés** côté serveur : `app/liasse.py` (liasse : bilan actif/passif, compte de
  résultat, plaquette, grand livre), `app/impot_societes.py` (IS, cerfa 2065) et `app/tva.py`
  (TVA, cerfa 3310-CA3). Aucun module ne mélange deux responsabilités.
- La transmission EDI se fait via **Teledec** (partenaire EDI agréé impots.gouv.fr) : un module
  client dédié `app/teledec.py` encapsule l'API Teledec (**API fournie ultérieurement** — tant
  que l'API n'est pas fournie, l'endpoint répond « Teledec non configuré » et aucun accusé
  n'est émis). Une fois l'API fournie, la transmission émet un **accusé de réception**
  (identifiant de transmission, date, statut) ; l'historique des transmissions est consultable.

### EF-15 — Gestion de thème (ergonomie, contraste)
- L'application propose au minimum un thème **clair** et un thème **sombre**, commutables via un
  bouton dans l'en-tête (V-MENU-3), avec persistance du choix (localStorage) et thème par défaut
  selon `prefers-color-scheme` du système.
- **Normes de contraste** : [WCAG 2.2 (W3C)](https://www.w3.org/TR/WCAG22/) — SC 1.4.3 : ratio ≥ **4,5:1**
  pour le texte normal, ≥ **3:1** pour le texte large ; SC 1.4.11 : ≥ **3:1** pour les composants
  d'interface ; [RGAA 4.1](https://accessibilite.numerique.gouv.fr/) (thème 10 — couleurs) côté français.
- Le thème s'applique via des **variables CSS** (`data-theme="clair|sombre"` sur `<html>`) ; toutes
  les vues (EF-12) utilisent ces variables, aucune couleur en dur.
- **V-THEME-1** — Le bouton d'en-tête commute clair/sombre et le choix persiste au rechargement.
  *Vérifié par* : test E2E (attribut `data-theme` sur `<html>`, localStorage relu au chargement) +
  test unitaire de la fonction de résolution de thème.
- **V-THEME-2** — Dans chaque thème, le contraste texte/fond respecte WCAG 2.2 SC 1.4.3 (≥ 4,5:1).
  *Vérifié par* : test unitaire calculant le ratio de contraste des paires de variables de chaque thème.

### EF-16 — Couverture de test de chaque élément d'IHM
- **V-UI-1** — Tout champ (`input`), bouton (`button`), sélecteur (`select`) et lien d'action (`a[href]`)
  des vues a un **identifiant unique** (`id`), nécessaire à son test. *Vérifié par* : méta-test
  `ai-ui-tests/tests/unit/ihm-coverage.test.js` qui parse les templates et échoue si un élément
  interactif n'a pas d'id ou si un id est dupliqué.
- **V-UI-2** — Chaque élément interactif fait l'objet d'un **test unitaire dédié** : le méta-test
  génère un `it(...)` par élément qui vérifie sa présence dans le template et son câblage
  (référence dans `main.js` pour les contrôles, `href` correct pour les liens). *Vérifié par* :
  exécution de `npm run test:unit` — chaque élément produit un test vert.
- **V-UI-3** — Les éléments générés dynamiquement (lignes des grilles éditables EF-9, suggestions
  d'autocomplétion EF-5) sont couverts par les tests unitaires des modules `grid.js` /
  `autocomplete.js`. *Vérifié par* : tests Vitest existants.

### EF-17 — Section « Banque » : transformation de PDF en écritures à valider
Détail : [docs/traitements/banque.md](traitements/banque.md). (Plus de Drive ni d'import API.)
- La sous-section **Banque** de la vue Traitement permet à l'utilisateur d'**insérer un ou
  plusieurs PDF de relevé** (sélection multiple **ou drag & drop** sur une zone dédiée).
- L'**OCR/extraction est fait côté serveur** (`app/ocr.py`) : chaque PDF produit une **liste de
  lignes proposées**, présentées comme **écritures à valider par l'opérateur avant insertion
  en comptabilité** (aucune écriture n'est créée à l'OCR).
- La **conversion est apprise** : à chaque validation, le couple (libellé normalisé → compte) est
  enregistré ; la **liste des comptes proposés est probabiliste** (plus fréquent, avec confiance).
- Les lignes proposées sont **éditables dans cette vue** (grille EF-9) ; la **validation** insère
  l'écriture en comptabilité (`etat='brouillon'`, éditable ensuite comme les autres).

### EF-18 — Protocole de stockage = protocole client/serveur (style git)
- Le stockage est une **liste d'actions datées sur les écritures** (op + data + `ts`), côté client
  (file `change_blocks`) **et** côté serveur (journal `sync_log`) : le serveur peut donc se
  synchroniser avec un autre serveur exactement comme un client.
- **Hash chaîné par action** (comme les ids de commit git) : chaque action appliquée reçoit
  `hash = SHA1(hash_précédent | op | data_canonique | ts)` ; le serveur expose son `head`.
  La synchronisation se fait par **`GET /api/sync/pull?since=<hash>`** : on ne remonte que les
  actions postérieures au hash connu — dans les deux sens (client↔serveur, serveur↔serveur).
- **Règles de merge simples** :
  - modification d'une même écriture → on prend la **dernière** (last-write-wins par `ts`) ;
  - double suppression → **no-op** (rien à faire) ;
  - double ajout → on **insère deux fois** (indétectable, on ajoute).
- **V-SYNC-1** — Chaque écriture/action a un hash chaîné vérifiable. *Vérifié par* : test backend —
  recompute de la chaîne sur `sync_log`, `head` = dernier hash.
- **V-SYNC-2** — `GET /api/sync/pull?since=<hash>` ne renvoie que les actions après ce hash.
  *Vérifié par* : test backend.
- **V-SYNC-3** — Merge LWW : update avec `ts` plus ancien ignoré, plus récent appliqué.
  *Vérifié par* : test backend + test unitaire client (`merge.js`).
- **V-SYNC-4** — Double suppression = no-op ; double ajout = deux insertions. *Vérifié par* : tests.

### EF-19 — Sous-section « Documents » : pipeline OCR → LLM (tools) → brouillons
Détail : [docs/traitements/documents.md](traitements/documents.md).
- L'utilisateur dépose **tous les documents comptables** (drag & drop, sélection multi-fichiers
  ou sélection de répertoire) dans la sous-section « Documents » de la vue Traitement.
- Pipeline serveur (`app/pipeline.py`) : **OCR** du document (couche texte, puis PaddleOCR
  hors ligne), puis **LLM** qui pilote via des **tools** : `ocr_pdf(nom)` (l'OCR est un tool du
  LLM) et `proposer_compte(label)` qui interroge l'**apprentissage** (validations passées du client :
  fournisseur → compte, avec confiance).
- Sortie : des **écritures en brouillon** (statut `propose`), aucune insertion en compta avant
  validation opérateur (comme EF-17).

### EF-20 — Lien document ↔ écriture et retour de validation enrichi
- **Champ de lien** : table `documents` (id, filename, fournisseur, contenu) + colonne
  `ecritures.document_id` (schéma v6, migration déclarée EF-10). (`piece_ref` reste un texte
  libre FEC, ce n'est pas un lien.)
- **Retour de validation** (`POST /api/banque/lignes/<id>/valider`) : contient la ligne validée,
  l'écriture créée, **tous les éléments (documents) du même fournisseur** et les **écritures
  liées** (compte fournisseur avec `document_id` renseigné) — recherche faite par le serveur.
- **À défaut d'éléments**, le LLM interprète la facture (pipeline EF-19) pour produire les lignes.
- **V-LIEN-1** — `ecritures.document_id` existe et est renseigné à la validation. *Vérifié par* :
  test backend — après validation, l'écriture a un `document_id` et la réponse contient
  `documents_fournisseur` et `ecritures_liees`.

### EF-21 — Pièce jointe enrichie et anti-doublons (écritures issues des documents)
- Chaque écriture issue d'un document porte : `piece_ref` = **nom du fichier**, `piece_binaire` =
  le **PDF réduit en noir et blanc, taille écran**, `piece_json` = le **JSON OCRisé** des lignes,
  `piece_hash` = **SHA-256 du fichier** (schéma v7).
- **Duplicata** : si l'opérateur remet une pièce dont le hash existe déjà dans `ecritures.piece_hash`
  → réponse HTTP 200 avec `duplicata: true`, la ligne passe en statut `duplicata`, **aucune écriture
  n'est créée** (modifié en v2.3/EF-22 : plus de rejet 409). *Vérifié par* : test backend — 2e
  validation du même PDF → 200, `duplicata: true`, aucune écriture insérée.
- **Doublon** : si l'écriture générée est très similaire à une écriture déjà validée (même date,
  même montant, même fournisseur/client) → la réponse contient `doublon: true` (indiqué, non
  rejeté). *Vérifié par* : test backend.

### EF-22 — Tableau des écritures proposées (vues Banque/Documents)
- Colonne **état** à 5 valeurs : `brouillon` (proposé), `valide`, `erroné`, `doublon`, `duplicata`.
- **Lien PJ** par ligne : affiche la pièce transformée (PDF NB réduit) — `GET /api/banque/lignes/<id>/piece`.
- **Bouton** pour passer l'écriture en `valide` ou la remettre en `brouillon`
  (`POST /api/banque/lignes/<id>/etat`). La validation marque `duplicata` (pas d'écriture créée)
  ou `doublon` (écriture créée avec cet état) selon EF-21.
- Relevé bancaire, facture vente/achat, note de frais : **même interface**, une **combo box**
  indique le type de document au LLM (champ `type_document` transmis au pipeline).
- Un document peut générer **plusieurs écritures** (ex. TVA) : une par ligne proposée.
- **V-ETA-1** … *Vérifié par* : tests backend (états, endpoint etat, endpoint piece, type_document transmis).

### EF-23 — Interface MCP de contrôle de l'application par un LLM externe
- L'application expose un **serveur MCP** (Model Context Protocol) permettant à un LLM externe
  de **saisir, vérifier et traiter** les données comptables de l'application.
- **V-MCP-1** — Le serveur MCP annonce ses capacités (`tools/list`) couvrant **toutes les
  fonctions** de l'application : écritures (créer/modifier/supprimer/lister), comptes, exercices,
  journaux, utilisateurs, clients, imports FEC, pipeline documents (OCR → LLM → validation),
  traitements (grand livre, compte de résultat, liasse, IS, TVA), cerfa/EDI, thèmes, sync.
  *Vérifié par* : test — chaque endpoint `/api/*` public est mappé à au moins un outil MCP.
- **V-MCP-2** — Chaque outil déclare un **schéma JSON d'entrée** (arguments typés, obligatoires
  renseignés) et un schéma de sortie ; un appel avec arguments invalides est rejeté avec une
  erreur structurée. *Vérifié par* : test — appel avec argument manquant/invalide → erreur MCP.
- **V-MCP-3** — Les appels MCP sont **soumis aux mêmes contrôles d'accès** que l'IHM
  (authentification + rôle : administrateur / expert-comptable / comptable) ; un outil interdit
  pour le rôle renvoie une erreur d'autorisation. *Vérifié par* : test — compte « comptable »
  appelant l'outil de gestion des utilisateurs → refus.
- **V-MCP-4** — Les écritures créées/modifiées via MCP passent par le **même pipeline** que
  l'IHM : idempotence (clé de déduplication), journal `sync_log` avec hash chaîné, propagation
  multi-fenêtres. *Vérifié par* : test — double appel avec la même clé d'idempotence → une seule
  écriture ; `sync_log` contient l'action hashée.
- **V-MCP-5** — Un outil de **vérification** permet de contrôler la cohérence de la base
  (ex. : écritures hors bornes d'exercice, doublons FEC, pièces sans hash) et renvoie un rapport
  structuré. *Vérifié par* : test — rapport contient les anomalies attendues sur base de test.
- **V-MCP-6** — Le transport MCP est **HTTP sur boucle locale uniquement** (127.0.0.1, cf. V-ARC-2 : jamais de stdio, jamais de port public) ;
  seules les interfaces d'administration autorisées peuvent le configurer. *Vérifié par* :
  revue de configuration — aucun port MCP ouvert hors boucle locale.

### EF-24 — Architecture cible : application locale Electron + serveur réduit + MCP en HTTP local
- L'application devient une **app locale Electron** : toute l'IHM, la base SQLite, l'édition
  hors ligne, l'OCR/LLM (PaddleOCR + modèle local) et les traitements tournent **en local**.
- Le **serveur n'a plus que 4 rôles** : connexion/authentification, **synchronisation** (protocole
  par blocs hashés existant), **backup**, **mise à jour** (version du schéma), et **passerelle
  liasse fiscale / EDI Teledec** (seul point de sortie vers l'administration fiscale).
- **V-ARC-1** — L'app Electron fonctionne **entièrement hors ligne** (aucune requête vers le
  serveur tant qu'aucune synchro n'est demandée), **après le premier téléchargement des poids**
  (EF-25, unique connexion réseau initiale). *Vérifié par* : test — démarrage sans réseau,
  édition d'écritures, génération de traitements OK.
- **V-ARC-2** — L'interface MCP (EF-23) est exposée en **HTTP sur un port local** (boucle
  localhost uniquement, ex. 127.0.0.1), jamais en stdio ni sur une interface publique.
  *Vérifié par* : test — le port MCP n'écoute que sur 127.0.0.1 ; `tools/list` répond en HTTP.
- **V-ARC-3** — La stratégie de test est conservée à l'identique (voir
  `docs/strategie-tests.md`) : pytest pour la logique métier, vitest + méta-test EF-16 pour
  l'IHM, smoke local. *Vérifié par* : les tests de référence (92 pytest + 104 vitest,
  cf. `docs/strategie-tests.md`) passent après migration.
- **Chiffrement des commits côté serveur** : les blocs de synchro ("commits") sont chiffrés
  **AES** avant stockage sur le serveur ; **les hash (SHA-1 chaînés) restent en clair** pour
  permettre la reprise de synchro (`GET /api/sync/pull?since=<hash>`) sans détenir la clé.
  **Précision (cohérence)** : dans le rôle réduit du serveur (EF-24), le serveur stocke les
  commits chiffrés (relais/backup) et **ne matérialise pas la base client en clair** : la base
  déchiffrée n'existe que côté client. Si une base serveur en clair est conservée pour un
  traitement, elle doit elle-même être chiffrée au repos, sinon le chiffrement des commits
  n'a pas de sens.
- **V-ARC-4** — La **clé AES est définie dans les réglages d'administration du serveur,
  associée à l'URL** du serveur ; elle n'est jamais transmise au client ni embarquée dans
  l'app. *Vérifié par* : test — changement de clé admin → les anciens commits deviennent
  illisibles côté serveur, les hash restent vérifiables.
- **V-ARC-5** — Le client chiffre chaque bloc avec la clé dérivée de l'URL + identifiants
  (la clé serveur reste côté serveur pour le backup ; le client utilise sa propre dérivation
  pour la synchro chiffrée de bout en bout). *Vérifié par* : test — un bloc stocké sur le
  serveur ne contient aucune donnée comptable en clair.
- **V-ARC-6** — L'**interface web classique (Flask) et l'interface Electron coexistent en
  parallèle** et servent **les mêmes templates et fichiers statiques** (`app/templates/`,
  `app/static/`) sans divergence : l'UI web reste disponible via le serveur Flask
  (admin/expert-comptable multi-clients), l'UI Electron les sert en local. Les deux partagent
  le même protocole de sync. Règle imposée : les templates n'utilisent que les deux variables
  Jinja `url_for('static', ...)` et `user`, que le rendu Electron remplace lui-même.
  *Vérifié par* : test — `renderTemplate` (electron/ui-server.js) produit un HTML sans balise
  `{{ }}` contenant les mêmes id d'éléments interactifs que le template source (méta-test
  EF-16 applicable aux deux moteurs).
- **V-ARC-7** — **Débogage du Python embarqué dans Electron** : le sous-processus Python
  launched par Electron doit être déboguable (1) hors d'Electron via `python run.py` +
  pytest, (2) dans Electron via les logs du sous-processus (`FLOW_LOG`) et
  `electron --inspect=9229` pour le main process, (3) le MCP testable à la main en HTTP sur
  127.0.0.1. Un mode debug `FLOW_DEBUG=1` dans `electron/main.js` loggue le spawn Python
  (commande, ports, chemins) et active `ELECTRON_ENABLE_LOGGING`.
  *Vérifié par* : test — `electron/main.js` contient le branchement `FLOW_DEBUG` et le lancement
  du sous-processus Python journalisé ; procédure documentée dans `docs/strategie-tests.md`.

### EF-25 — Téléchargement des poids LLM/OCR à la première exécution, avec avancement visible
- Les poids des modèles locaux (LLM GGUF, OCR PaddleOCR) sont **téléchargés à la première
  exécution** (aucun poids embarqué dans le binaire) depuis le dépôt Hugging Face indiqué.
- **V-MDL-1** — Un état par modèle est exposé (`GET /api/models`) : `not_downloaded`,
  `downloading` (avec **pourcentage 0–100**), `ready`, `error` (avec message).
  *Vérifié par* : test backend — état initial `not_downloaded`, puis `ready` après téléchargement.
- **V-MDL-2** — Le téléchargement se lance via `POST /api/models/<nom>/download` et progresse
  par paliers (octets reçus / octets totaux) ; un double lancement simultané est ignoré.
  *Vérifié par* : test backend — progression observée (0 < p < 100 pendant, 100 à la fin),
  second POST pendant le téléchargement → ignoré.
- **V-MDL-3** — L'**avancement est visible dans l'IHM** : un panneau « Modèles » liste chaque
  modèle avec une barre de progression et un statut ; la page interroge l'API pendant le
  téléchargement. *Vérifié par* : méta-test EF-16 (éléments avec id) + test backend de l'API.
- **V-MDL-4** — En cas d'échec réseau, l'état passe à `error` avec le message et le
  téléchargement peut être relancé. *Vérifié par* : test backend — fetch simulé en échec.
- **V-MDL-5** — Hors ligne, si le poids n'est pas téléchargé, les fonctions LLM/OCR
  répondent 501 avec un message indiquant de télécharger le modèle (comportement existant
  renforcé). *Vérifié par* : test backend.

### EF-26 — Base utilisateurs gérée comme une base client chiffrée + identification par `flow_api_key`
- La base des utilisateurs/clients est gérée **comme une base client** : toutes les données
  (utilisateurs, clients, écritures) sont **chiffrées avec la même clé AES**, détenue
  **côté client** — **la clé n'est jamais transmise au serveur** (le serveur stocke
  uniquement du chiffré, V-ARC-4/5 renforcé).
- **V-API-1** — L'authentification/identification se fait par **`flow_api_key`**, saisi côté
  client et transmis au serveur (header `X-Flow-Api-Key`) à chaque requête pour
  identification. *Vérifié par* : test — requête sans api_key valide → 401.
- **V-API-2** — La base des api_key acceptées est définie dans un **fichier JSON** côté serveur
  (`api_keys.json`) : chaque entrée = api_key + **liste des fonctionnalités métier** autorisées
  (ex. `ecritures`, `comptes`, `utilisateurs`, `edi`, `sync`). *Vérifié par* : test — une api_key
  sans la feature `edi` appelant l'endpoint EDI → 403.
- **V-API-3** — Le serveur ne connaît jamais la clé de chiffrement : il ne peut ni lire ni
  modifier la base utilisateurs/clients chiffrée. *Vérifié par* : test — le fichier de base
  côté serveur ne contient aucun contenu en clair.
- **V-API-4** — La gestion des utilisateurs (création/modification/suppression, EF-11) se fait
  **dans la base chiffrée côté client** ; le serveur ne sert que d'annuaire d'api_key.
  *Vérifié par* : revue + test — aucune route serveur ne modifie la base utilisateurs chiffrée.
- **V-API-5** — Une api_key compromise peut être révoquée en la retirant du fichier JSON ;
  les sessions en cours sont invalidées à la prochaine requête. *Vérifié par* : test —
  révocation puis requête avec l'ancienne clé → 401.

### EF-27 — Modèle de données serveur et script d'analyse des bases clients (clé en variable)

**Modèle de données (clarifié) :** le serveur gère **plusieurs utilisateurs** ; chaque
utilisateur a **plusieurs clients** ; chaque client a ses **écritures comptables**.
- La **base users** (par utilisateur, chiffrée EF-26) contient la **liste des clients** de
  l'utilisateur (informations légales, SIREN, base de données associée).
- La **base client** (chiffrée, synchronisée par commits) ne contient **que les écritures
  comptables** (et leurs pièces jointes) — jamais la liste des utilisateurs.

**Script d'analyse (hors serveur, aucun endpoint HTTP) :**
- **V-ANA-1** — L'analyse des bases clients se fait par un **script autonome** exécuté à côté
  du serveur (ex. `python tools/analyze.py`), jamais via une API HTTP. Il produit : statistiques
  (nb écritures, comptes, journaux, exercices par client), rapport de cohérence (équilibre
  débit/crédit, écritures hors exercice, doublons), export agrégé. *Vérifié par* : test — le
  script génère le rapport attendu sur base de test.
- **V-ANA-2** — La **clé de déchiffrement est fournie en variable d'environnement**
  (`FLOW_ANALYZE_KEY`) au lancement du script : elle n'est **jamais persistée** côté serveur
  (ni fichier de config, ni base, ni logs). *Vérifié par* : test — après exécution, aucun
  fichier serveur ne contient la clé.
- **V-ANA-3** — Sans `FLOW_ANALYZE_KEY` définie, le script refuse de lire les bases chiffrées
  (exit non nul, message « clé d'analyse non fournie »). *Vérifié par* : test — exit != 0 sans
  la variable, analyse OK avec.
- **V-ANA-4** — Le script analyse **tous les clients de tous les utilisateurs** (vue agrégée)
  ou un client précis (`--client <siren>`), en lisant directement les fichiers de `DATA_DIR` ;
  il ne lit jamais la base users en clair. *Vérifié par* : test — filtre par client + agrégation
  multi-clients.

### EF-28 — Notification quasi temps réel entre postes (sync bidirectionnelle)
- Actuellement, un poste n'apprend le commit d'un autre poste qu'au prochain **pull** (reconnexion,
  push local, démarrage). EF-28 ajoute une **notification quasi temps réel**.
- **V-SSE-1** — Le serveur expose un flux **`GET /api/sync/events?since=<head>`** (SSE,
  Server-Sent Events) : à chaque nouveau commit, tous les postes abonnés reçoivent l'événement
  avec le nouveau `head` (les blocs eux-mêmes restent tirés par `pull`, le flux ne transporte
  que les hash — cohërent avec le chiffrement V-ARC-4). *Vérifié par* : test — poste B abonné
  reçoit l'événement < 2 s après le POST de A.
- **V-SSE-2** — Côté client, à la réception de l'événement, le poste lance automatiquement
  `pullAndMerge` et re-rend l'UI **sans action manuelle**. *Vérifié par* : test d'intégration —
  2 postes, B voit l'écriture de A sans clic.
- **V-SSE-3** — En l'absence de SSE disponible (navigateur ancien), repli sur un **polling
  ≤ 5 s** de `pull?since=<head>`. *Vérifié par* : test — repli activé si `EventSource` indisponible.
- **V-SSE-4** — Le flux SSE est authentifié comme les autres endpoints (session ou
  `X-Flow-Api-Key`) et ne fuie aucune donnée en clair (seuls les hash transitent).
  *Vérifié par* : test — connexion SSE sans auth → 401.

### EF-29 — Visualisation de l'état de connexion et des opérations en attente de synchro
- **V-STA-1** — L'IHM affiche en permanence si l'application est **connectée ou non**
  (badge `conn-status` : « En ligne » / « Hors ligne »). *Vérifié par* : méta-test EF-16.
- **V-STA-2** — L'IHM affiche le **nombre d'opérations depuis la dernière synchro réussie**
  (badge `sync-status` : « Synchronisé — 0 opération en attente » ou « N opération(s) en
  attente de synchro »), mis à jour à chaque changement local et après chaque sync.
  *Vérifié par* : méta-test EF-16 + test — après ajout local hors ligne, le badge passe à 1.

## 4. Règles de gestion et cas limites

- **Édition concurrente** (deux fenêtres modifient la même écriture) : règle « dernier écrivain gagne » (last-write-wins) avec horodatage ; la modification la plus récente est propagée à toutes les fenêtres.
- La suppression d'une écriture existante reste possible et suit le même pipeline (bloc `delete_ecriture`, clé d'idempotence incluse).
- Hors ligne : l'édition fonctionne localement, la modification est en file jusqu'à la reconnexion (comportement existant).

## 5. Exigences non fonctionnelles

- Conserver le fonctionnement **offline-first** (aucune dépendance réseau pour éditer/filtrer).
- Accessibilité clavier complète pour l'édition inline et l'autocomplétion (ARIA combobox/grid selon le pattern retenu).
- Performance : filtres et autocomplétion en temps réel jusqu'à plusieurs milliers d'écritures (liste virtualisée si nécessaire).
- Aucune régression des tests existants (pytest backend, Vitest/Playwright UI).

## 6. Critères d'acceptation et tests prévus

- Tests unitaires : filtrage (journal/compte/montant, cumulatifs), **matching/tri EF-5** (préfixe > sous-chaîne > fréquence, normalisation accents/casse), clé d'idempotence (pas de doublon en file).
- Tests E2E (Playwright) : deux pages ouvertes sur le même compte — modifier une écriture dans la page A, vérifier l'affichage dans la page B ; vérifier qu'un seul bloc est envoyé au serveur avec deux fenêtres ouvertes.
- Tests backend : `update_ecriture` idempotent (deux blocs identiques → un seul état final).

## 7. Hors périmètre (pour l'instant)

- Édition en masse / copier-coller de plusieurs écritures.
- Lettrage, pointage, pièces jointes.
- Gestion de conflits avancée (édition simultanée avec fusion) — LWW suffit à ce stade.
- **Améliorations de l'apprentissage reportées** (décidées hors périmètre en v2.31, à ne pas
  réinventer) : confiance calibrée/à seuil configurable, décroissance temporelle (`updated_at`),
  feedback négatif (correction pénalisante), segmentation par signe/montant ou par `tiers_id`,
  déduplication front/back de la logique de matching, embeddings sémantiques locaux.

### EF-30 — Liasse fiscale éditable par type de société + gestion des exercices
Document fils : [traitements/liasse-fiscale-editable.md](traitements/liasse-fiscale-editable.md).

- **Type de société** stocké dans la base users (`type_societe` : `SCI_IR`, `SCI_IS`, `SAS_IS`),
  éditable depuis la vue Clients (admin / expert-comptable).
- **Liasse fiscale XML** générée selon le type de société, avec **numéros de cases officiels**
  (2050/2051/2052/2053/2065 pour l'IS, 2072-S pour la SCI à l'IR), éditable dans l'IHM
  (sous-onglet « Liasse fiscale » de la vue Traitement), **sauvegardée par exercice** côté serveur
  (table `liasses`), téléchargeable en XML, transmissible en EDI.
- **Conversion PDF → XML** d'une liasse scannée (OCR + parsing, LLM optionnel).
- **Exercices** : un seul exercice ouvert par client (date début/fin) ; écritures hors range →
  statut `erreur` bloquant les traitements ; clôture d'exercice (lecture seule, ré-ouverture
  réservée à l'administrateur) ; création de l'exercice suivant avec **écritures d'ouverture**
  automatiques (journal AN, report des soldes classes 1–5).
- Schéma client v9 (`exercices.statut`, `exercices.cloture_at`, table `liasses`).
- *Vérifié par* : `tests/test_exercices.py` (8 tests), `tests/test_liasse_fiscale.py` (9 tests),
  données de référence MIT dans `tests/data/`.

### EF-31 — Ergonomie générale de l'IHM

Objectif : rendre l'interface « irréprochable » au quotidien, sans régression offline-first.

- **Confirmations avant suppression** : toute suppression destructive (écriture, compte,
  exercice, utilisateur) demande une confirmation explicite avec le libellé de l'élément
  concerné ; la clôture d'exercice était déjà confirmée (EF-30).
- **Date du jour par défaut** dans le formulaire de saisie (`f-date` initialisée à la date
  du jour au chargement — déjà en place, à conserver).
- **États vides explicites** : chaque tableau et chaque liste affiche un message clair
  (« Aucun résultat », « Aucun élément… ») au lieu d'une zone blanche.
- **Compteur de résultats** : la vue Écritures affiche « X écriture(s) affichée(s) sur Y »
  à côté des filtres, mis à jour à chaque filtre.
- **Formatage français** : montants en `Intl.NumberFormat('fr-FR')` (2 décimales, séparateur
  d milliers), montants textuels (IS, TVA) suffixés « € », dates affichées JJ/MM/AAAA hors
  champs de saisie (les champs `date` restent en ISO, requis par le navigateur).
- **Navigation clavier des onglets** : pattern ARIA tablist complet — `aria-controls` sur
  chaque onglet, flèches gauche/droite + Début/Fin pour déplacer l'onglet actif, raccourcis
  Ctrl/Cmd+1…9 pour activer directement les onglets visibles.
- **Lien d'évitement** « Aller au contenu » en tête de page (focus visible) pour sauter
  l'en-tête et la barre d'onglets.
- **Export CSV de la vue filtrée** : bouton dans la barre de filtres ; exporte les écritures
  actuellement filtrées (séparateur `;`, décimale à virgule, BOM UTF-8 pour Excel,
  dates ISO 8601, en-têtes en français).
- **États de chargement** : les actions longues (analyse OCR/LLM, import FEC, synchro
  manuelle) désactivent leur bouton et changent leur libellé pendant l'opération.
- **Tri cliquable des colonnes** de la liste des écritures : clic sur l'en-tête bascule
  ascendant/descendant, indicateur ▲/▼ + `aria-sort` ; l'export CSV suit le tri affiché.
- **Pagination** de la liste des écritures : 100 lignes par page, boutons Précédent/Suivant
  désactivés aux bornes, « Page X / Y » ; les filtres remettent à la page 1.
- **Annulation Ctrl+Z applicative** (toutes les vues : Écritures, Comptes, Exercices —
  grilles et formulaires) : pile des 100 dernières opérations (insertion, modification,
  suppression) ; Ctrl+Z applique l'opération inverse en local **et** enfile le bloc de
  changement inverse (mêmes clés d'idempotence, donc sans doublon côté serveur).
  Ignoré dans les champs de saisie (undo natif du navigateur).
- **CI GitHub Actions** : `.github/workflows/tests.yml` à la racine — job `backend`
  (pip install + `pytest tests/`) et job `ui` (Vitest + Playwright headless) sur chaque
  push sur `main` et chaque pull request.
- **Formulaire de saisie en grille compacte** (2 colonnes dès que la largeur le permet) et
  **badges d'en-tête regroupés** visuellement (connexion + synchro).
- *Vérifié par* : méta-test EF-16 (nouveaux contrôles câblés : btn-page-prev/next,
  btn-export-csv), tests Vitest UI, tests E2E Playwright (tri, pagination, Ctrl+Z,
  navigation clavier des onglets, état vide, compteur, export CSV).

### EF-32 — Sessions d'import et relevés mensuels (relevé bancaire, facture d'achat, note de frais, facture de vente)
Document fils : [docs/traitements/imports.md](traitements/imports.md).

- Quatre types de documents partagent la **même interface** : chaque session d'import a une
  **action de récupération de la donnée** (injection de PDF ou voie numérique : API
  banque, API facture électronique type SuperPDP) qui **propose des écritures à valider** ;
  une fois validées, les écritures sont **insérées en comptabilité**.
- Chaque session met à jour un **relevé mensuel** (liste de lignes de relevé ou liste de
  factures) pour le type et la période AAAA-MM ; la liste indique s'il **reste des éléments
  à valider** (badge « N éléments à valider »).
- Chaque ligne présente **les écritures correspondantes à valider** (une ligne/facture peut
  en générer plusieurs, ex. HT + TVA).
- **Identification automatique du tiers** (fournisseur/client) depuis le JSON d'entrée ;
  si inconnu, **création possible depuis la ligne**. Tous les paramètres d'écriture sont
  modifiables avant validation.
- **Apprentissage compte + tiers à partir du JSON d'entrée** (facture ou ligne bancaire) :
  proposition probabiliste à deux dimensions (contenu normalisé → compte_id, tiers_id).
- **Correction opérateur réinjectée** : si l'opérateur change le fournisseur ou le compte,
  la valeur est utilisée pour la **prochaine facture/ligne du même fournisseur/contenu**.
- **100 % côté client** (IndexedDB chiffré dans le blob de synchro, zéro connaissance serveur) :
  stores `tiers` (fournisseur | client | salarie | actionnaire, nom, nom_norm, siret,
  compte_aux), `sessions_import`, `releves_mensuels` ; champs ajoutés : `ecritures.tiers_id`,
  `releve_lignes.session_id / type_document / tiers_id / donnees_json`, `apprentissage.tiers_id`.
  Schéma local v10 (`DB_VERSION` 5 + migration `applySchemaMigrations`), modules JS
  `app/static/js/tiers.js` et `app/static/js/imports.js`. Aucun endpoint serveur ne voit
  ces données.
- *Vérifié par* : IMP-1…IMP-11 dans le document fils ; tests Vitest (sessions, relevés
  mensuels, apprentissage 2D, correction réinjectée, anti-doublon multi-sources).

### EF-33 — Vue « Tiers » (sous-sections Fournisseurs, Clients, Salariés, Actionnaires)
- **V-TRS-1** — La vue « Tiers » comporte 4 sous-sections (Fournisseurs, Clients, Salariés,
  Actionnaires) listant les tiers du type concerné en grille éditable (EF-9) avec les
  colonnes **compte auxiliaire, nom, solde, nombre d'écritures**. *Vérifié par* :
  `listerTiers(type)` (store IndexedDB `tiers` + `ecritures`) renvoie `solde` et
  `nb_ecritures` calculés ; test E2E des 4 sous-sections.
- **V-TRS-2** — **Solde** = somme débit − crédit des écritures rattachées au tiers
  (`ecritures.tiers_id`, états `valide`/`brouillon` uniquement) ; **nombre d'écritures** =
  comptage ; formatage fr-FR (EF-31). *Vérifié par* : test backend — solde exact sur base
  de test.
- **V-TRS-3** — Le **clic sur un tiers** navigue vers la vue **Écritures filtrée sur ce
  tiers** (filtre `tiers_id` ajouté à la barre de filtres EF-4, cumulatif, compteur à jour).
  *Vérifié par* : test E2E (clic → filtre appliqué, liste filtrée) + test unitaire du filtre.
- **V-TRS-4** — Création/édition/suppression d'un tiers depuis la vue (type fixé par la
  sous-section active) ; **suppression refusée si des écritures ou des lignes de relevé
  y sont rattachées** (règle EF-6). *Vérifié par* : test Vitest — `supprimerTiers` renvoie
  une erreur « référencé ».
- **V-TRS-5** — La création inline depuis une ligne de relevé (EF-32/IMP-8) et la création
  depuis la vue Tiers produisent le **même enregistrement** (anti-doublon sur `nom_norm` +
  type). *Vérifié par* : test — même id des deux côtés.
- **V-TRS-6** — Vue accessible aux 3 rôles (comptable inclus) ; onglet ajouté au menu de
  navigation. *Vérifié par* : méta-test EF-16 + test E2E.
- **V-TRS-7** — Outils MCP `lister_tiers(type)`, `creer/modifier/supprimer_tiers`,
  `ecritures_du_tiers(id)` (V-MCP-1 à jour). *Vérifié par* : tests MCP.

### EF-34 — Connecteur SuperPDP : récupération des factures achat & vente par API
Référence publique : [documentation SuperPDP](https://www.superpdp.tech/documentation/) /
[référence OpenAPI](https://www.superpdp.tech/openapi/) (API REST `https://api.superpdp.tech`,
OAuth2 `client_credentials` → Bearer, `GET /v1.beta/invoices?direction=…&starting_after_id=…`
paginé via `has_after`).

- **V-SPD-1** — 100 % **côté client** (règle d'architecture section 1) : le navigateur appelle
  directement l'API SuperPDP ; les credentials (base URL, client_id, client_secret) sont saisis
  dans l'onglet **« SuperPDP »** de la vue Traitement et stockés dans le store IndexedDB
  `connecteurs` (chiffré dans le blob de synchro, jamais transmis au serveur Flow).
  *Vérifié par* : test Vitest — aucune route `/api/*` impliquée ; méta-test EF-16.
- **V-SPD-2** — Boutons « Récupérer les factures d'achat » (`direction=inbound`) et
  « Récupérer les factures de vente » (`direction=outbound`) ; pagination complète
  (`has_after` / `starting_after_id`) jusqu'à épuisement. *Vérifié par* : test Vitest avec
  fetch injecté (2 pages).
- **V-SPD-3** — Chaque facture importée crée une **session d'import** (`source='api_facture'`)
  et **plusieurs lignes proposées groupées** (`releve_lignes.groupe_id = superpdp:<id>`) :
  `type_document` = `facture_achat`/`facture_vente`, `donnees_json` = JSON brut de la facture,
  `piece_hash` = SHA-256 de l'id externe SuperPDP. **Une facture = plusieurs écritures
  (IMP-7)** : ligne HT/produit (compte proposé par apprentissage), ligne TVA (4456 achat /
  4457 vente), ligne tiers (compte_aux du tiers, sinon 401/411) — montants signés, somme du
  groupe nulle. La **validation d'une ligne valide tout le groupe** (toutes les écritures de la
  facture sont insérées ensemble). Le **relevé mensuel** est mis à jour (IMP-1/2).
  *Vérifié par* : test Vitest (3 lignes équilibrées par facture, validation groupée).
- **V-SPD-4** — **Anti-doublon** : une facture déjà importée (même `piece_hash`) n'est pas
  réimportée (`nbDuplicata`). *Vérifié par* : test Vitest (réimport → 0 nouvelle ligne).
- **V-SPD-5** — **Tiers automatique** (IMP-8) : la contrepartie (seller/buyer) est recherchée
  dans `tiers`, créée sinon (fournisseur pour achat, client pour vente) ; **compte + tiers
  proposés par apprentissage 2D** depuis le JSON de la facture (IMP-9) ; la validation
  réinjecte la correction (IMP-10) et renseigne `ecritures.tiers_id`. *Vérifié par* : tests
  Vitest + E2E.
- **V-SPD-6** — Sans configuration, les boutons répondent « Connecteur non configuré »
  (pattern Teledec EF-14). *Vérifié par* : test Vitest.
- Implémentation : `app/static/js/superpdp.js` (fetch injectable pour tests), onglet
  `sub-superpdp` + `superpdp-table` dans `app/templates/index.html`, câblage `main.js`
  (`setupSuperPDP`, `renderSuperPDP`), colonne « Tiers » ajoutée aux grilles de lignes.

### EF-35 — Sous-section « Facture-X » : insertion de factures XML ou PDF (hors SuperPDP)
- **V-FX-1** — Nouvel onglet **« Facture-X »** dans la vue Traitement : sélection
  **multifichier** **XML ou PDF** (`accept=".xml,.pdf"`), sélection **répertoire**
  (`webkitdirectory`), **drag & drop multifichier ou répertoire** (traversée récursive
  `webkitGetAsEntry`) + combo type (`facture_achat` / `facture_vente`).
  *Vérifié par* : méta-test EF-16 + test E2E.
- **V-FX-0 (code commun)** — Une fois la facture obtenue **au format JSON**, un seul pipeline
  produit les lignes proposées : `lignesDepuisFactureJson()` (partagé SuperPDP API et
  import manuel Facture-X) + un seul rendu `renderVueLignes()` pour les 4 vues de lignes
  (Banque, Documents, SuperPDP, Facture-X) → **une seule suite de tests couvre les deux
  chemins**. *Vérifié par* : tests Vitest existants (superpdp + facturex passent par le
  même helper).
- **V-FX-2** — **XML Factur-X** (CII/UBL) parsé **côté client** (`parseFactureXXml`,
  extraction tolérante des totaux HT/TVA/TTC, vendeur/acheteur) puis découpé en **lignes
  groupées HT + TVA + tiers** (`groupe_id= factures:<hash>`, IMP-7) avec session
  `source='pdf'`. *Vérifié par* : test Vitest (XML CII → 3 lignes équilibrées).
- **V-FX-3** — Bouton **« Analyser PDF (OCR/LLM serveur) »** : envoie les PDF au proxy zéro
  rétention `POST /api/banque/ocr` (rien n'est stocké serveur) ; les lignes reconnues
  alimentent le même groupe de lignes proposées. *Vérifié par* : test E2E avec PDF mocké.
- **V-FX-4** — **Toute ligne non validée est surlignée en rouge** (classe
  `ligne-non-validee` tant que `statut != 'valide'`), en plus du surlignage
  `groupe-desequilibre` si le groupe n'est pas soldé. *Vérifié par* : test Vitest
  (`groupesDesequilibres`) + test E2E (classe présente/absente après validation).
- **V-FX-5** — Édition libre de tous les champs (IMP-11) + bouton « ＋ » pour ajouter une
  ligne au groupe ; validation groupée (IMP-7). *Vérifié par* : tests existants.
- Implémentation : `app/static/js/facturex.js`, onglet `sub-facturex` + `facturex-table`,
  câblage `main.js` (`setupFactureX`, `renderFactureX`), CSS `ligne-non-validee`.

### EF-36 — Sous-section « Notes de frais » (salarié / gérant / associé)
Même style que Facture-X, éléments communs mutualisés : drop **répertoire ou multifichier**
(`fichiersDepuisDataTransfer`, commun), OCR/LLM serveur (`/api/banque/ocr`, zéro rétention),
rendu commun `renderVueLignes`, édition libre (IMP-11), validation groupée (IMP-7),
apprentissage 2D (IMP-9/10), rouge tant que non validé (V-FX-4).

- **V-NF-1** — Onglet **« Notes de frais »** dans Traitement : sélection multifichier PDF +
  répertoire (`webkitdirectory`) + drag & drop (répertoire/multifichier) + **combo du
  salarié/gérant/associé** (tiers de type `salarie`/`actionnaire`, avec compte_aux affiché).
  *Vérifié par* : méta-test EF-16 + tests Vitest (`tiersNoteDeFrais`).
- **V-NF-2** — Bouton « Analyser (OCR/LLM serveur) » : chaque PDF → lignes OCR →
  **une ligne de charge par dépense** (débit 6xx, compte proposé par apprentissage) +
  **une ligne de remboursement** (crédit **421** salarié/gérant, **455** associé via
  `compte_aux`), groupe `notefrais:<hash>` équilibré (somme = 0). *Vérifié par* : tests
  Vitest (`importerNoteDeFrais`).
- **V-NF-3** — **Traitement comptable français des écritures** : une facture/note = **UNE
  écriture** — toutes les lignes du groupe partagent le même `ecriture_num` (groupe) et le
  même **journal** (`AC` achat, `VE` vente, `OD` note de frais, `BQ` relevé bancaire) ;
  sens PCG : achat = débit 6xx + débit 4456 (TVA déductible) + crédit 401 ; vente = débit
  411 + crédit 7xx + crédit 4457 (TVA collectée) ; note de frais = débit 6xx + débit 4456
  + crédit 421/455. *Vérifié par* : test Vitest + revue FEC (`ecriture_num`/`journal_id`).
- **V-NF-4** — Non validé = surligné rouge ; validation groupée insère toutes les lignes de
  la note en une écriture. *Vérifié par* : tests existants (renderLignes + groupesDesequilibres).
- Implémentation : `app/static/js/notefrais.js`, onglet `sub-notefrais` + `notefrais-table`,
  câblage `main.js` (`setupNoteFrais`, `renderNoteFrais`).

### EF-39 — Statut SuperPDP des factures importées et changement d'état (V-PDP-1)
- **V-PDP-1a** — À l'import, le **statut PDP** de la facture (champ `status` : received,
  validated, paid…) est stocké sur chaque ligne (`statut_pdp` + `statut_pdp_at`) et
  affiché dans une colonne **« Statut PDP »** des grilles de lignes. *Vérifié par* : test
  Vitest (import → `statut_pdp` renseigné).
- **V-PDP-1b** — Bouton **« Rafraîchir les statuts PDP »** : `GET /v1.beta/invoices/{id}`
  pour chaque facture importée (`source=superpdp:<id>`), met à jour `statut_pdp`.
  *Vérifié par* : test Vitest avec fetch injecté (`statutFacture`, `rafraichirStatutsPDP`).
- **V-PDP-1c** — **Changer l'état d'une facture déjà importée** : (1) état local de la
  ligne modifiable inline (colonne « État » : brouillon/valide/erreur/doublon/duplicata) ;
  (2) si `duplicata` → bouton **« ↺ »** régénère le groupe (EF-38) ; (3) le statut PDP
  reste lisible/rafraîchi indépendamment. *Vérifié par* : tests Vitest + E2E.
### EF-40 — Pipeline d'import unique et niveaux d'affectation (V-PIPE-1)
- **V-PIPE-1a** — **Un seul pipeline** (`app/static/js/import-pipeline.js`) pour toutes les
  sources : relevé bancaire PDF, Facture-X (XML parsé local / PDF via OCR-LLM serveur),
  notes de frais PDF, SuperPDP (API). Étapes communes : session d'import → document
  attaché (store `documents`, `document_id` sur chaque ligne, recopié sur l'écriture à la
  validation → lien PJ) → lignes proposées groupées (`groupe_id`) → relevé mensuel.
  *Vérifié par* : tests Vitest communs (superpdp/facturex/notefrais empruntent le même cœur).
- **V-PIPE-1b** — **Niveaux d'affectation** : **facture et note de frais → au niveau du
  GROUPE** (une proposition compte/tiers calculée depuis le contenu du document,
  appliquée à la ligne charge) ; **relevé bancaire → par LIGNE du relevé** (chaque
  mouvement a sa propre proposition libellé→compte, et chaque ligne du relevé devient
  une écriture mono-ligne, distincte d'une ligne d'écriture comptable d'une facture).
  *Vérifié par* : tests Vitest (proposition groupe vs ligne).
### EF-41 — TVA intracommunautaire (V-INTRA-1/2)
- **V-INTRA-1** — À l'import d'une **facture d'achat**, si la contrepartie est **UE hors FR**
  (`estIntracom` : préfixe du n° TVA ou code pays UE ≠ FR), le groupe est marqué
  `intracom` et l'autoliquidation est générée : ligne TVA au **44552 (débit)** + ligne
  **4452 (TVA due intracommunautaire, crédit)** ; le fournisseur (401) est soldé au **HT**
  (la TVA UE n'est pas payée au fournisseur). Groupe équilibré (somme = 0).
  *Vérifié par* : tests Vitest (détection DE/ES vs FR, 4 lignes équilibrées).
- **V-INTRA-2** — Vue TVA : `tva_deductible` inclut 44566/44571 **et 44552** ;
  `tva_due_intracom` = solde crédit 4452 ; **TVA à payer = collectée (4457) + due
  intracom (4452) − déductible**. *Vérifié par* : test Vitest de `tva()`.
- **V-PDP-2 (read-only SuperPDP)** — Flow **ne pousse jamais** de statut vers SuperPDP
  (aucun POST de statut côté client). À l'inverse, la **compta s'adapte** aux changements
  d'état lus lors du rafraîchissement : facture **refusée ou rejetée** (`fr:210`,
  `fr:213`, achat comme vente) → toutes les lignes du groupe passent en `statut='erreur'`
  et toutes les écritures du groupe en `etat='erreur'` (elles sortent des traitements
  bloqués, EF-30) jusqu'à décision de l'opérateur (suppression via le lien « Écritures »,
  ou remise en état) ; facture **payée** (`fr:212`) → affichée dans « Statut PDP »,
  sans écriture supplémentaire. *Vérifié par* : test Vitest (fr:210 → lignes + écritures
  en erreur, comptage par groupe).

### EF-42 — Lettrage banque ↔ facture (appairage d'écritures, bidirectionnel)
- **V-LET-1** — Le lettrage est porté par les **écritures** (champs `lettre_avec`
  (ecriture_num/groupe de la facture), `lettre_montant`, `lettre_statut`
  `propose|valide|refuse`, `lettre_type` `exact|partiel|multiple`) sur les lignes et
  recopié sur les écritures — **aucun store dédié**. *Vérifié par* : tests Vitest.
- **V-LET-2** — **Bidirectionnel** : facture arrivée avant le relevé → à l'import du groupe,
  matching sur les lignes bancaires existantes (même tiers, crédit, ±90 j, non lettrées) ;
  relevé arrivé avant la facture → à l'import de la ligne, matching sur les factures
  ouvertes (solde restant > 0). Types : `exact` (±0,01 €), `partiel`, `multiple` (somme de
  lignes = solde). *Vérifié par* : tests Vitest (les deux sens, partiel, multiple, hors fenêtre).
- **V-LET-3** — **« Valider » une ligne = valider l'écriture ET le lettrage** (même geste) :
  l'écriture bancaire (journal BQ) est insérée avec `lettre_avec` et `lettre_statut='valide'` ;
  l'écriture facture n'est pas modifiée (compta figée). Boutons « ✓ lettrer » / « ✗ » pour
  valider/refuser une proposition sans créer d'écriture. *Vérifié par* : tests + E2E.
- **V-LET-4** — Solde facture = TTC (ligne tiers) − lettrages validés ; si la facture est
  refusée côté PDP (fr:210/213), ses lettrages repassent à `refuse` (V-PDP-2).
  *Vérifié par* : tests Vitest (`refuserLettragesDuGroupe`).
- Implémentation : `app/static/js/lettrages.js`, câblage dans `import-pipeline.js` (les deux
  sens à l'import), colonne « Lettré » + actions dans `renderLignes` (`main.js`).

### EF-37 — Lien facture validée → vue Écritures de l'opération (V-LIEN-2)
- **V-LIEN-2a** — À côté de chaque ligne/facture possédant un `groupe_id`, la grille des
  lignes propose un lien **« Écritures »** (`#ecritures?groupe=<groupe_id>`). *Vérifié par* :
  méta-test EF-16 + test E2E.
- **V-LIEN-2b** — Le clic bascule sur la vue **Écritures** avec le filtre
  `filters.groupe_id` posé : seules les écritures du groupe sont listées, **surlignées**
  (classe `ecriture-liee`), avec un compteur « Groupe … — N écriture(s) affichée(s) » ;
  le bouton reset lève le filtre. L'opérateur peut alors **éditer ou supprimer** les
  écritures (édition inline EF-1/EF-9, suppression avec confirmation EF-31) après une
  validation par erreur. *Vérifié par* : test Vitest (`ecrituresDuGroupe`) + test E2E
  (clic → filtre appliqué, lignes surlignées).

### EF-38 — Régénération d'un groupe après suppression (V-REG-1)
- **V-REG-1** — Chaque groupe de lignes propose un bouton **« ↺ »** : si les écritures du
  groupe ont été supprimées (via le lien « Écritures », EF-37), les lignes du groupe sont
  **régénérées depuis le `donnees_json` source** (même pipeline `lignesDepuisFactureJson` :
  HT + TVA + tiers, compte/tiers reproposés) et remises au statut `propose` ; le relevé
  mensuel est recalculé. Si des écritures du groupe existent encore, la régénération est
  **refusée** avec un message invitant à les supprimer d'abord. *Vérifié par* : test E2E
  (suppression → ↺ → lignes de retour à « proposé », groupe rééquilibré) + tests Vitest
  du pipeline commun.

### EF-41 — Gestion des devises étrangères (comptabilisation en EUR)
Document fils : [traitements/devises.md](traitements/devises.md) (DEV-1…DEV-8, références légales officielles).

- **Cadre légal** : art. L123-22 C. com. (documents comptables en euros) ; règlement ANC
  n°2014-03 Titre IV (conversion au taux de la date d'opération, art. 321-1 ; réévaluation
  au cours de clôture, art. 321-5, écarts 476/477 ; écart au dénouement en résultat,
  art. 322-1, comptes 666/767) ; art. 38-4 CGI (pertes latentes déduites extra-comptablement) ;
  art. A.47 A-1 LPF + arrêté du 29/07/2013 (FEC : champs Montantdevise/Idevise, code ISO 4217) ;
  cours de référence Banque de France / BCE.
- **100 % côté client** (IndexedDB, chiffré dans le blob de synchro) : store `taux_change`
  (devise ISO 4217, date, taux, source — saisie manuelle, l'app reste offline-first) ; champs
  `devise`, `montant_devise`, `taux_change` sur `ecritures` et `releve_lignes` (défaut
  `EUR`/null → comportement actuel inchangé) ; bump de version du schéma local + migration.
- **Conversion à l'import** : si `currency_code ≠ EUR` (Factur-X `import-pipeline.js`,
  SuperPDP), convertir HT/TVA/TTC en EUR au taux du jour (table `taux_change`, sinon saisie
  opérateur obligatoire) et stocker montant d'origine + taux sur chaque ligne/écriture.
- **Vues** : colonnes Devise / Montant devise / Taux dans les grilles de lignes et
  d'écritures ; panneau de gestion des taux ; filtre par devise.
- **Écarts de change** : bouton « Écarts de change de clôture » dans la vue Exercices
  (réévaluation des comptes auxiliaires 401/411 en devise au cours de clôture → 476/477) ;
  écart réalisé 666/767 au règlement/lettrage.
- **Export FEC** : renseigner `Montantdevise` et `Idevise` quand `devise ≠ EUR`.
- *Vérifié par* : tests Vitest (conversion, écarts de clôture, export FEC, migration de schéma).

### EF-43 — Apprentissage libellé → compte : match exact puis flou par tokens (V-MATCH-1…4)

Remplace le repli « sous-chaîne » historique (v2.31). Même algorithme côté serveur
(`app/releve.py`), côté client (`app/static/js/documents-store.js`, `imports.js`) et côté
app locale (`electron/label-match.js`).

- **V-MATCH-1** — **Match exact d'abord** : clé = `label_norm` (NFKD, ASCII, minuscules, espaces
  normalisés) ; le compte le plus fréquent pour ce libellé est proposé, confiance = `nb / total`
  du libellé. Rétrocompatible avec les apprentissages existants (la clé n'a pas changé).
  *Vérifié par* : `tests/test_releve_matching.py::test_match_exact_confiance_frequence`.
- **V-MATCH-2** — **Repli flou par tokens** : les tokens sont la normalisation ci-dessus +
  suppression des chiffres, de la ponctuation et d'une liste de stop-words (articles +
  termes bancaires génériques : carte, paiement, prélèvement, virement…). « PAIEMENT CARTE
  12/03 AMAZON.FR » et « FACTURE AMAZON 123 » ont donc des tokens comparables.
  *Vérifié par* : tests unitaires de `label_tokens` / `labelTokens`.
- **V-MATCH-3** — **Similarité** = max(Jaccard sur les ensembles de tokens, ratio de séquence
  type difflib sur les tokens triés joints) ; seuil `SEUIL_FLOU = 0.5`. Score(compte) =
  Σ `nb × similarité` sur les libellés au-dessus du seuil ; confiance = `score / Σ nb` des
  libellés retenus, bornée à 1. *Vérifié par* :
  `tests/test_releve_matching.py::test_flou_chiffres_et_ponctuation`,
  `test_flou_permutation_tokens`, `test_flou_sous_seuil_ne_match_pas`.
- **V-MATCH-4** — Aucun match (exact ni flou) → `compte_id = null`, confiance 0 (pas de
  proposition hasardeuse). *Vérifié par* : `test_flou_sous_seuil_ne_match_pas`.

### EF-44 — Proposition de compte à la demande par chaîne LLM externe (V-LLM-1…5)

Bouton **« ✨ LLM »** sur chaque ligne proposée (vues Banque/Documents), application Electron
uniquement : le renderer appelle l'IPC `flow:proposition-llm`, le process main exécute une
**chaîne LLM externe en tool-calling** (style LangChain, `electron/llm-chain.js`) dont les
outils sont ceux du **serveur MCP local** (127.0.0.1 uniquement, V-MCP-6), notamment le nouvel
outil **`proposer_compte`** (apprentissage local, EF-43).

- **V-LLM-1** — La chaîne boucle jusqu'à réponse finale JSON
  `{"compte_id", "confiance", "raisonnement"}` ; les appels d'outils sont exécutés via
  `tools/call` sur le MCP local avec le **rôle de l'opérateur** (V-MCP-3 s'applique).
  *Vérifié par* : `electron/llm-chain.test.js` (chaîne mockée de bout en bout, 2 étapes).
- **V-LLM-2** — **Mode mock** `FLOW_LLM_MOCK=1` : LLM scripté rejouant
  `tools/list → tools/call proposer_compte → JSON final`, pour tester toute la chaîne sans
  réseau. **Interdit hors tests/dev** (ne jamais l'activer en production).
  *Vérifié par* : `node --test electron/llm-chain.test.js`.
- **V-LLM-3** — Hors mock, le LLM externe est un endpoint **chat completions compatible OpenAI**
  configuré par variables d'environnement `FLOW_LLM_API_URL`, `FLOW_LLM_API_KEY`,
  `FLOW_LLM_MODEL_NAME` — la clé n'est **jamais persistée** ni journalisée (pattern EF-27).
- **V-LLM-4** — Hors Electron (app web), le bouton affiche un message « disponible uniquement
  dans l'application locale » et ne fait aucun appel réseau.
- **V-LLM-5** — Le résultat (compte_id, confiance, raisonnement) met à jour la ligne
  (`compte_id`, `confiance`, `raisonnement_llm`, statut `propose` si non validée) ; la
  validation opérateur enregistre ensuite l'apprentissage (EF-17/IMP-10), bouclant la boucle.
  *Vérifié par* : revue de code `main.js` (action `llm`) + test de la chaîne mockée.

### EF-48 — Multi-cabinets : plusieurs cabinets par serveur, clients et utilisateurs scoping cabinet

Modèle cible : le serveur gère **plusieurs cabinets** ; chaque cabinet possède **plusieurs
clients** et **plusieurs utilisateurs de différents types** (rôles EF-11). L'identification
regroupe **cabinet + utilisateur** (session ou `flow_api_key` EF-26) : il n'existe **pas
d'identifiant par client** — l'utilisateur connecté bascule de client au sein de son cabinet.

- **V-CAB-1** — Le serveur gère **plusieurs cabinets** : chaque cabinet a un `cabinet_id`,
  chaque utilisateur est rattaché à un seul cabinet (`users.cabinet_id`), chaque client
  appartient à un seul cabinet (`clients.cabinet_id`). *Vérifié par* : test backend — deux
  cabinets créés, leurs listes respectives isolées.
- **V-CAB-2** — Chaque cabinet possède **plusieurs clients** : la liste des clients du
  cabinet (id, société, SIREN, type de société, base associée) est stockée dans la **base users
  chiffrée du cabinet** (EF-26/EF-27), jamais en clair côté serveur. *Vérifié par* : test —
  aucun nom de client en clair dans les fichiers serveur.
- **V-CAB-3** — Chaque cabinet a **plusieurs utilisateurs de types différents** (`administrateur`,
  `expert-comptable`, `comptable` — EF-11), tous rattachés au même `cabinet_id`. *Vérifié par* :
  test backend — création de 3 utilisateurs de rôles différents dans un même cabinet.
- **V-CAB-4** — Le token d'identification porte le **couple (cabinet, utilisateur)** ; toutes
  les API scopent leurs réponses au cabinet de l'utilisateur authentifié. *Vérifié par* :
  test — requête avec le token d'un utilisateur du cabinet A sur une ressource du
  cabinet B → 403.
- **V-CAB-5** — **Seuls les utilisateurs d'un cabinet ont accès aux clients de ce cabinet** :
  `GET /api/clients`, `/api/sync*`, `/api/db` et toutes les routes métier renvoient
  exclusivement les données du cabinet de l'utilisateur authentifié — filtrage **systématique
  côté serveur**, jamais confié au client. *Vérifié par* : tests backend — accès cross-cabinet
  → 403 ; listing → uniquement les clients du propre cabinet.
- **V-CAB-6** — **Création et modification des clients selon le type d'utilisateur** :
  `administrateur` et `expert-comptable` du cabinet peuvent **créer** un client et **modifier**
  ses informations légales (société, SIREN, type de société) ; la **suppression** d'un client
  est réservée à l'`administrateur` ; le rôle `comptable` a un accès **lecture seule** à la
  liste des clients de son cabinet. *Vérifié par* : tests backend — création/modification par
  expert-comptable OK ; suppression par expert-comptable → 403 ; création/modification/
  suppression par comptable → 403.
- **V-CAB-7** — La base de données serveur, **bien que chiffrée, est par cabinet et par
  client** : **un fichier dédié par client de chaque cabinet** (ex. blob
  `data/<cabinet_id>/clients/<client_id>` dans le vault, ou base
  `data/<cabinet_id>/clients/client_<client_id>.db`), jamais de fichier mutualisé entre
  clients ni entre cabinets. Chaque blob reste chiffré AES-GCM avec une clé détenue côté
  client (zéro connaissance, V-ARC-4/5) ; les endpoints de synchro (`/api/sync*`) prennent le
  client comme paramètre et ne servent que le fichier du client demandé. *Vérifié par* :
  test — deux clients du même cabinet ont deux fichiers distincts ; le serveur ne peut lire
  aucun des deux ; pull scoping client → uniquement le blob du client demandé.
- **V-CAB-8** — Côté IHM, l'utilisateur connecté voit la **liste des clients de son cabinet**
  et peut **basculer de client** (sélecteur dans l'en-tête, à côté du nom d'utilisateur) :
  à la bascule, les blocs en attente du client courant sont d'abord poussés (`syncNow`), puis
  le blob du client visé est tiré et déchiffré (`pullAndMerge`) — sans quitter la session ni
  se réauthentifier. *Vérifié par* : test E2E — deux clients dans le cabinet, bascule A→B,
  données de B affichées, retour B→A sans perte.

### EF-49 — Teledec marque blanche : déclarations fiscales télétransmises via le partenaire EDI TELEDEC

> **DÉCISION (v2.87, corrige v2.84)** : *une seule méthodologie de calcul* = **le mapping de
> solde** : écritures → balance par compte/tiers → cases via les règles `source` des JSON
> `liasses/[id]-[millesime].json` (`liasse-map.js`). Le XML/PDF n'est que le **format de
> sortie** de ce calcul (remplace la télédéclaration TELEDEC ; TELEDEC = transport seul,
> proxy EDI existant). L'ancien calcul Python (`liasse_fiscale.py`, `tva.py`,
> `impot_societes.py`) est **remplacé** par ce mapping, pas dupliqué : les JSON deviennent
> la source unique des règles, et le rendu XML/PDF s'appuie dessus.

> **DÉCISION (v2.90)** : le mapping de solde passe au niveau **classe de comptes** : chaque
> case de liasse reçoit une règle `source` par préfixes PCG (`20*`, `6*`, `445*`, …) calée
> sur le libellé de la case (`tools/enrich_liasse_json.py`, `CLASS_RULES`) — la liasse n'étant
> qu'une re-présentation de la balance par groupes de comptes. Seules les cases réellement hors
> balance (identité, options/checkbox, références légales, saisies libres) restent
> `manuel`/`option`/`identite` avec raison explicite. Couverture mapping : **63%**
> (787/1248), 100% des cases avec `source` justifié — voir `docs/couverture-liasses-2026.md`.

> **DÉCISION (v2.91)** : chaque case non soldable reçoit une **`categorie`** dans sa spec
> (`detail-analytique`, `cession-plus-values`, `dispositif-fiscal`, `option-qualitatif`,
> `structure-participation`, `identite-periode`, `taxe-annexe`, `montant-annexe`,
> `manuel-autre`) — taguées par `tools/enrich_liasse_json.py` (`categorize`) pour le
> traitement ultérieur (saisie assistée, ventilation, pièces justificatives). Voir
> `docs/couverture-liasses-2026.md`.

> **DÉCISION (v2.93 — mode avancé, dernier recours)** : une case à cocher « Mode avancé »
> dans la liasse marque blanche rend **toute case éditable** avant transmission (ex. bug
> logiciel avec déclaration urgente). Par défaut, seules les cases `manuel` sont saisissables
> et les cases calculées restent en lecture seule (méthodologie unique, v2.87). Chaque
> surcharge est **journalisée localement** (store `liasse_saisies`, clé
> `form-millesime-exercice`) et transmise dans le payload (`surcharges: [{code, auto,
> saisie, date}]`) ; la ligne surchargée est surlignée dans la prévisualisation.
> `applyOverrides` (`liasse-map.js`) fusionne saisies et calcul sans jamais réordonner le
> calcul automatique.

> **DÉCISION (v2.94 — comparatif N/N-1)** : à chaque transmission TELEDEC réussie, un
> **snapshot** de la liasse est enregistré localement (store `liasse_snapshots`, clé
> `form-millesime-exercice` : cases, surcharges, statut, référence TELEDEC, dates d'exercice).
> La prévisualisation affiche alors une **colonne N-1** (dernier exercice antérieur déclaré pour
> le même formulaire) avec `Δ` et `%` par case (`compareSnapshots`, `liasse-map.js`) — comme
> les autres logiciels comptables, qui figent la liasse validée de chaque exercice pour
> comparer avant validation de l'année en cours.

> **DÉCISION (v2.95 — N/N-1 généralisé aux vues)** : le comparatif N/N-1 ne se limite pas
> aux liasses. À la **clôture d'un exercice**, la balance par compte est figée (store
> `vue_snapshots`, clé `soldes-<exercice>`) et la vue **Soldes** affiche une colonne
> « Solde N-1 (dates) » avec Δ par compte. Même mécanisme réutilisable pour IS, TVA, CFE/CVAE
> (`compareSnapshots` générique, `liasse-map.js`). Vues candidates par pertinence : Soldes/
> balance (fait), liasse fiscale (v2.94), compte de résultat & IS, TVA (CA3), CFE/CVAE,
> grand livre filtré ; moins pertinent : banque, recouvrement, documents.

> **DÉCISION (v2.96 — N/N-1 sur IS, TVA, CFE/CVAE)** : à la clôture d'un exercice, les
> vues IS (`traitements().cr` + `impotSocietes`), TVA et CFE/CVAE sont figées avec la
> balance (`snapshotVue` → store `vue_snapshots`, clés `is-<ex>`/`tva-<ex>`/`cfe-<ex>`) ;
> chaque vue affiche alors une ligne « N-1 (dates) » avec les valeurs N-1 et le Δ
> (`snapshotVueN1`). Vues désormais couvertes : Soldes, liasse fiscale, IS, TVA, CFE/CVAE.

> **DÉCISION (v2.97 — TVA : régimes mensuel/trimestriel + crédit reporté)** : la CA3
> accepte deux régimes (`#tva-regime`) — **mensuel** (`YYYY-MM`) ou **trimestriel**
> (`YYYY-Tn`, période = 3 mois via `moisDePeriode`/`periodeContient`). Le **crédit de TVA
> reporté** en entrée de période est repris automatiquement : chaque CA3 transmise avec succès
> est enregistrée localement (store `ca3_declarations`, clé = période) et
> `calculerCreditReporte` injecte le dernier `credit_a_reporter` antérieur dans le calcul
> (`calculerCa3(..., creditReporte)`) — plus de saisie manuelle du report.

> **DÉCISION (v2.98 — TVA en saisie manuelle)** : si la compta n'est pas à jour, la case
> « Saisie manuelle » de la CA3 permet de **surcharger collectée / déductible / crédit
> reporté** (champs pré-remplis avec les valeurs auto). La déclaration transmise porte
> `saisie_manuelle: true` + le bloc `auto` (valeurs calculées) — la surcharge est donc
> journalisée localement (`ca3_declarations`) comme pour les liasses (v2.93), et le crédit à
> reporter en sortie alimente normalement les périodes suivantes (v2.97).


Spec extraite de `aloli-partiduo/partiduo-teledec` (`doc/api/teledec.adoc`, `src/teledec/remote/*`).
Modèle retenu : **le serveur Flow ne voit jamais la payload** — il échange les credentials
OAuth2 contre un jeton et le remet au navigateur ; celui-ci appelle TELEDEC directement en TLS.

- **V-TDC-1** — Le contenu de chaque type de déclaration est défini dans des fichiers
  **côté serveur** `liasses/[id liasse]-[millesime].json` (ex. `2065-2026.json`),
  **récupérés à la volée par le serveur Flow** depuis TELEDEC : les **schémas JSON machine**
  servis par `…/service/api-doc/schemas` (`index.json`, `envelope.json`,
  `<form>-<millesime>.json` — JSON Schema draft-07 standard, voir V-TDC-13), mis en cache
  serveur **hors dépôt** (répertoire non versionné, surchargeable par env, comme
  `PARTIDUO_TELEDEC_SCHEMAS_DIR` chez Partiguo). **Pas de XLS/XLSX** : la feuille « Champs »
  des XLSX n'est qu'une référence humaine ; la version machine est le JSON. Le client ne
  reçoit et ne cache **que du JSON** (`liasses/[id]-[millesime].json` + `index.json`), servi
  par le serveur et precache par le SW. **Outil de téléchargement** :
  `tools/fetch_teledec_schemas.py` (stdlib uniquement) récupère `index.json`,
  `envelope.json` et chaque `<form>-<millesime>.json` pour toutes les liasses listées,
  dans le cache local hors dépôt (`TELEDEC_SCHEMAS_DIR`, défaut `specs/teledec/schemas`),
  avec reprise sur échec et `--force`. Test : `tests/test_fetch_teledec_schemas.py`
  (serveur HTTP local, aucune dépendance réseau).
  Exemple de contenu :
  `3310CA3-2026.json`, `DAS2-2026.json`, `2571-2026.json`) plus un `index.json` listant les
  millésimes publiés par formulaire (convention TELEDEC : `<formulaire>-<millésime>.json`).
  Ce sont des définitions de formulaires **publiques** (schémas TELEDEC) : aucune donnée
  société n'y figure ; le serveur les sert au client, qui choisit la variante du millésime
  de l'exercice (millésime = année suivant la clôture ; TVA : déduit de `period.end`).
  Chaque fichier décrit : id, libellé, endpoint, clé de bloc marque blanche, et cases
  (code, libellé, type, `source` = règle de mapping depuis comptes/écritures).
  *Vérifié par* : test Vitest — chargement de l'`index.json`, sélection du millésime,
  mapping d'un `[id]-[millesime].json`.
- **V-TDC-2** — Authentification : le serveur Flow échange `client_credentials`
  (`POST auth.partners.teledec.fr/oauth2/token`, Basic, scope `stage/…` ou `prod/…`) contre un
  jeton d'accès remis au navigateur (mémoire vive uniquement, jamais persisté) ; sur 401,
  nouveau jeton via le serveur. Les appels API (`POST /service/declaration-marque-blanche`,
  `GET /service/declaration-status`) partent **directement du navigateur** en Bearer.
  Le serveur ne stocke que les métadonnées (référence, statut, accusé). *Vérifié par* :
  test — le serveur ne reçoit jamais le bloc de déclaration.
- **V-TDC-3** — Suivi par **polling client** de `GET /service/declaration-status` tant qu'une
  déclaration est en vol (toutes les ~10-15 s) ; le callback serveur
  (`/hooks/TELEDEC/callback`, Basic) reste optionnel. *Vérifié par* : test e2e mocké.
- **V-TDC-4** — **Tous les motifs d'échec sont capturés et affichés** : états TELEDEC
  (`NotCompleted`, `ReadyToBeSent`, `Sent`, `CompleteWithErrors`, `CompleteWithWarnings`,
  `OK`, `Accepted`, `ERREUR`, `Rejected`), erreurs DGFiP du compte-rendu
  (`declarationErreurs` / `compteRendus`), et erreur de transport (réseau, 401, 5xx).
  Chaque motif est stocké avec la référence de déclaration et affiché dans l'UI.
  *Vérifié par* : tests unitaires — chaque état/motif produit un message explicite.
- **V-TDC-5** — Le **statut du serveur TELEDEC est visible uniquement à l'entrée du
  traitement Liasse** : à l'ouverture de l'onglet Traitement > Liasse, un contrôle unique
  (jeton ou `declaration-status`) affiche un bandeau « TELEDEC disponible / indisponible /
  maintenance » qui informe l'utilisateur avant de lancer une déclaration. **Aucun contrôle
  en arrière-plan** en dehors de cette entrée (pas de polling permanent du statut serveur).
  *Vérifié par* : test e2e — bandeau présent à l'ouverture de l'onglet, absent ailleurs.
- **V-TDC-6** — Zéro connaissance : la payload marque blanche (cases, montants, identité)
  n'est jamais vue ni stockée par le serveur Flow ; seuls l'accusé PDF et les métadonnées
  de suivi y sont conservés (comme `vault.add_transmission` aujourd'hui). *Vérifié par* :
  test — contenu de déclaration absent des fichiers serveur.

- **V-TDC-7** — **Découplage identifiants / déclaration** : les *identifiants* (credentials
  OAuth2 du partenariat, compte entreprise TELEDEC email/mot de passe bcrypt, identité de
  l'entreprise : SIRET, régime fiscal, forme juridique, adresse) sont gérés dans une
  configuration **séparée et chiffrée côté serveur** (jamais embarqués dans le blob client) ;
  la *déclaration* (cases, montants, périodes) est produite et envoyée **uniquement côté
  client**. Aucun fichier serveur ne mélange les deux. *Vérifié par* : test — le blob de
  synchro ne contient aucun credential TELEDEC, et les fichiers serveur ne contiennent aucune
  case de déclaration.
- **V-TDC-8** — **Indicateur de version en cas de changement en cours d'année** : si les
  millésimes publiés évoluent pendant l'année (nouveau millésime ajouté, ou schéma révisé pour
  un millésime existant — détecté par `index.json` / empreinte des `[id]-[millesime].json`),
  un **badge de version** est affiché à l'entrée du traitement Liasse, à côté du statut
  TELEDEC (V-TDC-5), ex. « Millésime 2026 — schéma v2 disponible ». L'utilisateur peut
  alors re-préparer sa déclaration avec la nouvelle variante. Aucun rechargement en
  arrière-plan : la détection se fait uniquement à l'entrée de l'onglet. *Vérifié par* :
  test — changement d'`index.json` détecté à l'ouverture de l'onglet, badge affiché.
- **V-TDC-9** — **Listing des déclarations en cours** : la vue Cerfa & EDI affiche la liste
  des déclarations de l'entreprise lue directement chez TELEDEC
  (`GET /service/declarations`, scope `liste-declarations`) : formulaire, période, statut,
  référence. Le client poll cette liste à l'ouverture de la vue (pas en arrière-plan) ;
  le détail d'une déclaration passe par `declaration-status`. Côté serveur Flow, seules les
  références/statuts sont conservés. *Vérifié par* : test e2e mocké — liste affichée avec
  statuts, lien vers le détail.
- **V-TDC-10** — **Historique local des déclarations côté Flow, avec la liasse pour
  réédition, et commun à tous les canaux de transmission** (le listing *live* des
  déclarations en cours reste celui de TELEDEC, V-TDC-9) : un store local `declarations`
  (IndexedDB, chiffré dans le blob de synchro) conserve, **rattaché au client**, pour chaque
  déclaration préparée — **quel que soit le canal choisi ensuite** (Teledec marque blanche,
  EDI XML/PDF actuel via `/api/cerfa/<type>/transmettre`, ou export manuel EFI) : type de
  formulaire, client, millésime, canal utilisé, **le contenu préparé (payload JSON marque
  blanche ou XML/PDF) permettant de rééditer et re-préparer**, référence, statut final,
  accusé, motifs d'échec (V-TDC-4), dates. Piste d'audit hors ligne + rattachement client.
  Affiché dans la vue Cerfa & EDI. *Vérifié par* : test e2e — déclaration préparée hors
  ligne, transmise en XML (canal actuel) : l'historique la montre avec canal « EDI XML » ;
  idem en marque blanche : canal « Teledec ».
- **V-TDC-11** — **Fonctionnement hors ligne** : la **préparation** des déclarations
  (lecture compta locale + spec `[id]-[millesime].json` + construction du payload) se fait
  **sans internet**. Seules l'**authentification** (échange du jeton), la **transmission**
  (`declaration-marque-blanche`) et la **récupération du statut** (`declaration-status` /
  `declarations`) nécessitent internet ; hors ligne, l'UI l'indique et met la déclaration en
  file d'attente. *Vérifié par* : test e2e — préparation offline OK, envoi mis en file,
  envoyée au retour en ligne.
- **V-TDC-12** — **Testabilité hors ligne (sandbox/CI)** : toutes les URLs TELEDEC sont
  surchargeables par variables d'environnement (`TELEDEC_API_URL`, `TELEDEC_AUTH_URL`,
  `TELEDEC_SCHEMAS_URL` ou `TELEDEC_SCHEMAS_DIR` pour un cache local) ; des **fixtures**
  (XLSX de formulaire, JSON de schémas, réponses auth/status mockées) sont fournies dans
  `tests/fixtures/teledec/` ; côté e2e, Playwright intercepte les appels
  (`page.route('**/auth.partners.teledec.fr/**')`, `**/app.teledec.fr/**`) pour simuler
  jeton, transmission et statuts. Toute la suite EF-49 tourne **sans internet**.
  *Vérifié par* : pytest + Vitest + e2e passent en sandbox offline.
- **V-TDC-13** — **Décodage des schémas = JSON Schema draft-07 standard** : les fichiers
  `api-doc/schemas` sont des JSON Schema auto-descriptifs (sous-ensemble constaté sur 127
  schémas TELEDEC : `type`, `properties`, `required`, `additionalProperties`, `items`,
  `format` date/date-time/email, `minimum/maximum`, `minLength/maxLength`, `enum`, `const`,
  `pattern`, etc. ; annotations `$schema`, `title`, `description`, `x-teledec-*` ignorées).
  Flow valide avec un validateur JSON Schema standard (Ajv côté client, `jsonschema` côté
  tests serveur), sans réimplémenter de parseur. *Vérifié par* : test — un document valide et
  un document invalide contre `2065-2026.json`.
- **V-TDC-14** — **Génération des specs depuis la notice officielle de l'État** : pour chaque
  formulaire et millésime, la notice DGFiP (ex. notice 2065) est la référence légale des cases.
  Pipeline : notice PDF → extraction des cases (code, libellé, description, type) →
  `liasses/[id]-[millesime].json` (complété du `source` de mapping Flow) → **cross-validation**
  avec le JSON schema TELEDEC (`api-doc/schemas`) : tout écart (case absente d'un côté, type
  différent) lève une alerte et alimente le badge de version (V-TDC-8). La notice est
  lue hors ligne (PDF embarqué ou cache), le schéma TELEDEC seulement en ligne.
  *Vérifié par* : test — génération d'un `[id]-[millesime].json` depuis une notice fixture,
  écart notice/schema détecté.
- **V-TDC-15** — **Deux sources, deux rôles** : (1) **DGFiP** — formulaires/notices officiels
  (publics, téléchargés par `tools/fetch_cerfa_dgfip.py`) servent à **générer** les
  `liasses/[id]-[millesime].json` via `tools/generate_liasse_json.py` (extraction des cases :
  code, libellé, type) ; ces JSON dérivés d'un document public **sont commités** et servis
  au client ; (2) **TELEDEC** — schémas `api-doc/schemas` = contrat machine de l'API
  (validation/transport), **jamais commités**, fetch à la volée + cache hors dépôt
  (V-TDC-1). Les deux sont cross-validés (V-TDC-14) ; un écart alimente le badge de version.
  *Vérifié par* : test — génération d'un JSON depuis une notice fixture, écart détecté vs schéma.
- **V-TDC-16** — **Remplissage des cases depuis les écritures** : la chaîne est
  **écritures (grand livre) → balance par compte → cases**. Chaque case du
  `[id]-[millesime].json` porte une règle `source` machine, ex.
  `{ "comptes": "4457*", "sens": "credit" }` ou `{ "comptes": ["70*", "74*"], "op": "credit-debit" }`
  (mêmes règles que `COMPTE_TO_CASE_*` de `nomenclature.py`, match par préfixe décroissant).
  Le mapper client `liasse-map.js` calcule la balance depuis les écritures IndexedDB et
  produit le payload (cases arrondies à l'euro, totaux recalculés) — même principe que
  l'API Balance de TELEDEC, ici fait côté client pour la marque blanche.
  *Vérifié par* : Vitest — écritures fixtures → balance → cases remplies (ex. CA3 ligne 08 = solde crédit 4457*).
  **Exception — cerfa à détail par tiers** : DAS2 (`repetitionDAS2TV` par bénéficiaire),
  2065-bis cadres G/H, 2031-bis, 2035, 2072-S se remplissent depuis les **écritures
  groupées par tiers** (`ecrituresParTiers(ecritures, tiers)` : écritures 421/422 avec
  `tiers_id`, store `tiers`), pas depuis la seule balance agrégée.

### EF-51 — Connecteurs API dual-mode : « own » (identifiants fournis) vs « flow » (provisionnement Flow, zéro connaissance)

> **DÉCISION (v2.90)** : un connecteur API (SuperPDP, Powens…) supporte deux modes, choisis
> explicitement dans l'IHM de l'onglet connecteur :
> - **mode `own`** — l'utilisateur fournit lui-même ses identifiants (client_id/client_secret,
>   grant `client_credentials`) : comportement historique EF-34/IMP-4, inchangé ;
> - **mode `flow`** — aucun identifiant à saisir : Flow provisionne via son app « master »
>   (Option A) et les tokens reçus sont stockés **uniquement dans le coffre chiffré client**
>   (store `connecteurs`, chiffré dans le blob de synchro) : le serveur ne les garde jamais.

- **V-CONN-1** — Le store `connecteurs` porte un champ `mode` (`'own'` par défaut si absent :
  rétrocompatible avec les configurations existantes). Mode `own` : `client_id` +
  `client_secret` requis ; mode `flow` : champ `tokens` (`access_token`, `refresh_token`,
  `expires_at`) requis, aucun secret requis. *Vérifié par* : tests Vitest `saveConfig`/`getConfig`.
- **V-CONN-2** — `getToken(cfg)` : mode `own` → grant `client_credentials` (inchangé) ;
  mode `flow` → renvoie le `access_token` tant qu'il est valide, sinon grant `refresh_token`
  avec rotation (les nouveaux tokens sont réécrits dans le store chiffré).
  *Vérifié par* : tests Vitest avec fetch injecté (aucun appel réseau si token valide ;
  appel `refresh_token` + persistance si expiré).
- **V-CONN-3** — Provisionnement SuperPDP mode `flow` : `GET /api/connecteurs/superpdp/authorize-url`
  construit l'URL `/oauth2/authorize` de l'app Flow (env `SUPERPDP_CLIENT_ID`,
  `SUPERPDP_REDIRECT_URI`, `login_hint` pré-rempli avec l'e-mail de l'utilisateur Flow) ;
  `POST /api/connecteurs/superpdp/token` échange le `code` **une seule fois** côté serveur
  (env `SUPERPDP_CLIENT_SECRET`, jamais exposé au navigateur) et renvoie les tokens au
  navigateur, qui les enregistre en mode `flow` — **zéro rétention serveur**.
  *Vérifié par* : tests pytest (401 sans session, 502 sans env, échange bouchonné).
- **V-CONN-4** — Provisionnement Powens mode `flow` : `POST /api/connecteurs/powens/user`
  crée l'utilisateur Powens sous l'app console Flow (env `POWENS_CLIENT_ID/SECRET`,
  `POWENS_BASE_URL`) et renvoie son access token permanent **une fois** au navigateur
  (idem, zéro rétention) ; le consentement bancaire reste dans la webview Powens
  (DSP2, non mutualisable). *Vérifié par* : tests pytest (401/502 + bouchon).
- **V-CONN-5** — L'IHM de chaque onglet connecteur propose les deux modes (boutons radio) ;
  le mode `flow` n'affiche aucun champ secret. Le callback OAuth revient sur l'URL racine avec
  `?superpdp_code=…`, traité au démarrage de l'app (échange via V-CONN-3, enregistrement
  mode `flow`, puis nettoyage de l'URL). *Vérifié par* : test Vitest du handler de callback.
- **V-CONN-6** — Aucune route de provisioning ne stocke de credential côté serveur (proxy
  zéro rétention, comme EF-49) : les secrets d'app restent en variables d'environnement,
  les tokens ne transitent qu'une fois vers le client. *Vérifié par* : test pytest — aucune
  écriture en base/fichier après échange de code.

### EF-67 — Normalisation des imports image/PDF et visionneuse de pièce justificative embarquée

- **V-IMG-1** — Les imports acceptent **PDF, PNG, JPG/JPEG et WebP** (inputs fichier + pipeline `importerFichiers`). *Vérifié par* : test Vitest — filtre d'acceptation et branche image du pipeline.
- **V-IMG-2** — **DPI max = celui des ebooks (150 dpi)** ; **taille max = A4 (multipage)** : une image ne peut dépasser 1240×1754 px (A4 à 150 dpi). Le rendu serveur des PDF est déjà plafonné à 150 dpi / 5 pages (`vision.py`). *Vérifié par* : test Vitest — `dimensionsCible` (ratio conservé, jamais de grossissement, plafond A4).
- **V-IMG-3** — **Au stockage**, l'image qui dépasse le plafond est **réduite** (homothétie sous plafond A4 puis qualité/dimensions décroissantes sous le plafond d'octets de stockage 1 Mo) avant d'être écrite dans le store `documents` (champ `reduit`). Un PDF supérieur à 1 Mo est refusé avec un message explicite. *Vérifié par* : test Vitest — `normaliserPiecePourStockage` (plafond d'octets, refus PDF trop gros).
- **V-IMG-4** — **Avant injection LLM/OCR**, l'image est encore réduite si elle dépasse la limite d'octets LLM (2 Mo) : le blob envoyé au proxy zéro rétention `/api/banque/ocr` est la version normalisée, jamais le fichier original si celui-ci dépasse la limite. *Vérifié par* : test Vitest — `normaliserPourLlm` + test du pipeline (fetch bouchonné reçoit le blob réduit).
- **V-VIS-1** — Une **visionneuse embarquée** affiche la pièce justificative : dès qu'on **sélectionne une écriture** (clic sur sa ligne dans la grille Écritures, ou lien « PJ »), la pièce s'affiche. *Vérifié par* : test Vitest — `onRowClick` de la grille et handler `pj://` appellent `afficherPieceJustificative`.
- **V-VIS-2** — La visionneuse s'active comme une **popup** (fenêtre nommée `flow-visionneuse`, déplaçable sur un autre écran), pas comme un onglet interne. *Vérifié par* : test Vitest — `ouvrirVisionneuse` utilise `window.open('', 'flow-visionneuse', …)`.
- **V-VIS-3** — Si la popup est **déjà ouverte**, sélectionner une autre écriture la **met à jour dynamiquement** (postMessage du blob, sans rouvrir de fenêtre ni d'onglet). *Vérifié par* : test Vitest — second appel à `afficherPieceJustificative` poste un message sur la même fenêtre sans réouvrir.
### EF-68 — Détection des conflits de merge en local et compte d'attente 471

Lors du merge (pull des actions serveur, EF-18), une action distante peut entrer en conflit
avec une **opération locale non encore synchronisée** (présente dans `change_blocks`).
Jusqu'ici ces cas étaient traités silencieusement (LWW / no-op). EF-32 rend le conflit
**visible et traçable** :

- **Types de conflit détectés** (champ `merge_error` de l'écriture) :
  - `conflit_modification` : la même écriture a été modifiée des deux côtés (update local
    + update distant) ;
  - `conflit_suppression` : une écriture modifiée localement a été supprimée à distance
    (ou inversement) ;
  - `conflit_doublon` : deux ajouts identiques (même contenu canonique) côté local et distant.
- **Comportement en cas de conflit** : l'état local de l'écriture est **conservé** (pas
  d'écrasement silencieux), l'écriture passe à l'état **`conflit`** avec `merge_error` renseigné,
  et elle est **déplacée sur le compte d'attente 471** du PCG (« Comptes d'attente », créé
  automatiquement dans le plan comptable local s'il est absent, via un bloc `insert_compte`
  synchronisable). Pour `conflit_suppression` (update distant sur une écriture supprimée
  localement) et `conflit_doublon` (insert identique des deux côtés), il n'y a pas d'écriture
  locale à marquer : **l'écriture distante est (re)créée directement en état `conflit` sur le
  compte 471**. L'opération locale reste dans la file d'attente (`change_blocks`) :
  elle n'est pas perdue et sera poussée à la prochaine synchro une fois le conflit traité.
- **Notification de l'utilisateur** (trois niveaux) :
  - une **bannière** en haut de la vue Écritures signale le nombre de conflits détectés ;
  - le **compteur** de conflits est affiché à côté du badge `sync-status` (EF-29) ;
  - une **vue dédiée « Conflits »** liste chaque écriture en conflit avec le type de problème
    (`merge_error`) et permet de choisir la résolution (garder la version locale ou la version
    distante).
- **V-CFL-1** — Un update distant sur une écriture modifiée localement passe l'écriture en
  `etat='conflit'`, `merge_error='conflit_modification'`, compte 471. *Vérifié par* : test
  unitaire client (`merge.test.js`).
- **V-CFL-2** — Un update distant sur une écriture supprimée localement produit
  `merge_error='conflit_suppression'` et **recrée l'écriture distante en état `conflit` sur
  le compte 471** (et inversement pour une suppression distante d'une écriture modifiée
  localement, qui marque l'écriture locale). *Vérifié par* : test unitaire client.
- **V-CFL-3** — Un insert distant identique à un insert local produit
  `merge_error='conflit_doublon'` et **crée l'écriture distante en état `conflit` sur le
  compte 471**. *Vérifié par* : test unitaire client.
- **V-CFL-4** — Le compte 471 est créé automatiquement s'il est absent du plan local.
  *Vérifié par* : test unitaire client.
- **V-CFL-5** — Bannière + compteur + vue dédiée affichent les conflits. *Vérifié par* :
  tests Vitest UI / E2E.
