# Document d'exigences — MVP rôle « client » (Flow)

- **Statut** : amorcé (v0.10) — document vivant, à mettre à jour à chaque évolution du projet
- **Date de création** : 2026-12-19
- **Périmètre** : nouveau rôle utilisateur **« client »** (dirigeant TPE/PME, non comptable) dans l'interface web Flow : facturation (devis/factures in/out, conversion devis→facture), gestion des tiers (clients/fournisseurs), catalogue produits/services avec stock marchandises, banque live read-only via Powens, notes de frais par photo, dashboard trésorerie, messagerie avec l'expert-comptable. Les déclarations fiscales (TVA, liasse, IS) restent côté cabinet (rôle expert-comptable), le client voit uniquement le montant « TVA due » en lecture.

> **RÈGLE D'ARCHITECTURE ABSOLUE — zéro connaissance serveur** (héritée de `docs/exigences-edition-ecritures.md` §1) : toute la logique métier vit **côté client en JS/IndexedDB**, chiffrée dans le blob de synchro. Le serveur Flask ne stocke que des blobs chiffrés + proxys zéro rétention. **Aucun endpoint serveur métier** : les appels externes (Powens, SuperPDP) sont faits **directement par le navigateur** avec credentials stockés en local (store `connecteurs`, chiffré), comme EF-34 (SuperPDP). Powens est appelé avec le **scope OAuth AIS uniquement** (`accounts`+`transactions`, jamais `payments`) : le client ne peut pas accorder de paiement via ce flux, et la banque bloque toute tentative PIS sur le token (cf. discussion sécurité : la licence PISP de l'agrégateur n'est qu'une capacité, la vraie barrière = scope du token + contrat).

## Historique des versions

| Version | Date | Auteur | Changements |
|---|---|---|---|
| 0.1 | 2026-12-19 | Flow | Amorce : périmètre rôle client, EF-51 à EF-60, modèle de données (schéma local v12), règles de gestion, critères d'acceptation |
| 0.2 | 2026-12-19 | Flow | Ajout EF-61 (gestion des tiers clients/fournisseurs), EF-62 (conversion devis→facture dédiée), EF-63 (stock marchandises) ; store `tiers` ; champ `devis_id` sur facture |
| 0.3 | 2026-12-19 | Flow | Ajout §4 : organisation des vues et des fichiers (convention SPA existante : onglet `tab-*`/`panel-*` + un module JS par vue) |
| 0.4 | 2026-12-19 | Flow | Implémentation v1 : stores `doc_commerciaux`/`catalogue`/`notesfrais`/`messages`/`banque_powens` (IndexedDB v9, schéma local v13), modules `commerce.js`, `catalogue.js`, `dashboard.js`, `messages.js`, `banque-powens.js`, `client-ui.js`, rôle `client` + visibilité des onglets, 7 vues + modale document ; tests unitaires Vitest (38 fichiers, 449 tests OK) |
| 0.5 | 2026-12-19 | Flow | Ajout EF-64 (thème PDF personnalisable couleur/police), EF-65 (logo client sur les PDF), EF-66 (protection serveur renforcée rôle client : pas d'accès écritures/autres clients/vues comptable-expert) avec règles V-THEME/V-LOGO/V-SEC et user-stories e2e prévues (matrice `docs/tracabilite-ef-e2e.md`) |
| 0.6 | 2026-12-20 | Flow | Ajout EF-71 (rôle « salarié » : interface notes de frais dédiée, uniquement les siennes), EF-72 (session note de frais : justificatifs PDF/PNG/JPEG conservés, HT/TTC éditables, indication + compte analytique par ligne, forfaits km/panier), EF-73 (workflow soumission → approbation client → visible compta → validation expert, listing PDF avec annexes numérotées et signature, injection dans la prédiction d'écriture et pièce attachée à l'écriture), EF-74 (compte client configure les comptes analytiques ; barème/forfaits configurables client ou expert) ; stores `sessions_nf`/`pieces_nf`/`config_nf` (schéma local v12) |
| 0.7 | 2026-12-22 | Flow | Ajout EF-75 (spécifiée, **non implémentée**) : vue « Dépôt de documents » côté client, PDF vers le serveur, catégories facture de vente / facture d'achat / relevé bancaire, affectation à un compte analytique, sélection par l'expert-comptable lors de l'import PDF |
| 0.8 | 2026-12-22 | Flow | EF-75 revue : plus de vue dédiée ni de stockage serveur de PDF — import PDF **initié par le client** dans la vue d'import existante (facture d'achat / facture de vente / relevé) ; la session amorce les propositions d'écriture par le pipeline OCR→LLM ; côté client : liste des pièces, compte analytique par pièce, retour de validité de la reconnaissance |
| 0.9 | 2026-12-22 | Flow | EF-75 complétée : **listing de toutes les sessions d'import effectuées** dans la vue d'import (traitement), avec pour chaque import le **pourcentage d'écritures validées** (validées / proposées), visible notamment par l'expert-comptable |
| 0.10 | 2026-12-22 | Flow | EF-75 **implémentée** : sous-onglet « Imports » dans la vue Traitement (visible rôle client aussi), upload PDF client/expert/comptable via le pipeline OCR→LLM existant, listing des sessions avec % validées, détail par session (pièces, compte analytique par pièce, avis de reconnaissance), répartition analytique reprise sur les écritures validées, pièce jointe EF-21 ; tests unitaires Vitest |

