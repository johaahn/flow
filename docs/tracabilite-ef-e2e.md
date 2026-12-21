# Matrice de traçabilité EF → vérification E2E

Document vivant, tenu conformément à `docs/strategie-tests.md` §6 : **toute exigence EF-xx
livrée doit être couverte par au moins un test E2E vert en CI** (job `ui`), ou, pour les
exigences non IHM (architecture, protocole, Electron), par la couche de test désignée
avec justification. Colonne « E2E » = fichier `ai-ui-tests/tests/e2e/` + nom du test.

Légende statut : ✅ couvert E2E · 🧪 autre couche (justifiée) · ⏳ E2E à ajouter (backlog)

## Exigences « édition des écritures » (`docs/exigences-edition-ecritures.md`)

| EF | Titre | E2E / couche | Test | Statut |
|---|---|---|---|---|
| EF-1 | Champs des écritures éditables | E2E | `user-story-edition.spec.ts`, `us-expert-comptable.spec.ts` EC-03..05 | ✅ |
| EF-2 | Synchro multi-fenêtres | E2E | `us-multi-postes.spec.ts` | ✅ |
| EF-3 | Pas de duplication des ordres | E2E | `us-multi-postes.spec.ts` | ✅ |
| EF-4 | Filtres de la liste | E2E | `us-filtres.spec.ts` | ✅ |
| EF-5 | Recherche progressive | E2E | `us-recherche-theme.spec.ts` US-RECHERCHE-1 | ✅ |
| EF-6 | Comptes | E2E | `us-comptes-exercices.spec.ts` | ✅ |
| EF-7 | Exercices | E2E | `us-comptes-exercices.spec.ts` | ✅ |
| EF-8 | État brouillon/validé/erreur | E2E | `us-expert-comptable.spec.ts` EC-06 | ✅ |
| EF-9 | Tableau éditable, navigation rapide | E2E | `user-story-edition.spec.ts` | ✅ |
| EF-10 | Versionnage du schéma client | 🧪 Vitest (migrations schéma local) | — | 🧪 |
| EF-11 | Rôles et droits d'accès | E2E | `login.spec.ts`, `us-client-mvp.spec.ts` (tabs cachés) | ✅ |
| EF-12 | Vues et menu de navigation | E2E | `us-client-mvp.spec.ts` (visibilité onglets par rôle) | ✅ |
| EF-13 | Vue Traitement (Bilan, IS, TVA) | E2E | `us-traitements.spec.ts`, `us-documents.spec.ts`, `us-tva-ca3.spec.ts` | ✅ |
| EF-14 | Vue Cerfa & EDI | E2E | `us-teledec.spec.ts`, `us-cfe-cvae.spec.ts`, `us-tva-ca3.spec.ts` | ✅ |
| EF-15 | Thème / contraste | E2E | `us-recherche-theme.spec.ts` US-THEME-1 | ✅ |
| EF-16 | Couverture test de chaque élément IHM | 🧪 méta-test Vitest `ihm-coverage.test.js` (défini comme couche de vérification) | — | 🧪 |
| EF-17 | Banque : PDF → écritures à valider | E2E | `us-banque.spec.ts`, `us-rapprochement.spec.ts` | ✅ |
| EF-18 | Protocole de stockage client/serveur | E2E + pytest | `zero-knowledge.spec.ts`, `tests/` (sync) | ✅ |
| EF-19 | Documents : pipeline OCR → LLM → brouillons | E2E | `us-documents-ocr.spec.ts` US-DOC-OCR-1 | ✅ |
| EF-20 | Lien document ↔ écriture | E2E | `us-documents-ocr.spec.ts` US-DOC-LIEN-1 | ✅ |
| EF-21 | Pièce jointe anti-doublons | E2E | `us-pieces.spec.ts` | ✅ |
| EF-22 | Tableau des écritures proposées | E2E | `us-banque.spec.ts`, `us-rapprochement.spec.ts` | ✅ |
| EF-23 | Interface MCP (LLM externe) | E2E agentique + `node --test` Electron | `agent.login.spec.ts` | ✅ |
| EF-24 | Architecture Electron cible | 🧪 `node --test electron/` (couche Electron désignée) | — | 🧪 |
| EF-25 | Téléchargement poids LLM/OCR | 🧪 Electron (hors navigateur) | — | 🧪 |
| EF-26 | Base utilisateurs chiffrée | E2E | `zero-knowledge.spec.ts` | ✅ |
| EF-27 | Script d'analyse des bases | 🧪 pytest (outil interne, pas d'IHM) | — | 🧪 |
| EF-28 | Notification quasi temps réel | E2E | `us-multi-postes.spec.ts`, `us-historique.spec.ts` | ✅ |
| EF-29 | État de connexion / synchro en attente | E2E | `us-sync-statut.spec.ts` US-SYNC-STATUT-1 | ✅ |
| EF-30 | Liasse fiscale éditable | E2E | `us-liasse-annexe.spec.ts`, `us-cfe-cvae.spec.ts` | ✅ |
| EF-31 | Ergonomie générale | ⏳ revue IHM + US-ERGonomie | — | ⏳ |
| EF-32 | Sessions d'import / relevés | E2E | `us-import-fec.spec.ts` | ✅ |
| EF-33 | Vue Tiers | E2E | `us-recouvrement.spec.ts`, `us-client-mvp.spec.ts` US-CLIENT-TIER-* | ✅ |
| EF-34 | Connecteur SuperPDP | E2E (fetch mocké) | `us-superpdp-facturex.spec.ts` US-PDP-1 | ✅ |
| EF-35 | Facture-X (hors SuperPDP) | E2E | `us-superpdp-facturex.spec.ts` US-FX-1 | ✅ |
| EF-36 | Notes de frais | E2E | `us-paie-dsn.spec.ts`, `us-client-mvp.spec.ts` US-CLIENT-NF-* | ✅ |
| EF-37 | Lien facture validée → écritures | E2E | `us-client-mvp.spec.ts` US-CLIENT-DOC-2 | ✅ |
| EF-38 | Régénération d'un groupe | E2E | `us-imports-avances.spec.ts` US-REG-1 | ✅ |
| EF-39 | Statut SuperPDP des factures | E2E (fetch mocké) | `us-superpdp-facturex.spec.ts` US-PDP-STATUT-1 | ✅ |
| EF-40 | Pipeline d'import unique | E2E | `us-import-fec.spec.ts` | ✅ |
| EF-41 | Devises étrangères | E2E (champs FEC Montantdevise/Idevise + catalogue devise) | `us-imports-avances.spec.ts` US-DEVISE-1 — écarts de change DEV-5+ : 🧪 Vitest | ✅ |
| EF-43 | Apprentissage libellé → compte | 🧪 `node --test electron/` (`proposer_compte`) | — | 🧪 |
| EF-44 | Proposition de compte par LLM | 🧪 `node --test electron/` (chaîne mockée) | — | 🧪 |
| EF-45..47 | Parcours expert-comptable | E2E | `us-expert-comptable.spec.ts` | ✅ |
| EF-48 | Multi-cabinets | E2E | `us-cabinets.spec.ts`, `us-expert-comptable.spec.ts` | ✅ |
| EF-49 | Teledec marque blanche | E2E | `us-teledec.spec.ts` EC-46..51 | ✅ |
| EF-50 | Immobilisations | E2E | `us-ef50.spec.ts` IM-01..08 — **doc d'exigences EF-50 à rédiger** | ✅ |

