# Exigences — Espace expert-comptable (Flow)

Document fils de [l'exigence principale](../exigences-edition-ecritures.md) (EF-45).

- **Statut** : v0.2 — exigences détaillées en travail logiciel
- **Périmètre** : espace dédié aux besoins de l'expert-comptable et de son logiciel au-delà de la
  tenue comptable : révision par cycle, feuille de travail anti-blanchiment (LCB-FT), acceptation
  et maintien de mission, contrôle qualité, bascule client. Seuls les besoins ayant un rapport
  direct avec le logiciel y figurent ; les devoirs purement professionnels de l'expert-comptable
  sont notés « hors logiciel » sans être des fonctionnalités.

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
  [Légifrance](https://www.legifrance.gouv.fr/jorf/id/JORFTEXT000042659953) ;
  art. L. 561-15 du Code monétaire et financier (déclaration de soupçon à Tracfin) ; comité LBC-FT
  (règlement intérieur de l'Ordre, arrêté du 25 novembre 2020)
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

## 4. Exigences détaillées en travail logiciel

Chaque exigence précise : **Travail sur le logiciel** (vues, stores, traitements, écrans),
**Vérifié par** (tests), et **Hors logiciel** (devoir de l'expert-comptable, non implémenté).

### 4.1 Socle transverse

- **EEC-1 — Piste d'audit append-only**
  - *Travail logiciel* : nouveau store `audit_log` (schéma v11) ; hook central `logAudit(action, objetType, objetId, detail)` appelé par chaque mutation de l'espace expert-comptable et des écritures ; hash chaîné SHA-256 (`hash_precedent`) ; vue « Piste d'audit » filtrable (objet, acteur, période) en lecture seule.
  - *Vérifié par* : test Vitest (chaînage de hash, rejet de toute modification/suppression d'événement).
  - *Hors logiciel* : néant.
- **EEC-2 — Rôles et droits granulaires**
  - *Travail logiciel* : store `roles_acl` ; écran d'administration des rôles par utilisateur et par client ; filtre d'accès appliqué à chaque vue et chaque action (lecture/écriture) ; 2FA (TOTP) obligatoire pour les rôles `responsable` et `eqcr`.
  - *Vérifié par* : tests Vitest (accès refusé/autorisé selon la matrice, 2FA requis).
  - *Hors logiciel* : la désignation des collaborateurs habilités reste une décision du cabinet.
- **EEC-3 — Moteur de workflows d'approbation**
  - *Travail logiciel* : store `workflows` ; fonction `changerEtat(workflowId, nouvelEtat, acteur)` avec transitions autorisées par rôle ; badges d'état dans toutes les vues concernées ; notification SSE entre postes via `/api/sync/events` (hash uniquement, zéro connaissance).
  - *Vérifié par* : test Vitest (cycle de vie complet, transition interdite rejetée, notification émise).
  - *Hors logiciel* : néant.

### 4.2 Révision par cycle

- **EEC-4 — Cycles comptables configurables**
  - *Travail logiciel* : store `cycles` ; vue « Cycles » (bibliothèque éditable : nom, comptes concernés, programme de travail type) ; bouton « Instancier sur l'exercice » créant les feuilles de révision associées.
  - *Vérifié par* : test Vitest (instanciation sur un exercice, feuilles créées et liées).
  - *Hors logiciel* : le choix des cycles et des procédures de contrôle relève du cabinet.
- **EEC-5 — Feuille de révision**
  - *Travail logiciel* : store `feuilles_revision` ; écran de feuille (compte, assertion, pièces jointes via le store `documents` existant, conclusion préparateur, visa réviseur) ; workflow EEC-3 appliqué ; après visa, toute modification repasse la feuille à « soumis » et est tracée (EEC-1).
  - *Vérifié par* : test Vitest (création, visa, modification post-visa → retour « soumis » + trace).
  - *Hors logiciel* : le jugement professionnel porté dans la conclusion.
- **EEC-6 — Verrouillage de cycle puis d'exercice**
  - *Travail logiciel* : état `verrouille` sur cycle et exercice ; rejet de toute écriture sur un périmètre verrouillé ; réouverture réservée au rôle `responsable` avec motif obligatoire tracé dans `audit_log` ; cohérence avec la clôture d'exercice existante (EF-30).
  - *Vérifié par* : test Vitest (écriture rejetée sur cycle verrouillé, réouverture tracée avec motif).
  - *Hors logiciel* : néant.

### 4.3 Feuille de travail anti-blanchiment (LCB-FT / NPLAB)

- **EEC-7 — Fiche client LCB-FT**
  - *Travail logiciel* : store `fiches_lcb` ; écran par client (identité, bénéficiaires effectifs avec calcul du % de détention, classe de risque allégé/normal/renforcé, événements déclenchant une réévaluation, alertes PEP et pays liste GAFI saisis manuellement — offline-first) ; échéance de conservation 5 ans après fin de relation.
  - *Vérifié par* : test Vitest (calcul du bénéficiaire effectif, changement de classe tracé, alerte PEP).
  - *Hors logiciel* : l'appréciation du risque et les mesures de vigilance elles-mêmes.
- **EEC-8 — Journal des déclarations de soupçon**
  - *Travail logiciel* : store `declarations_lcb` à accès restreint (rôle `responsable` uniquement, EEC-2) ; écran de saisie (référence Tracfin, date, objet) ; **exclusion formelle de tout export FEC et de tout export client** ; test de non-régression de cette exclusion.
  - *Vérifié par* : test Vitest (ajout, contrôle d'accès, absence du store dans le flux d'export FEC).
  - *Hors logiciel* : la déclaration de soupçon elle-même sur le portail Tracfin (art. L. 561-15 CMF) et l'interdiction d'informer le client.
- **EEC-9 — Tableau de bord vigilance de la structure**
  - *Travail logiciel* : vue « LCB-FT — structure » calculant les indicateurs NPLAB (clients par classe de risque, fiches à jour/à réviser, contrôles internes réalisés) à partir de `fiches_lcb` ; export PDF/CSV pour le contrôle du comité LBC-FT.
  - *Vérifié par* : test Vitest (calcul des indicateurs sur jeu de données).
  - *Hors logiciel* : la réponse au contrôle de l'Ordre.

### 4.4 Acceptation et maintien de mission

- **EEC-10 — Lettre de mission versionnée**
  - *Travail logiciel* : store `lettres_mission` ; éditeur de lettre de mission (modèle pré-rempli par client, clause « prend effet après accomplissement des formalités déontologiques requises » — art. 163 — incluse) ; signature électronique ; versionnage et archivage horodaté ; lien client/exercice.
  - *Vérifié par* : test Vitest (création, signature, versionnage, clause présente dans le PDF).
  - *Hors logiciel* : la négociation et la signature par le client.
- **EEC-11 — Revue annuelle d'acceptation/maintien**
  - *Travail logiciel* : store `revues_acceptation` ; checklist structurée (indépendance, conflits d'intérêts, compétences, moyens, risque BC-FT lié à EEC-7) ; échéancier automatique à chaque anniversaire de la lettre de mission ; décision (acceptation / maintien sous réserve / retrait) avec motifs, tracée.
  - *Vérifié par* : test Vitest (checklist → décision enregistrée et tracée, échéance calculée).
  - *Hors logiciel* : la décision elle-même et ses conséquences (démission, information de l'Ordre).

### 4.5 Contrôle qualité (NPMQ)

- **EEC-12 — Revue de dossier multi-niveaux**
  - *Travail logiciel* : circuit de revue sur chaque dossier (préparateur → réviseur → responsable), visa EQCR distinct lorsque les critères NPMQ l'exigent ; chaque visa horodaté et tracé (EEC-1, EEC-3) ; vue de suivi des revues par dossier.
  - *Vérifié par* : test Vitest (circuit complet, visa EQCR requis selon critères, traces présentes).
  - *Hors logiciel* : le jugement du réviseur.
- **EEC-13 — Suivi des anomalies**
  - *Travail logiciel* : store `anomalies` (point, responsable, échéance, état) ; règle de blocage : un point critique ouvert bloque l'émission du rapport/liasse du dossier concerné (bouton désactivé + motif affiché).
  - *Vérifié par* : test Vitest (anomalie critique ouverte → rapport bloqué ; clôture → débloqué).
  - *Hors logiciel* : la résolution substantielle du point.
- **EEC-14 — Indicateurs du système de management de la qualité**
  - *Travail logiciel* : vue « Qualité — structure » : indicateurs NPMQ (contrôles réalisés, réclamations, actions correctives, revues EQCR) calculés depuis les stores concernés ; persistance et export.
  - *Vérifié par* : test Vitest (calcul et persistance des indicateurs).
  - *Hors logiciel* : le pilotage du SMQ par la direction du cabinet.

### 4.6 Bascule client

- **EEC-15 — Export de reprise structuré**
  - *Travail logiciel* : bouton « Exporter le dossier de reprise » par client : package chiffré (FEC + grand livre + balances + immobilisations + contrats + dossier permanent + fiche LCB-FT + lettres de mission) + checklist de reprise et accusés de réception ; généré 100 % côté client, jamais transitant en clair par le serveur.
  - *Vérifié par* : test Vitest (package généré, tous composants présents, chiffrement, aucune route serveur impliquée).
  - *Hors logiciel* : la remise effective du package au client ou au confrère.
- **EEC-16 — Journal des bascules et checklist déontologique**
  - *Travail logiciel* : store `bascules` ; vue « Bascule client » : checklist de la procédure art. 163 (information écrite du confrère sortant **avant** acceptation, lettre de mission signée, transfert du dossier, accusé de réception) avec cases à cocher horodatées et tracées ; **modèle de courrier d'information au confrère sortant** généré en PDF (l'envoi reste manuel).
  - *Vérifié par* : test Vitest (checklist enregistrée dans `bascules`, courrier généré avec les bonnes mentions, aucune étape sautée).
  - *Hors logiciel* : la responsabilité déontologique elle-même (art. 163) — écrire et envoyer le courrier, coopérer avec le confrère, saisir le Conseil régional en cas de blocage. Le logiciel ne fait qu'outiller et tracer.
- **EEC-17 — Portail de restitution RGPD**
  - *Travail logiciel* : bouton « Exporter mes données » par client : export restreint aux données de ce client (comptabilité + espace expert-comptable), chiffré, journalisé dans `audit_log`, avec registre des remises (qui, quoi, quand).
  - *Vérifié par* : test Vitest (export limité au client demandeur, chiffrement, trace dans `audit_log`).
  - *Hors logiciel* : la vérification de l'identité du demandeur et la réponse à une demande d'accès RGPD.

## 5. Hors périmètre (v0.2)

- Pas de connexion directe à Tracfin ni aux listes GAFI (offline-first ; saisies manuelles).
- Pas d'e-mail automatique au confrère sortant (courrier généré, envoi manuel).
- Pas de workflow imposant l'ordre déontologique : la checklist EEC-16 est un outil de traçabilité, pas un blocage logiciel de la responsabilité du cabinet.
- Pas de migration de données existantes (module nouveau).