## 1. Contexte et objectifs

Ajouter un rôle **« client »** à côté des rôles existants (administrateur, expert-comptable, comptable — EF-11) pour couvrir le périmètre « gestion quotidienne du dirigeant », compétitif avec les offres client de Pennylane/Tiime/MaCompta (7-79 €/mois côté client) :

1. Facturer (devis PDF, conversion devis→facture, factures out avec envoi + relance + statut paiement), recevoir et **payer** des factures fournisseurs (in)
2. Gérer ses **tiers** (clients et fournisseurs : coordonnées, SIREN, IBAN, délai de paiement, compte 411/401 auto)
3. Catalogue produits/services réutilisable (modèle Pennylane : type service/marchandise, prix HT, taux TVA, unité, compte) avec **stock** pour les marchandises
3. Banque : connexion **live read-only** du compte bancaire existant via **Powens** (AIS), rapprochement automatique
4. Notes de frais : création par **photo (navigateur mobile)** ou **import image (PC)**, OCR, validation ; webapp Android en phase 2
5. Dashboard trésorerie : solde, CA, charges, TVA due, prévisionnel 30/60/90 j
6. Messagerie intégrée expert-comptable ↔ client par dossier

Hors périmètre v1 : compte pro/banque propre (phase 2, partenariat établissement de paiement), app mobile native, signature électronique de devis, paiement en ligne CB intégré (le lien de paiement PA suffit), paie complète, multi-devises avancé.

## 2. Modèle de données (100 % côté client, schéma local v13 — IndexedDB v9)

Nouveaux stores IndexedDB (DB v8) :

```js
// store "tiers" — clients et fournisseurs du client (EF-61)
{ id, type: "client"|"fournisseur"|"les_deux", raison_sociale, siren, forme_juridique, adresse, cp, ville, pays,
  email, telephone, iban, bic, delai_paiement_jours, compte (411xxx / 401xxx auto), archive: bool }

// store "catalogue" — produits/services (modèle Pennylane, help.pennylane.com art. 18620)
{ id, type: "service"|"marchandise", nom, description, prix_ht, prix_achat, tva_taux, unite, devise, compte,
  stock_qty (marchandises uniquement), stock_alerte, archive: bool }
// règle : un produit déjà utilisé dans un document ne peut pas être supprimé, seulement archivé (comme Pennylane)

// store "doc_commerciaux" — devis et factures (nom distinct du store "documents" des pièces jointes EF-20)
{ id, type: "devis"|"facture", sens: "out"|"in", numero, tiers_id, date, echeance, devis_id (facture issue d'un devis),
  lignes: [{ catalogue_id|null, description, qty, prix_ht, tva_taux, remise }],
  totaux: { ht, tva, ttc }, statut: "brouillon"|"envoye"|"paye"|"en_retard"|"recu"|"a_payer"|"converti" (devis),
  pdf_ref, paiement: { date, montant, banque_ref }|null, source: "manuel"|"superpdp"|"ocr" }

// store "notesfrais"
{ id, user_id, date, montant_ttc, tva_taux, categorie, km, photo_hash (sha256, anti-doublon),
  ocr_json, statut: "propose"|"valide"|"rembourse", piece_ref }

// store "messages" — messagerie par client (cabinet ↔ client)
{ id, client_id, from_role: "expert"|"client", from_user_id, body, doc_id|null, ts, lu: bool }

// store "banque_powens" — connexion Powens (credentials chiffrés, compte connecté)
{ id, provider: "powens", credentials (chiffré), scope: "accounts transactions", comptes: [{id, iban_masque, banque, solde}], dernier_sync }
```

Champs ajoutés aux stores existants : `ecritures.document_id` (lien facture↔écriture, existe déjà EF-20), `users.role` gagne la valeur `"client"`.

## 3. Exigences fonctionnelles

### EF-51 — Rôle utilisateur « client » et droits d'accès
- Le rôle `client` voit : Dashboard, Documents commerciaux (devis/factures), Catalogue, Banque (lecture + paiement de factures in), Notes de frais, Messagerie, Tiers (lecture + création/modification de ses propres tiers).
- Le rôle `client` ne voit **pas** : Écritures (saisie comptable), Cerfa & EDI, Traitement (bilan/IS/liasse), Comptes, Exercices, Utilisateurs.
- Le rôle `client` ne peut pas modifier les écritures ; il peut créer/modifier ses propres documents commerciaux, notes de frais, et envoyer des messages.
- V-CLI-1 : un utilisateur `client` connecté ne voit pas les onglets interdits (test e2e : absence des `tab-*` concernés).
- V-CLI-2 : tentative d'accès direct à une route/vue interdite → refus explicite (test unitaire + e2e).

### EF-52 — Vue « Documents commerciaux » (devis + factures in/out)
- Onglet dédié listant devis et factures, séparés en onglets/sections **out** (émis) et **in** (reçus), avec filtres : statut, tiers, période, type.
- Colonnes : numéro, date, tiers, total TTC, statut, échéance, actions (voir, télécharger PDF, payer si `in` et `a_payer`, relancer si `out` et `en_retard`).
- V-DOC-1 : liste filtrée correctement (test unitaire sur le filtre + e2e).
- V-DOC-2 : facture `in` depuis SuperPDP/OCR apparaît dans la section `in` avec statut `recu`/`a_payer` (e2e avec fixture).