## Exigences « MVP rôle client » (`docs/exigences-client-mvp.md`)

| EF | Titre | E2E | Test | Statut |
|---|---|---|---|---|
| EF-51 | Rôle « client » et droits | `us-client-mvp.spec.ts` | `loginAsClient` + US-CLIENT-* | ✅ |
| EF-52 | Documents commerciaux | `us-client-mvp.spec.ts` | US-CLIENT-DOC-1, DOC-5 | ✅ |
| EF-53 | Catalogue | `us-client-mvp.spec.ts` | US-CLIENT-CAT-1..3 | ✅ |
| EF-54 | Éditeur facture out + envoi | `us-client-mvp.spec.ts` | US-CLIENT-DOC-1, DOC-2, DOC-4 | ✅ |
| EF-55 | Devis : PDF téléchargeable | `us-client-mvp.spec.ts` | US-DEVIS-PDF-1 | ✅ |
| EF-56 | Paiement facture « in » | `us-client-mvp.spec.ts` | US-CLIENT-PAY-1 | ✅ |
| EF-57 | Banque Powens read-only | `us-client-mvp.spec.ts` | US-CLIENT-BNQ-1..3 | ✅ |
| EF-58 | Notes de frais (photo/import) | `us-client-mvp.spec.ts` | US-CLIENT-NF-1..7 | ✅ |
| EF-59 | Dashboard trésorerie | `us-client-mvp.spec.ts` | US-CLIENT-DASH-1..3 | ✅ |
| EF-60 | Messagerie expert ↔ client | `us-client-mvp.spec.ts` | US-CLIENT-MSG-1..3 | ✅ |
| EF-61 | Tiers clients/fournisseurs | `us-client-mvp.spec.ts` | US-CLIENT-TIER-1..3 | ✅ |
| EF-62 | Conversion devis → facture | `us-client-mvp.spec.ts` | US-CLIENT-DOC-3 | ✅ |
| EF-63 | Stocks marchandises | `us-client-mvp.spec.ts` | US-CLIENT-CAT-2, US-CLIENT-DASH-3 | ✅ |
| EF-64 | Thème PDF devis/factures (couleur/police) | `us-client-mvp.spec.ts` | US-CLIENT-THEME-1..3 | ✅ |
| EF-65 | Logo client sur les PDF | `us-client-mvp.spec.ts` | US-CLIENT-LOGO-1..3 | ✅ |
| EF-66 | Protection serveur rôle client (écritures, autres clients, vues compta/expert) | `us-client-securite.spec.ts` + `tests/test_ef66_securite_client.py` | US-CLIENT-SEC-1..3 + 4 tests pytest | ✅ |
| EF-71 | Rôle « salarié » : vue unique notes de frais (les siennes), protection serveur | `us-notefrais-salarie.spec.ts` + pytest (`test_auth.py`, `test_ef66_securite_client.py`) + Vitest | US-SAL-1..3 | ✅ |
| EF-72 | Session note de frais : lignes HT/TTC éditables, indication, analytique, pièces PDF/PNG/JPEG conservées, forfaits km/panier | `us-notefrais-salarie.spec.ts` + Vitest (`notefrais-session.test.js`) | US-SAL-4..7 | ✅ |
| EF-73 | Workflow soumission → approbation client → visible compta → validation expert ; PDF annexes + signature ; injection prédiction ; commentaire écriture | `us-notefrais-salarie.spec.ts` + Vitest (workflow, PDF, commentaire via `propositions.test.js`) | US-SAL-8..9, US-CLIENT-NF-SAL-1, US-EXP-NF-1, US-COMMENT-1 | ✅ |
| EF-74 | Config client/expert : comptes analytiques + barème/forfaits | `us-notefrais-salarie.spec.ts` + Vitest (`calculerForfait`, `saveConfigNF`) | US-CLIENT-ANA-1..2 | ✅ |

