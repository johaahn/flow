# Exigences — Espace expert-comptable (Flow)

Document fils de [l'exigence principale](../exigences-edition-ecritures.md) (EF-45).

- **Statut** : v0.5 — spec logicielle uniquement ; **EEC-4 à EEC-9 implémentées** (module `app/static/js/expert.js`, schéma local v11 / DB v7, tests `ai-ui-tests/tests/unit/expert.test.js`), EEC-1..3 et EEC-10..17 en standby
- **Périmètre** : ce document est la **spec du logiciel**, pas celle du travail de
  l'expert-comptable. Chaque exigence décrit uniquement ce que Flow doit faire (vues, stores,
  traitements, tests). Les devoirs professionnels de l'expert-comptable (déclaration Tracfin,
  jugement de révision, procédure déontologique art. 163, etc.) ne figurent pas ici.

## 1. Contexte et règle d'architecture

Flow est « offline-first » et **zéro connaissance serveur** : toute la comptabilité vit côté
client (IndexedDB, chiffrée dans le blob de synchro). Cette règle s'applique intégralement à
l'espace expert-comptable :

> **RÈGLE D'ARCHITECTURE ABSOLUE** : toutes les données de l'espace expert-comptable (fiches
> LCB-FT, feuilles de révision, lettres de mission, revues qualité, journaux de bascule, piste
> d'audit) sont stockées dans de nouveaux stores IndexedDB **côté client**, chiffrées dans le
> blob AES-256-GCM de synchro. Le serveur Flask ne reçoit jamais ces données en clair : aucune
> route `/api/*` métier ne les lit ni ne les écrit. Seuls les proxys zéro rétention existants
> (OCR/LLM, EDI) sont autorisés côté serveur.

## 2. Références officielles

- **Référentiel normatif de l'Ordre des experts-comptables** (édition 2022, cadre de référence
  agréé par arrêté du 10 juin 2022) — supervision et revue de dossier (§ A30-1, A33-A35) :
  [experts-comptables.fr — Normes](http://www.experts-comptables.fr/Normes)
- **NPMQ** — norme professionnelle de management de la qualité, agréée par arrêté du 30 mai 2024 :
  [Légifrance](https://www.legifrance.gouv.fr/jorf/id/JORFTEXT000050001060)
- **NPLAB** — norme professionnelle LCB-FT, agréée par arrêté du 7 décembre 2020 (JO du 13/12/2020) :
  [Légifrance](https://www.legifrance.gouv.fr/jorf/id/JORFTEXT000042659953)
- **Code de déontologie** (art. 141 à 169 du décret n° 2012-432 du 30 mars 2012) — art. 163 :
  reprise de dossiers entre confrères :
  [Légifrance](https://www.legifrance.gouv.fr/codes/id/LEGISCTA000025599334)
- **NF X50-702** (AFNOR) — cahier des charges des applications comptables informatisées :
  [boutique.afnor.org](https://www.boutique.afnor.org/fr-fr/norme/x50702/informatique-de-gestion-comptabilite-cahier-des-charges-des-applications-co/fa023419/56983)
- **PCG — règlement ANC n° 2014-03**, art. R. 123-173 à R. 123-177 (livre-journal, grand livre,
  livre d'inventaire) : [anc.gouv.fr](https://www.anc.gouv.fr/plan-comptable-general-0)
- **FEC** — art. A. 47 A-1 du LPF et arrêté du 29 janvier 2013 modifié
- **RGPD** — règlement (UE) 2016/679

## 3. Modèle de données (côté client, schéma local v11)

| Store | Contenu clé |
|---|---|
| `audit_log` | `{ id, ts, acteur, role, action, objet_type, objet_id, detail_json, hash_precedent }` — append-only, hash chaîné |
| `roles_acl` | matrice rôle × module × client : `preparateur`, `reviseur`, `responsable`, `eqcr` |
| `workflows` | `{ id, type, objet_id, etat (brouillon→soumis→revu→valide→verrouille), historique[] }` |
| `cycles` | bibliothèque de cycles + programmes de travail par cycle |
| `feuilles_revision` | `{ id, cycle_id, exercice_id, compte, assertion, pieces[], conclusion_preparateur, visa_reviseur, ts }` |
| `fiches_lcb` | fiche LCB-FT par client : identité, bénéficiaires effectifs, classe_risque, evenements[] |
| `declarations_lcb` | journal Tracfin : `{ id, ts, reference, objet }` — accès restreint, jamais exporté dans le FEC |
| `lettres_mission` | versions signées, archivage horodaté, lien client/exercice |
| `revues_acceptation` | checklist annuelle, decision, motifs |
| `revues_qualite` | circuit de revue, visa EQCR |
| `anomalies` | registre : responsable, échéance, état, blocage_rapport |
| `bascules` | journal des bascules : confrères, documents transférés, accusés de réception, motif |

## 4. Exigences logicielles

Chaque exigence décrit **uniquement le travail sur le logiciel** : écrans/vues, stores,
traitements, et le test de vérification.

### 4.1 Socle transverse (standby)

- **EEC-1 — Piste d'audit append-only** *(standby)*
  - Store `audit_log` (schéma v11) ; hook central `logAudit(action, objetType, objetId, detail)` appelé par chaque mutation de l'espace expert-comptable et des écritures ; hash chaîné SHA-256 (`hash_precedent`) ; vue « Piste d'audit » filtrable (objet, acteur, période) en lecture seule ; aucune API de modification/suppression d'événement.
  - *Vérifié par* : test Vitest (chaînage de hash, rejet de toute modification/suppression d'événement).
- **EEC-2 — Rôles et droits granulaires** *(standby)*
  - Store `roles_acl` ; écran d'administration des rôles par utilisateur et par client ; filtre d'accès appliqué à chaque vue et chaque action (lecture/écriture) ; 2FA (TOTP) obligatoire pour les rôles `responsable` et `eqcr`.
  - *Vérifié par* : tests Vitest (accès refusé/autorisé selon la matrice, 2FA requis).
- **EEC-3 — Moteur de workflows d'approbation** *(standby ; en attendant, EEC-5 embarque un cycle d'état simplifié brouillon→soumis→valide)*
  - Store `workflows` ; fonction `changerEtat(workflowId, nouvelEtat, acteur)` avec transitions autorisées par rôle ; badges d'état dans toutes les vues concernées ; notification SSE entre postes via `/api/sync/events` (hash uniquement, zéro connaissance).
  - *Vérifié par* : test Vitest (cycle de vie complet, transition interdite rejetée, notification émise).

### 4.2 Révision par cycle (implémenté — `expert.js`)

- **EEC-4 — Cycles comptables configurables** ✅
  - Store `cycles` ; vue « Cycles » (bibliothèque éditable : nom, comptes concernés, programme de travail type) ; bouton « Instancier sur l'exercice » créant les feuilles de révision associées.
  - **Vue dédiée par cycle** : à l'ouverture d'un cycle instancié, onglet **« Comptes du cycle »** listant les comptes du périmètre (filtre sur la vue Comptes existante, même pattern que la vue Tiers EF-33) avec pour chacun : solde, nombre d'écritures de l'exercice, feuilles de révision associées (état du workflow) ; navigation vers la vue Écritures filtrée sur le compte et vers les feuilles de révision du cycle.
  - *Vérifié par* : test Vitest (instanciation sur un exercice, feuilles créées et liées ; liste des comptes du cycle avec soldes corrects).
- **EEC-5 — Feuille de révision** ✅
  - Store `feuilles_revision` ; écran de feuille (compte, assertion, pièces jointes via le store `documents` existant, conclusion préparateur, visa réviseur) ; workflow EEC-3 appliqué ; après visa, toute modification repasse la feuille à « soumis » et est tracée (EEC-1).
  - *Vérifié par* : test Vitest (création, visa, modification post-visa → retour « soumis » + trace).
- **EEC-6 — Verrouillage de cycle puis d'exercice** ✅
  - État `verrouille` sur cycle et exercice ; rejet de toute écriture sur un périmètre verrouillé ; réouverture réservée au rôle `responsable` avec motif obligatoire tracé dans `audit_log` ; cohérence avec la clôture d'exercice existante (EF-30).
  - *Vérifié par* : test Vitest (écriture rejetée sur cycle verrouillé, réouverture tracée avec motif).

### 4.3 Feuille de travail anti-blanchiment (LCB-FT / NPLAB) (implémenté — `expert.js`)

- **EEC-7 — Fiche client LCB-FT** ✅
  - Store `fiches_lcb` ; écran par client (identité, bénéficiaires effectifs avec calcul du % de détention, classe de risque allégé/normal/renforcé, événements déclenchant une réévaluation, alertes PEP et pays liste GAFI saisis manuellement — offline-first) ; échéance de conservation 5 ans après fin de relation.
  - *Vérifié par* : test Vitest (calcul du bénéficiaire effectif, changement de classe tracé, alerte PEP).
- **EEC-8 — Journal des déclarations de soupçon** ✅
  - Store `declarations_lcb` à accès restreint (rôle `responsable` uniquement, EEC-2) ; écran de saisie (référence Tracfin, date, objet) ; **exclusion formelle de tout export FEC et de tout export client** ; test de non-régression de cette exclusion.
  - *Vérifié par* : test Vitest (ajout, contrôle d'accès, absence du store dans le flux d'export FEC).
- **EEC-9 — Tableau de bord vigilance de la structure** ✅
  - Vue « LCB-FT — structure » calculant les indicateurs NPLAB (clients par classe de risque, fiches à jour/à réviser, contrôles internes réalisés) à partir de `fiches_lcb` ; export PDF/CSV.
  - *Vérifié par* : test Vitest (calcul des indicateurs sur jeu de données).

### 4.4 Acceptation et maintien de mission (standby)

- **EEC-10 — Lettre de mission versionnée** *(standby)*
  - Store `lettres_mission` ; éditeur de lettre de mission (modèle pré-rempli par client, clause « prend effet après accomplissement des formalités déontologiques requises » — art. 163 — incluse) ; champ de signature électronique ; versionnage et archivage horodaté ; lien client/exercice.
  - *Vérifié par* : test Vitest (création, signature, versionnage, clause présente dans le PDF).
- **EEC-11 — Revue annuelle d'acceptation/maintien** *(standby)*
  - Store `revues_acceptation` ; checklist structurée (indépendance, conflits d'intérêts, compétences, moyens, risque BC-FT lié à EEC-7) ; échéancier automatique à chaque anniversaire de la lettre de mission ; enregistrement de la décision (acceptation / maintien sous réserve / retrait) avec motifs, tracée.
  - *Vérifié par* : test Vitest (checklist → décision enregistrée et tracée, échéance calculée).

### 4.5 Contrôle qualité (NPMQ) (standby)

- **EEC-12 — Revue de dossier multi-niveaux** *(standby)*
  - Circuit de revue sur chaque dossier (préparateur → réviseur → responsable), visa EQCR distinct lorsque les critères NPMQ l'exigent ; chaque visa horodaté et tracé (EEC-1, EEC-3) ; vue de suivi des revues par dossier.
  - *Vérifié par* : test Vitest (circuit complet, visa EQCR requis selon critères, traces présentes).
- **EEC-13 — Suivi des anomalies** *(standby)*
  - Store `anomalies` (point, responsable, échéance, état) ; règle de blocage : un point critique ouvert bloque l'émission du rapport/liasse du dossier concerné (bouton désactivé + motif affiché).
  - *Vérifié par* : test Vitest (anomalie critique ouverte → rapport bloqué ; clôture → débloqué).
- **EEC-14 — Indicateurs du système de management de la qualité** *(standby)*
  - Vue « Qualité — structure » : indicateurs NPMQ (contrôles réalisés, réclamations, actions correctives, revues EQCR) calculés depuis les stores concernés ; persistance et export.
  - *Vérifié par* : test Vitest (calcul et persistance des indicateurs).

### 4.6 Bascule client (standby)

- **EEC-15 — Export de reprise structuré** *(standby)*
  - Bouton « Exporter le dossier de reprise » par client : package chiffré (FEC + grand livre + balances + immobilisations + contrats + dossier permanent + fiche LCB-FT + lettres de mission) + checklist de reprise et accusés de réception ; généré 100 % côté client, jamais transitant en clair par le serveur.
  - *Vérifié par* : test Vitest (package généré, tous composants présents, chiffrement, aucune route serveur impliquée).
- **EEC-16 — Journal des bascules et checklist déontologique** *(standby)*
  - Store `bascules` ; vue « Bascule client » : checklist de la procédure art. 163 (information écrite du confrère sortant **avant** acceptation, lettre de mission signée, transfert du dossier, accusé de réception) avec cases à cocher horodatées et tracées ; **modèle de courrier d'information au confrère sortant** généré en PDF.
  - *Vérifié par* : test Vitest (checklist enregistrée dans `bascules`, courrier généré avec les bonnes mentions).
- **EEC-17 — Portail de restitution RGPD** *(standby)*
  - Bouton « Exporter mes données » par client : export restreint aux données de ce client (comptabilité + espace expert-comptable), chiffré, journalisé dans `audit_log`, avec registre des remises (qui, quoi, quand).
  - *Vérifié par* : test Vitest (export limité au client demandeur, chiffrement, trace dans `audit_log`).

## 5. Tests e2e (Playwright, projet « flask »)

`ai-ui-tests/tests/e2e/us-expert-comptable.spec.ts` — 26 tests EC-01 à EC-26 couvrant le
parcours complet de l'expert-comptable : création société (exercice allongé 18 mois / < 1 an),
tenue (vente, achat, banque, filtre par état), TVA, IS, liasse fiscale, bilan, révision par
cycle (instancier, comptes du cycle, visa, verrouillage, garde-fou), LCB-FT, clôture et
ouverture d'exercice, insertion facture achat/vente (XML Factur-X), note de frais, lettrage
(solde soldé), filtre journal ACH, filtre par fournisseurs, changement de compte, effacement
d'écriture, écriture dans/hors période. + **EC-27..29** : scénarios avec le vrai FEC
`tests/data/123456789FEC20500930.txt` (~10 700 lignes) — EC-27 nouveau client + import FEC 2022
+ vérification des soldes de chaque compte via le grand livre XML de la vue Bilan ; EC-28 import
FEC + facture d'achat + relevé bancaire + lettrage (solde 401 soldé) + liasse ; EC-29 import FEC
puis contrôle cycle par cycle (instancier → viser → verrouiller les 8 cycles). Benchmark
(reporter list) : 26 tests ≈ 8,6 s (≈ 330 ms/test) ; EC-27..29 ≈ 10-15 s chacun, coût dominé par
l'import du gros FEC (timeout 120 s), pas par l'app.

## 6. Hors périmètre (v0.3)

- Pas de connexion directe à Tracfin ni aux listes GAFI (offline-first ; saisies manuelles).
- Pas d'e-mail automatique au confrère sortant (courrier généré en PDF, envoi manuel).
- Pas de workflow bloquant imposant l'ordre déontologique : la checklist EEC-16 est un outil de traçabilité, pas un blocage logiciel.
- Pas de migration de données existantes (module nouveau).