### EF-53 — Catalogue produits/services et marchandises (modèle Pennylane)
- CRUD produit : nom, description, **type `service`/`marchandise`**, prix HT (TTC calculé auto), **taux de TVA**, unité, devise, compte comptable, archivage.
- **Marchandises (EF-63)** : prix d'achat HT, **stock suivi en quantité** (`stock_qty`, décrémenté à la validation d'une facture out de marchandise, incrémenté à la réception d'une facture in), seuil d'alerte `stock_alerte` affiché sur le dashboard.
- La sélection d'un produit dans une ligne de document reprend automatiquement nom/description/prix HT/taux TVA/unité/compte.
- La distinction service/marchandise alimente la compta : TVA sur services en compte d'attente 44574 jusqu'à encaissement (déjà géré côté traitements TVA), biens → TVA exigible à l'émission.
- V-CAT-1 : création produit + réutilisation dans une facture avec auto-remplissage (test unitaire + e2e).
- V-CAT-2 : produit utilisé dans un document → archivable mais pas supprimable (test unitaire).
- V-CAT-3 : validation facture out avec marchandise → stock décrémenté ; facture in marchandise → stock incrémenté (test unitaire).

### EF-54 — Éditeur de facture « out » et envoi
- Création facture de vente : sélection client (tiers), lignes depuis catalogue ou saisie libre (description, qty, prix HT, taux TVA, remise), totaux HT/TVA/TTC calculés en temps réel, date, échéance, conditions.
- Numérotation automatique (préfixe FA-, séquence par exercice).
- Envoi au client par email (via proxy zéro rétention serveur) + **lien de paiement** + émission via **PA (SuperPDP, outbound)** pour la facturation électronique conforme 2026-2027.
- Statuts : brouillon → envoyé → payé ; relance automatique J+7/J+15 après échéance (statut `en_retard` + email de relance).
- La validation d'une facture out génère les écritures comptables (vente 70x + TVA 4457 + client 411) dans la compta locale (réutilise le pipeline EF-19/EF-20).
- V-FACT-1 : création facture 2 lignes, totaux HT/TVA/TTC exacts (test unitaire sur le calcul, formatage fr-FR EF-48).
- V-FACT-2 : envoi → statut `envoye`, écritures générées visibles côté expert (e2e).
- V-FACT-3 : échéance dépassée → statut `en_retard` + relance envoyée (test unitaire sur la règle de relance).

### EF-55 — Devis : PDF téléchargeable uniquement
- Éditeur de devis simplifié (mêmes lignes que facture, totaux).
- **Pas d'envoi électronique, pas de signature en v1** : le devis est téléchargeable en PDF (génération client-side, `pdf.js` existant) et marqué `envoye` manuellement ou à la conversion en facture.
- La conversion devis → facture est décrite en EF-62.
- V-DEV-1 : devis → PDF téléchargé contient les mentions légales (test e2e sur le rendu PDF).
- V-DEV-2 : devis en statut `converti` après conversion (test unitaire + e2e).