## Règles de mise à jour

- Toute PR ajoutant une EF-xx met à jour cette matrice **et** le test E2E correspondant
  dans la même PR (Definition of Done, `docs/strategie-tests.md` §6.4).
- Les entrées ⏳ constituent le backlog E2E restant (EF-31 : revue IHM, pas de test
  automatisable) : toute nouvelle exigence démarre directement ✅ ou 🧪 justifiée.
- EF-64/65/66 implémentées (commit courant) : thème PDF + logo embarqué (PNG/JPEG) côté client, et scoping serveur du rôle client (403 hors de son dossier, routes compta/EDI interdites).
- Collision d'ID à corriger : **EF-51** est défini deux fois (connecteurs dual-mode dans
  `exigences-edition-ecritures.md`, rôle client dans `exigences-client-mvp.md`) — renommer
  l'un des deux (ex. EF-64 pour le rôle client) à la prochaine édition des documents.

## Audit couverture des boutons action opérateurs (2026-12-21)

Audit croisé `id="btn-*"` de `app/templates/index.html` × références dans `ai-ui-tests/tests/e2e/`.
157 tests e2e existants ; **27 boutons opérateurs sans aucun test e2e** :

| Domaine | Boutons non couverts | Spec cible proposée |
|---|---|---|
| SuperPDP (UI) | `btn-superpdp-save`, `btn-superpdp-achat`, `btn-superpdp-vente`, `btn-superpdp-statuts`, `btn-superpdp-flow` | nouveau `us-superpdp-ui.spec.ts` (fetch mocké, comme US-PDP-1) |
| Client MVP | `btn-nouveau-devis`, `btn-nouvelle-facture-in`, `btn-pdf-to-xml`, `btn-pdf-logo-suppr` | étendre `us-client-mvp.spec.ts` (US-CLIENT-DOC/THEME/LOGO) |
| Devises | `btn-ecarts-change` | nouveau `us-devises-ecarts.spec.ts` (écarts de change clôture/règlement 476/477/666/767) |
| CFE/CVAE | `btn-cfe-edi` (calcul couvert) | étendre `us-cfe-cvae.spec.ts` (EC-42 + EDI mocké) |
| Liasse | `btn-liasse-sauvegarder`, `btn-liasse-transmettre` (générer couvert) | étendre `us-liasse-annexe.spec.ts` (EC-41 + save/transmit) |
| CERFA | `btn-go-cerfa` | étendre `us-teledec.spec.ts` |
| Notes de frais / Facture-X OCR | `btn-notefrais-ocr`, `btn-facturex-ocr` | étendre `us-documents-ocr.spec.ts` |
| Comptes/exercices/admin | `btn-export-csv`, `btn-page-next`, `btn-page-prev`, `btn-reouvrir-exercice`, `btn-submit-user`, `btn-serveur-add`, `btn-charger-reps`, `btn-save-reps`, `btn-sync-all`, `btn-logout`, `btn-prop-refresh` | nouveau `us-boutons-admin.spec.ts` |

