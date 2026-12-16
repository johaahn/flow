# Exigences — Espace expert-comptable (Flow)

Document fils de [l'exigence principale](../exigences-edition-ecritures.md) (EF-45).

- **Statut** : amorcé (v0.1) — document vivant
- **Périmètre** : espace dédié aux obligations professionnelles de l'expert-comptable au-delà
  de la tenue comptable : révision par cycle, feuille de travail anti-blanchiment (LCB-FT),
  acceptation et maintien de mission, contrôle qualité, bascule client.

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

La piste d'audit (EEC-1) est le socle : elle enregistre elle-même ses événements, en append-only.

## 2. Références officielles

- **Référentiel normatif de l'Ordre des experts-comptables** (édition 2022, cadre de référence
  agréé par arrêté du 10 juin 2022) — supervision et revue de dossier (§ A30-1, A33-A35 :
  « supervision et revue de dossier s'exercent tout au long de la mission ») :
  [experts-comptables.fr — Normes](http://www.experts-comptables.fr/Normes)
- **NPMQ** — norme professionnelle de management de la qualité, agréée par arrêté du 30 mai 2024 :
  [Légifrance](https://www.legifrance.gouv.fr/jorf/id/JORFTEXT000050001060)
- **NPLAB** — norme professionnelle LCB-FT, agréée par arrêté du 7 décembre 2020 (JO du 13/12/2020) :
  [Légifrance](https://www.legifrance.gouv.fr/jorf/id/JORFTEXT000042659953) ;
  art. L. 561-15 du Code monétaire et financier (déclaration de soupçon à Tracfin) ; comité LBC-FT
  (règlement intérieur de l'Ordre, arrêté du 25 novembre 2020)
- **Code de déontologie** (art. 141 à 169 du décret n° 2012-432 du 30 mars 2012) — art. 163 :
  reprise de dossiers entre confrères (information écrite préalable du confrère sortant) :
  [Légifrance](https://www.legifrance.gouv.fr/codes/id/LEGISCTA000025599334)
- **NF X50-702** (AFNOR) — cahier des charges des applications comptables informatisées :
  [boutique.afnor.org](https://www.boutique.afnor.org/fr-fr/norme/x50702/informatique-de-gestion-comptabilite-cahier-des-charges-des-applications-co/fa023419/56983)
- **PCG — règlement ANC n° 2014-03**, art. R. 123-173 à R. 123-177 (livre-journal, grand livre,
  livre d'inventaire, tenue et contrôle des enregistrements) :
  [anc.gouv.fr](https://www.anc.gouv.fr/plan-comptable-general-0)
- **FEC** — art. A. 47 A-1 du LPF et arrêté du 29 janvier 2013 modifié (format du fichier des
  écritures comptables)
- **RGPD** — règlement (UE) 2016/679 (portail de restitution des données lors d'une bascule)

## 3. Modèle de données (côté client, schéma local v11)

Nouveaux stores IndexedDB, tous chiffrés dans le blob de synchro :

| Store | Contenu clé |
|---|---|
| `audit_log` | `{ id, ts, acteur, role, action, objet_type, objet_id, detail_json, hash_precedent }` — append-only, hash chaîné |
| `roles_acl` | matrice rôle × module × client : `preparateur`, `reviseur`, `responsable`, `eqcr` |
| `workflows` | `{ id, type (revision/lcb/mission/qualite), objet_id, etat (brouillon→soumis→revu→valide→verrouille), historique[] }` |
| `cycles` | bibliothèque de cycles + programmes de travail par cycle |
| `feuilles_revision` | `{ id, cycle_id, exercice_id, compte, assertion, pieces[], conclusion_preparateur, visa_reviseur, ts }` |
| `fiches_lcb` | fiche LCB-FT par client : identité, bénéficiaires effectifs, classe_risque, vigilance, evenements[] |
| `declarations_lcb` | journal Tracfin : `{ id, ts, reference, objet }` — accès restreint, jamais exporté dans le FEC |
| `lettres_mission` | versions signées, archivage horodaté, lien client/exercice |
| `revues_acceptation` | revue annuelle maintien de mission : checklist, decision, motifs |
| `revues_qualite` | circuit de revue, anomalies, resolutions, visa EQCR |
| `anomalies` | registre des points relevés : responsable, échéance, état, blocage_rapport |
| `bascules` | journal des bascules : confrères, documents transférés, accusés de réception, motif |

## 4. Exigences

### 4.1 Socle transverse

- **EEC-1 — Piste d'audit append-only** : chaque action (création/modification/validation/
  verrouillage/suppression) sur écritures, feuilles de révision, fiches LCB-FT, lettres de
  mission, décisions de revue, bascules est enregistrée dans `audit_log` avec acteur, rôle,
  horodatage et hash chaîné de l'événement précédent. Aucune modification ni suppression
  d'événement d'audit n'est possible. *Vérifié par* : test Vitest (ajout séquentiel, vérification
  du chaînage de hash, rejet de modification d'un événement existant).
- **EEC-2 — Rôles et droits granulaires** : matrice `roles_acl` par utilisateur et par client ;
  contrôle d'accès appliqué à chaque action (les non-autorisés ne voient ni n'éditent) ;
  authentification forte (2FA) pour les rôles `responsable` et `eqcr`. *Vérifié par* : tests
  Vitest du filtrage par rôle sur lecture et écriture.
- **EEC-3 — Moteur de workflows d'approbation** : états
  `brouillon → soumis → revu → validé → verrouillé`, transitions horodatées et tracées (EEC-1),
  notifications entre postes via le bus SSE existant. *Vérifié par* : test Vitest du cycle de vie
  complet et de l'interdiction de transition interdite.

### 4.2 Révision par cycle

- **EEC-4 — Cycles comptables configurables** : bibliothèque de cycles (achats/fournisseurs,
  ventes/clients, stocks, immobilisations, trésorerie, capitaux propres, paie, fiscal) ; chaque
  cycle porte un programme de travail type (ensemble de feuilles de révision) instanciable par
  exercice client. *Vérifié par* : test Vitest (instanciation d'un cycle sur un exercice, création
  des feuilles associées).
- **EEC-5 — Feuille de révision** : feuille liée à un compte et une assertion, avec pièces
  justificatives attachées, conclusion du préparateur, visa du réviseur, horodatage ; toute
  modification après visa rouvre le workflow (EEC-3) et est tracée (EEC-1). *Vérifié par* :
  test Vitest (création, visa, modification post-visa → retour à « soumis »).
- **EEC-6 — Verrouillage de cycle puis d'exercice** : clôture irréversible d'un cycle, puis
  clôture globale de l'exercice conforme au PCG (art. R. 123-173) ; réouverture uniquement par le
  rôle `responsable`, avec motif tracé. *Vérifié par* : test Vitest (verrouillage, rejet d'écriture
  sur cycle verrouillé, réouverture tracée).

### 4.3 Feuille de travail anti-blanchiment (LCB-FT / NPLAB)

- **EEC-7 — Fiche client LCB-FT** : par client, identification du client et des **bénéficiaires
  effectifs** (avec calcul du pourcentage de détention), **classification du risque**
  (allégé / normal / renforcé) réévaluée à chaque événement significatif, alertes PEP et pays
  figurant sur les listes GAFI. Conservation 5 ans après la fin de la relation d'affaires.
  *Vérifié par* : test Vitest (création de fiche, calcul du bénéficiaire effectif, changement de
  classe de risque tracé).
- **EEC-8 — Journal des déclarations de soupçon** : store `declarations_lcb` à accès restreint
  (rôle `responsable` uniquement) ; enregistre référence Tracfin, date, objet ; **jamais
  exporté dans le FEC** ni dans aucun export client. *Vérifié par* : test Vitest (ajout, contrôle
  d'accès, exclusion du flux d'export FEC).
- **EEC-9 — Tableau de bord vigilance de la structure** : indicateurs NPLAB (clients classés par
  niveau de risque, fiches à jour, formations du personnel, contrôles internes réalisés) pour
  justifier des mesures de vigilance auprès du comité LBC-FT de l'Ordre. *Vérifié par* : test
  Vitest du calcul des indicateurs.

### 4.4 Acceptation et maintien de mission

- **EEC-10 — Lettre de mission versionnée** : génération à partir d'un modèle, signature
  électronique, archivage horodaté, lien client/exercice ; la clause « prend effet après
  accomplissement des formalités déontologiques requises » (art. 163 du code de déontologie) est
  intégrée au modèle. *Vérifié par* : test Vitest (création, signature, versionnage, clause
  présente dans le PDF généré).
- **EEC-11 — Revue annuelle d'acceptation/maintien** : checklist structurée (indépendance,
  conflits d'intérêts, compétences, moyens, risque BC-FT) avec décision documentée
  (acceptation / maintien sous réserve / retrait) et motifs ; programmée à chaque anniversaire
  de la lettre de mission. *Vérifié par* : test Vitest (checklist complète → décision enregistrée
  et tracée).

### 4.5 Contrôle qualité (NPMQ)

- **EEC-12 — Revue de dossier multi-niveaux** : circuit préparateur → réviseur → responsable de
  mission, plus revue indépendante EQCR lorsque les critères NPMQ l'exigent ; chaque niveau visa
  séparément, tout est tracé (EEC-1, EEC-3). *Vérifié par* : test Vitest (circuit complet, visa
  EQCR requis selon critères).
- **EEC-13 — Suivi des anomalies** : registre des points relevés (responsable, échéance, état) ;
  un point critique ouvert **bloque l'émission du rapport**. *Vérifié par* : test Vitest
  (anomalie critique ouverte → export/rapport bloqué ; clôture → déblocage).
- **EEC-14 — Indicateurs du système de management de la qualité** : tableau de bord conforme à la
  NPMQ (arrêté du 30 mai 2024) : contrôles réalisés, réclamations, actions correctives, résultats
  des analyses périodiques. *Vérifié par* : test Vitest du calcul et de la persistance.

### 4.6 Bascule client (reprise de dossier)

- **EEC-15 — Export de reprise structuré** : package chiffré par client : FEC + grand livre +
  balances + immobilisations + contrats + dossier permanent + fiche LCB-FT + lettres de
  mission, avec checklist de reprise et accusés de réception. *Vérifié par* : test Vitest
  (génération du package, présence de chaque composant, chiffrement).
- **EEC-16 — Procédure de reprise déontologique (art. 163)** : workflow « bascule » : information
  écrite du confrère sortant **avant** acceptation, lettre de reprise, médiation du Conseil
  régional en cas de blocage ; journal `bascules` (qui/quoi/quand, documents transférés).
  *Vérifié par* : test Vitest (ordre des étapes imposé, enregistrement dans `bascules`).
- **EEC-17 — Portail de restitution RGPD** : remise au client de ses données via canal chiffré,
  avec registre des traitements et minimisation des données transférées (règlement UE 2016/679).
  *Vérifié par* : test Vitest (export restreint aux données du client demandeur, trace dans
  `audit_log`).

## 5. Hors périmètre (v0.1)

- Pas de connexion directe à Tracfin (la déclaration reste une procédure externe ; Flow ne fait
  que journaliser).
- Pas d'appel réseau automatique aux listes GAFI (saisie/mise à jour manuelle, offline-first).
- Pas de notification automatique au confrère sortant par e-mail (le courrier déontologique
  reste rédigé par l'expert-comptable ; Flow fournit le modèle et le journal).
- Pas de migration des données existantes de l'espace expert-comptable (nouveau module).