### EF-56 — Paiement d'une facture « in » (fournisseur)
- Sur une facture `in` en statut `a_payer`, bouton **« Payer »** : initie un virement SEPA depuis le compte bancaire connecté (Powens) vers le fournisseur (IBAN lu sur la facture/tiers).
- ⚠️ Sécurité : Powens est appelé en **scope AIS read-only** ; le virement est préparé côté client (pain.001 généré localement) et soumis via le **propre canal de paiement de la banque du client** — Flow ne pousse aucun paiement via Powens (Powens n'a pas de scope PIS sur notre token).
- Après confirmation banque, statut facture → `paye`, écriture de règlement générée (401/512 contre 401 fournisseur).
- V-PAY-1 : génération du virement pain.001 correcte (IBAN, montant, libellé) — test unitaire.
- V-PAY-2 : après confirmation, facture `paye` + écriture de règlement (e2e mock banque).

### EF-57 — Banque live via Powens (read-only) + rapprochement
- Connexion d'un ou plusieurs comptes bancaires via **Powens**, appelée directement depuis le navigateur, **scope OAuth `accounts transactions` uniquement** (jamais `payments`). Le consentement banque n'offre donc pas l'initiation de paiement.
- Credentials Powens stockés dans le store chiffré `banque_powens` (comme `connecteurs` EF-34).
- Sync quotidienne automatique + manuelle (« Synchroniser ») : comptes, soldes, transactions (90 j d'historique, paginé).
- Rapprochement automatique avec les écritures 512* (réutilise `rapprochement.js` EF-55 existante) : proposition de lettrage, validation 1 clic.
- V-BNQ-1 : connexion Powens scope AIS-only (vérifier la requête authorize envoyée : scope ne contient pas `payments`) — test unitaire sur l'URL générée.
- V-BNQ-2 : sync ramène comptes+solde+transactions, rapprochement proposé (e2e mock Powens).

### EF-58 — Notes de frais : vue + création photo (mobile web) / import image (PC)
- Vue liste des notes de frais (soumises par le client et les salariés du client), statuts : proposé → validé → remboursé.
- Création : **photo via navigateur mobile** (`<input type="file" accept="image/*" capture="environment">`) ou **import image/PC** (drag & drop) → upload vers proxy zéro rétention `/api/banque/ocr` (existant EF-17) ou OCR local PaddleOCR (EF-17) → extraction montant TTC, date, TVA, catégorie proposée → brouillon à valider.
- Anti-doublon par hash SHA-256 de la photo (comme EF-21).
- Validation → écritures (charge 6xx + TVA 4456 débit, remboursement 421/455 crédit — réutilise `notefrais.js` EF-36) ; remboursement marqué au règlement.
- Phase 2 (hors v1) : webapp Android dédiée (Capacitor/PWA) pour la photo.
- V-NF-1 : création depuis une photo (mock OCR) → note en statut `propose` avec champs extraits (test unitaire + e2e).
- V-NF-2 : validation → écritures générées, statut `valide` (e2e).
- V-NF-3 : même photo soumise 2 fois → rejet doublon hash (test unitaire).

### EF-59 — Dashboard trésorerie (vue « client »)
- Vue d'accueil du rôle client : solde bancaire actuel (dernier sync Powens), CA du mois en cours, charges du mois, **TVA due** (lecture seule, calculée depuis la compta — le client ne déclare pas), évolution 12 mois (CA, dépenses).
- Prévisionnel de trésorerie 30/60/90 jours : solde actuel + encaissements attendus (factures out non payées à échéance) − dépenses récurrentes − TVA due.
- V-DASH-1 : chiffres du dashboard = agrégats de la compta locale, exacts (test unitaire sur fixture).
- V-DASH-2 : prévisionnel 30/60/90 j calculé avec factures en attente (test unitaire).

### EF-60 — Messagerie expert-comptable ↔ client
- Fil de messages par client, entre rôles `expert` et `client` (store `messages`, sync via le blob chiffré existant + SSE EF-28 pour le quasi temps réel).
- Commentaires attachés à un document ou une transaction (`doc_id`), @mentions, demandes de justificatifs de l'expert → notification côté client.
- Le client répond depuis son espace, sans email (comme Pennylane « Documents partagés » + commentaires).
- V-MSG-1 : envoi expert→client reçu en quasi temps réel (SSE) et persisté (e2e 2 postes).
- V-MSG-2 : commentaire attaché à une facture visible des deux côtés (e2e).

### EF-61 — Gestion des tiers : clients et fournisseurs
- Onglet **Tiers** dédié : liste des clients et fournisseurs du client (type `client` / `fournisseur` / `les_deux`), avec recherche (raison sociale, SIREN, email).
- Fiche tiers : raison sociale, SIREN, forme juridique, adresse (rue, CP, ville, pays), email, téléphone, **IBAN/BIC** (pour le paiement des factures in), délai de paiement par défaut (jours), **compte comptable auto** (411xxx pour client, 401xxx pour fournisseur, préfixé au numéro de tiers).
- Un tiers utilisé dans un document ne peut pas être supprimé, seulement archivé (même règle que le catalogue).
- Le rôle `client` gère ses propres tiers (CRUD) ; l'expert-comptable voit la même liste en lecture.
- La création d'une facture/devis out pré-remplit l'échéance depuis le délai de paiement du tiers ; le paiement d'une facture in utilise l'IBAN du tiers.
- V-TIER-1 : CRUD tiers + compte 411/401 auto attribué (test unitaire + e2e).
- V-TIER-2 : échéance facture = date facture + délai du tiers (test unitaire).
- V-TIER-3 : tiers utilisé dans un document → archivage seul (test unitaire).

### EF-62 — Conversion devis → facture out
- Depuis un devis en statut `brouillon` ou `envoye`, bouton **« Convertir en facture »** : crée une facture `out` en statut `brouillon`, pré-remplie (tiers, lignes copiées avec catalogue_id, totaux recalculés, échéance = date conversion + délai du tiers), avec un **lien `devis_id`** vers le devis d'origine.
- Le devis passe en statut `converti` (non modifiable, non reconvertible).
- La validation de la facture générée produit les écritures (EF-54) ; aucune écriture n'est produite à la conversion elle-même (tant que la facture reste brouillon).
- Le PDF de la facture générée mentionne le devis d'origine (« Facture établie sur la base du devis n° … »).
- V-CNV-1 : conversion → facture brouillon pré-remplie, devis `converti`, lien `devis_id` (test unitaire + e2e).
- V-CNV-2 : pas d'écriture comptable tant que la facture n'est pas validée (test unitaire).
- V-CNV-3 : double conversion du même devis impossible (test unitaire).

### EF-63 — Gestion des stocks de marchandises
- Les produits de type `marchandise` ont un **stock en quantité** (`stock_qty`) et un seuil d'alerte (`stock_alerte`).
- Validation d'une facture out contenant des marchandises → décrément du stock ; validation d'une facture in (réception fournisseur) → incrément.
- Le dashboard affiche les marchandises sous le seuil d'alerte.
- Pas de valorisation de stock en v1 (pas de calcul CMP/PEPS — la valorisation reste comptable via les écritures d'achat/vente).
- V-STK-1 : décrément/incrément du stock aux bonnes étapes (test unitaire).
- V-STK-2 : alerte dashboard sous le seuil (test unitaire + e2e).

### EF-64 — Personnalisation du thème des PDF devis/factures (couleur / police)
- Le rôle `client` peut définir un **thème de document** : couleur principale (hex, validée, contraste WCAG 2.2 vérifié côté client) et police parmi une liste préétablie (sérif/sans-serif/monospace, polices système uniquement — pas de police uploadée en v1).
- Le thème s'applique à **tous les PDF générés localement** (devis DEV-*, factures FA-*/FRI-*) : en-tête, titres, totaux.
- Stockage 100 % côté client (store `theme_doc`, chiffré dans le blob de synchro) ; valeur par défaut = thème actuel si non personnalisé.
- V-THEME-1 : Given un thème personnalisé (couleur + police), When le client génère le PDF d'un devis, Then le PDF contient la couleur principale et la police choisie (test e2e : téléchargement PDF, lecture du flux PDF — couleur/police y figurent).
- V-THEME-2 : Given aucun thème personnalisé, When le PDF est généré, Then le thème par défaut est utilisé (test e2e).
- V-THEME-3 : saisie d'une couleur invalide → refus explicite avec message (test e2e + unitaire).
- User-stories e2e prévues : `US-CLIENT-THEME-1..3` dans `ai-ui-tests/tests/e2e/us-client-mvp.spec.ts`.

### EF-65 — Logo du client sur les documents PDF
- Le rôle `client` peut **uploader un logo** (PNG/JPEG/SVG, taille max 500 Ko, redimensionné côté client) pour son entreprise.
- Le logo apparaît en en-tête des PDF devis/factures générés localement.
- Stockage 100 % côté client (store `logos`, blob dans IndexedDB, chiffré dans le blob de synchro — le serveur ne voit jamais le logo en clair).
- V-LOGO-1 : Given un logo uploadé, When le PDF d'une facture est généré, Then le logo est présent dans le PDF (test e2e : upload via input fichier, génération PDF, contrôle du flux).
- V-LOGO-2 : upload d'un fichier > 500 Ko ou d'un type non image → refus explicite (test e2e + unitaire).
- V-LOGO-3 : sans logo, le PDF garde l'en-tête texte seul (test e2e).
- User-story e2e prévue : `US-CLIENT-LOGO-1..3` dans `us-client-mvp.spec.ts`.

### EF-66 — Protection serveur renforcée du rôle « client » (au-delà de l'IHM)
- **Aucune donnée comptable en clair côté serveur** (déjà garanti par le zéro-connaissance, EF-18/EF-26) **et** aucune route métier ne répond pour un rôle `client`.
- Le rôle `client` ne peut accéder **ni aux écritures**, **ni aux autres clients du cabinet** (scoping strict par `client_id` sur toutes les routes `/api/*` lisant des données métier), **ni aux vues comptable / expert-comptable** (EF-45) — y compris par appel direct d'URL/API (pas seulement par masquage d'onglets, EF-51 V-CLI-1).
- V-SEC-1 : Given un utilisateur `client` du client A, When il appelle une route API du client B (sync, historique, documents), Then le serveur répond 403/404 (test e2e + pytest).
- V-SEC-2 : Given un utilisateur `client`, When il appelle les endpoints de traitement comptable (bilan/IS/TVA/liasse/cerfa côté serveur), Then refus explicite (test e2e + pytest).
- V-SEC-3 : Given un utilisateur `client`, When il tente d'ouvrir directement une vue interdite (URL directe), Then redirection/refus explicite (test e2e).
- User-stories e2e prévues : `US-CLIENT-SEC-1..3` dans un nouveau `ai-ui-tests/tests/e2e/us-client-securite.spec.ts`.

### EF-71 — Rôle « salarié » : interface notes de frais (uniquement les siennes)
- Nouveau rôle `salarie` (ajouté à `ROLES`), protégé serveur comme le rôle `client` (EF-66 : aucun accès compta/autres dossiers, 403).
- L'interface salarié ne montre **qu'une seule vue** : « Mes notes de frais » (onglet `tab-notefrais-salarie`) ; le salarié ne voit **jamais d'écriture comptable**.
- `listerSessionsSalarie(user_id)` ne retourne que les sessions du salarié connecté.
- V-SAL-1 : un salarié ne liste que ses propres notes (test unitaire).
- V-SAL-2 : le rôle `salarie` est interdit sur les routes compta et sur les autres dossiers (pytest, comme EF-66).

### EF-72 — Session de note de frais : lignes, justificatifs, forfaits
- Store `sessions_nf` : `{ id, user_id, tiers_id, titre, statut, lignes[], total_ht/tva/ttc, proposition_ids }` — statuts `brouillon → soumis → approuve → traite` (+ `refuse`).
- Ligne : type `justificatif` (catégories péage/restaurant/escota/…) ou forfait `km` / `panier` ; **montant HT et TTC éditables** par le salarié (TVA recalculée), date, **indication** (ex. « trajet du 23/05 et 24/05 »), **compte analytique** (`section_analytique_id`).
- **Pièce justificative PDF/PNG/JPEG conservée** dans le store `pieces_nf` (octets en IndexedDB local, chiffrés dans le blob) et **accessible tout au long de la vie de la note** (bouton « Voir »), avec anti-doublon par hash SHA-256.
- Frais forfaitaires calculés depuis la config `config_nf` : indemnités kilométriques (km × barème €/km par puissance fiscale) et panier repas (nb × montant HT + TVA).
- V-NF-1 : pièce jointe conservée et relisible ; formats non PDF/PNG/JPEG refusés (test unitaire).
- V-NF-2 : HT/TTC modifiables en brouillon, verrouillés après soumission (test unitaire).

### EF-73 — Workflow de soumission, approbation, comptabilisation + PDF
- **Soumission** (« Valider ») : statut `soumis` + **une proposition d'écriture par ligne** (store `actions_proposees`, op `insert_ecriture` : débit 6xx + TVA 4456, crédit 421/455), en prenant en compte l'indication (libellé) et le compte analytique ; le salarié voit le **TTC de chaque ligne**.
- **Approbation client** : `soumis → approuve` = la note devient **visible de la compta** ; les lignes de la note sont **injectées dans l'apprentissage** (outil de prédiction d'écriture libellé → compte) et chaque écriture validée porte `piece_ref = nf:<session>:<ligne>`, `piece_hash` et `note_frais_id` : **la note est attachée à l'écriture comme pièce justificative**.
- **Validation expert** : l'expert-comptable valide les propositions dans l'onglet Propositions (seul endroit où `etat='valide'` est posé) ; la session passe alors `traite`.
- **Listing PDF téléchargeable** (salarié et client) : date, nature, HT/TVA/TTC, indication, affection analytique par ligne, totaux, **annexes = justificatifs image numérotés** (une page par image), et **espace de signature du salarié**.
- **Commentaire d'écriture** : le FEC (art. A.47 A-1 LPF, arrêté du 29 juillet 2013) n'a **pas de champ « commentaire »** — ses 18 champs comportent `EcritureLib` (11ᵉ champ, « libellé de l'écriture », seul champ texte libre de la ligne) et `PieceRef` (9ᵉ, référence de la pièce justificative). Dans Flow : `ecritures.libelle` → `EcritureLib` à l'export FEC, et un champ local **`commentaire`** (coffre chiffré, non exporté FEC) permet au comptable/expert d'annoter une écriture ; l'**indication du salarié** y est déposée automatiquement sur chaque ligne de note de frais.
- V-WF-1 : brouillon → soumis → approuve → traite, transitions invalides refusées (test unitaire).
- V-WF-2 : à l'approbation, les lignes sont injectées dans `apprentissage` et les actions portent `note_frais_id`/`piece_hash` (test unitaire).
- V-PDF-1 : le PDF contient le listing, les annexes numérotées et la zone de signature (test unitaire sur le flux PDF).

### EF-74 — Configuration analytique et forfaits par le client (ou l'expert)
- Le compte **client** peut configurer les **comptes analytiques** (vue « Analytique » : création/suppression de sections, store `sections_analytiques`) proposés aux salariés sur chaque ligne de note de frais.
- Le **barème kilométrique et les forfaits** (panier repas) sont configurables par le **client ou l'expert** (store `config_nf`, formulaire monté dans la vue Analytique client et dans le panneau Analytique compta).
- V-CFG-1 : création d'une section analytique visible dans la liste déroulante des lignes (test unitaire + e2e prévue).
- V-CFG-2 : modification du barème → recalcul des indemnités km (test unitaire).

### EF-75 — Import PDF initié par le client, l'expert-comptable ou le comptable (facture d'achat / facture de vente / relevé) *(implémentée v0.10)*
- **Pas de vue supplémentaire** : on réutilise la **vue d'import existante** (sessions d'import EF-32), pour les trois types de document : **facture d'achat**, **facture de vente**, **relevé bancaire**.
- La session d'import PDF peut être **initiée par le client, l'expert-comptable ou le comptable** ; le client y transfère tous les PDF qu'il amène (source `pdf`, multi-fichiers comme DOC-1).
- La session **amorce les propositions d'écriture par la méthodologie existante** : pipeline OCR → LLM → brouillons (EF-17/EF-19/DOC-2), sans nouveau pipeline. Les PDF transitent par le proxy OCR zéro rétention : **aucun stockage serveur persistant** de PDF (la règle absolue « zéro connaissance serveur » §0 est préservée ; les pièces sont conservées chiffrées côté client, dans le blob de synchro, comme `pieces_nf`).
- **Côté client, ça s'arrête là** : le client voit la **liste des pièces insérées** à la session, avec pour chaque pièce la proposition d'écriture issue du pipeline, et peut :
  - **affecter un compte analytique à chaque pièce** (liste déroulante issue de la config EF-74, store `sections_analytiques`) — la répartition est reprise sur les écritures proposées correspondantes (`repartitions_analytiques`) ;
  - donner un **retour sur la qualité de la reconnaissance** : la pièce est-elle **valide** (montant, fournisseur, date bien reconnus par l'OCR/LLM) ou « à revoir », avec éventuellement une correction manuelle du montant/fournisseur proposé.
- Côté **expert-comptable** : la session et ses pièces/propositions apparaissent comme les autres sessions d'import (visible compta, EF-32/EF-73) ; la validation des écritures reste côté compta.
- **Listing de tous les imports effectués** : la vue d'import (traitement) présente la **liste de toutes les sessions d'import** réalisées (tous types confondus : facture d'achat, facture de vente, relevé, note de frais), avec pour chacune : type, période, date, nombre de pièces, nombre de propositions.
- **Pourcentage d'écritures validées par import** : chaque session du listing affiche le **taux de validation** (écritures validées / écritures proposées, en %), calculé depuis les statuts EF-22 ; ce pourcentage est **visible de l'expert-comptable** (et du client pour ses propres imports), en complément du badge « N éléments à valider » des relevés mensuels (IMP-2).
- **Pièce jointe aux écritures** : oui — chaque écriture issue d'une pièce de la session porte la pièce jointe conformément à **EF-21** (`piece_ref` = nom du PDF, `piece_hash` = SHA-256, `piece_binaire` = PDF réduit N&B, `piece_json` = JSON OCRisé), stockée **chiffrée côté client** dans le store `documents` du blob de synchro, jamais en clair sur le serveur ; anti-doublons par `piece_hash` (statut `duplicata`, aucune écriture créée).
- **Implémentation (v0.10)** : sous-onglet « **Imports** » dans la vue Traitement (`subtab-imports`/`sub-imports`, module `imports-ui.js`) — visible aussi pour le rôle **client** (seul sous-onglet visible pour lui) ; upload PDF multi-fichiers (types facture d'achat / vente / relevé) via `importerFichiers` (pipeline existant) ; listing de toutes les sessions (`listerSessionsAvecStats` : pièces, proposées, validées, **% validées**) ; détail d'une session (`piecesDeSession`) avec **compte analytique par pièce** (`affecterSectionAnalytiquePiece`) et **avis de reconnaissance** (`avisReconnaissancePiece` : valide / à revoir + corrections montant/fournisseur) ; à la validation, la répartition analytique de la pièce est reprise sur l'écriture (`repartitionPiecePourEcriture`, dans les deux chemins de validation : lignes de relevé et actions proposées). Les routes OCR (`/api/banque/ocr`, `/api/documents/extract`) étaient déjà accessibles à tout utilisateur authentifié (zéro rétention) : aucun changement serveur.

### User-stories de ce PR (backlog e2e `us-notefrais-salarie.spec.ts`, Given/When/Then)

- **US-SAL-1** (EF-71) : Given un utilisateur de rôle « salarie », When il se connecte, Then seul l'onglet « Mes notes de frais » est visible et il y atterrit.
- **US-SAL-2** (EF-71) : Given un salarié connecté, When il ouvre « Mes notes de frais », Then seules ses propres sessions apparaissent (jamais celles d'un autre salarié).
- **US-SAL-3** (EF-71) : Given un salarié, When il appelle en direct une route compta ou le dossier d'un autre client, Then le serveur répond 403.
- **US-SAL-4** (EF-72) : Given la vue « Mes notes de frais », When le salarié crée une note (titre + salarié), Then une session « Brouillon » apparaît dans la liste.
- **US-SAL-5** (EF-72) : Given une ligne justificatif, When il joint un PDF/PNG/JPEG, Then la pièce est conservée et rouvrable via « Voir » ; When il resoumet le même fichier, Then rejet « doublon » ; When il joint un .txt, Then refus de format.
- **US-SAL-6** (EF-72) : Given une session en brouillon, When le salarié modifie HT/TTC, l'indication et le compte analytique d'une ligne, Then les totaux TTC sont recalculés et persistés.
- **US-SAL-7** (EF-72/70) : Given le barème/forfaits configurés, When le salarié ajoute « Indemnités km » (km × CV) ou « Panier repas » (nb), Then HT/TTC sont calculés depuis `config_nf`.
- **US-SAL-8** (EF-73) : Given une session en brouillon remplie, When le salarié clique « Valider », Then la session passe « Soumise », les lignes sont verrouillées et une proposition d'écriture par ligne est créée (visible compta).
- **US-CLIENT-NF-SAL-1** (EF-73) : Given le rôle client, When une note est « Soumise », Then elle apparaît dans « à approuver » ; When il clique « Approuver », Then elle passe « Approuvée » (visible de la compta) ; « Refuser » → « Refusée » avec motif.
- **US-SAL-9** (EF-73) : Given une session avec pièces, When le salarié clique « PDF », Then le listing téléchargé contient date/nature/HT/TVA/TTC/indication/analytique, les annexes numérotées avec images, et l'espace de signature.
- **US-EXP-NF-1** (EF-73) : Given une note approuvée, When l'expert valide les propositions dans l'onglet Propositions, Then les écritures créées portent `piece_ref`/`piece_hash`/`note_frais_id` et `commentaire` = indication, et la note passe « Comptabilisée ».
- **US-COMMENT-1** (EF-73) : Given le rôle comptable, When il édite le commentaire d'une écriture dans la grille, Then il est persisté et synchronisé ; le libellé reste le champ `EcritureLib` à l'export FEC.
- **US-CLIENT-ANA-1** (EF-74) : Given le rôle client, When il crée un compte analytique, Then il apparaît dans la liste déroulante des lignes de note de frais du salarié.
- **US-CLIENT-ANA-2** (EF-74) : Given le rôle client ou expert, When il modifie le barème km ou le panier repas, Then les forfaits des notes sont recalculés à partir de cette config.

## 4. Organisation des vues et des fichiers

Flow est une **SPA monopage** : tout tient dans `app/templates/index.html` (plus `login.html` pour la connexion), le CSS dans `app/static/css/style.css`, et **un module JS par fonctionnalité** dans `app/static/js/`, orchestré par `main.js`.

### 4.1 Convention existante (à respecter telle quelle)

- **Onglet principal** = paire `button#tab-<slug>[role=tab]` + `section#panel-<slug>[role=tabpanel]` dans `index.html`. Exemple existant : `tab-ecritures`/`panel-ecritures`, `tab-comptes`/`panel-comptes`, `tab-clients`/`panel-clients`.
- **Sous-onglets** à l'intérieur d'un panel : `button.sub-tab[data-sub="<slug>"]` + table `table#<slug>-table` (exemple : les sous-onglets Bilan/IS/TVA/… dans `panel-traitement`).
- **Un module JS par vue** : `app/static/js/<slug>.js` rend le contenu de son panel via la grille partagée `renderEditableGrid()` (`grid.js`) et le bus d'événements (`bus.js`). `main.js` importe tous les modules, branche les onglets et applique la visibilité par rôle via `applyRoleVisibility()` (attribut `hidden` sur le `tab-*`).
- **Stockage** : un store IndexedDB par domaine dans `db-local.js` (schéma local), persistance chiffrée via `sync.js`.
- **Règles** : chaque champ/bouton a un id unique (EF-16) ; aucune logique métier côté serveur.

### 4.2 Vues du rôle « client » (nouvelles, à créer)

| Vue (onglet) | HTML (index.html) | Module JS | Store IndexedDB | EF |
|---|---|---|---|---|
| Tableau de bord | `tab-dashboard` / `panel-dashboard` | `app/static/js/client-ui.js` + logique `app/static/js/dashboard.js` | lecture agrégée (écritures, doc_commerciaux, banque_powens) | EF-59 |
| Documents commerciaux | `tab-documents` / `panel-documents` avec sous-onglets `data-sub="out"`, `"in"`, `"devis"` | `app/static/js/client-ui.js` + logique `app/static/js/commerce.js` | `doc_commerciaux` | EF-52, EF-54, EF-55, EF-62 |
| Tiers (clients/fournisseurs) | `tab-tiers` / `panel-tiers` avec sous-onglets `data-sub="clients"`, `"fournisseurs"` | `app/static/js/client-ui.js` + `app/static/js/tiers.js` (étendu : IBAN, délai, compte auto) | `tiers` | EF-61 |
| Catalogue | `tab-catalogue` / `panel-catalogue` avec sous-onglets `data-sub="services"`, `"marchandises"` | `app/static/js/client-ui.js` + logique `app/static/js/catalogue.js` | `catalogue` | EF-53, EF-63 |
| Banque | `tab-banque` / `panel-banque` (connexion Powens + comptes + transactions + rapprochement) | `app/static/js/banque.js` (nouveau, s'appuie sur `rapprochement.js`) | `banque_powens` | EF-57 |
| Notes de frais | `tab-notefrais-client` / `panel-notefrais-client` (création photo/import + liste) | `app/static/js/client-ui.js` + `notefrais.js` (complété) | `notesfrais` | EF-58 |
| Messagerie | `tab-messages` / `panel-messages` | `app/static/js/client-ui.js` + logique `app/static/js/messages.js` (SSE `sync.js`) | `messages` | EF-60 |

Éditeur de document (devis/facture) : **modale** `div#modal-document` dans `index.html`, rendue par `client-ui.js` (pas un onglet), ouverte depuis la liste ou « Nouveau ».

### 4.3 Visibilité par rôle

`applyRoleVisibility()` dans `main.js` devient :

```js
// rôle client : dashboard, documents, tiers, catalogue, banque, notes de frais, messagerie visibles
//               : ecritures, comptes, exercices, traitement, cerfa, changes, fec, immobilisations,
//                 inventaire, analytique, clients (cabinet), utilisateurs, modeles masqués
```

- Le rôle `client` ne voit aucun onglet comptable ; inversement les onglets `tab-clients` (cabinet) et `tab-users` restent réservés administrateur/expert-comptable.
- V-ORG-1 : connexion en rôle `client` → seuls les onglets client sont visibles (`hidden` sur les autres), test e2e sur `index.html`.
- V-ORG-2 : chaque nouvelle vue a son module JS dédié et son store, conformément au tableau §4.2 (revue de code + test e2e de navigation).

## 5. Règles de gestion transverses

- Toute donnée métier est côté client chiffrée (schéma v13) ; le serveur ne voit que des blobs (règle absolue §0).
- Powens : scope AIS-only, credentials chiffrés locaux, jamais de scope `payments` demandé.
- SuperPDP (PA) : inbound/outbound comme EF-34, credentials chiffrés locaux.
- Numérotation, totaux, formatage fr-FR (EF-48) appliqués partout.
- Chaque champ/bouton de l'IHM a un id unique + test (EF-16).
- Tests : Vitest unitaires par module JS + e2e Playwright par parcours client (création facture, envoi, paiement in, note de frais photo, dashboard, message).

## 6. Hors périmètre v1 (phase 2)

Compte pro/banque propre (partenariat), webapp Android native, signature électronique devis, paiement CB en ligne intégré, paie avancée, multi-devises, TVA/liasse côté client (reste cabinet).