Actions de grilles : `Valider` ✅ (us-banque, us-lettrage), `✓ lettrer`/`✗` ✅ (us-lettrage), `↺`/`＋`/`✨ LLM` ⏳ (propositions LLM hors Electron, `↺` régénération EF-38 à couvrir dans us-documents).

Objectif : 100 % des boutons action opérateurs couverts par au moins un test e2e flask.

### Avancement (2026-12-21)

| PR | Spec | Boutons couverts | État |
|---|---|---|---|
| #41 | `us-superpdp-ui.spec.ts` | btn-superpdp-save/achat/vente/statuts/flow | ✅ 1/1 |
| #42 | `us-boutons-admin.spec.ts` | btn-logout, btn-export-csv, btn-page-prev/next, btn-prop-refresh, btn-ecarts-change, btn-reouvrir-exercice | ✅ 6/6 |
| #43 | `us-ocr-boutons.spec.ts` | btn-facturex-ocr, btn-notefrais-ocr | ✅ 2/2 |
| #44 | `us-client-boutons.spec.ts` | btn-nouveau-devis, btn-nouvelle-facture-in, btn-pdf-logo-suppr, btn-pdf-to-xml | ✅ 4/4 |
| #45 | `us-reps-user-boutons.spec.ts` | btn-charger-reps, btn-save-reps, btn-submit-user | ✅ 2/2 |
| #46 | `us-edi-boutons.spec.ts` | btn-cfe-edi, btn-liasse-sauvegarder, btn-liasse-transmettre, btn-go-cerfa | ✅ 3/3 |

**24/27 boutons couverts.** Restants : `btn-serveur-add`, `btn-sync-all` — Electron uniquement (multi-serveurs via `window.flowLocal`, panneau masqué en web), à couvrir par un test Electron (`electron/`), pas par le projet flask. Actions de grilles restantes : `↺` (régénération EF-38), `＋` (ligne libre), `✨ LLM` (Electron uniquement).
