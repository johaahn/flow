# Propositions d'actions — validation expert (EF-53)

- **Statut** : v0.1 — livré, double écriture temporaire avec `releve_lignes`
- **Règle** : tout module ramenant des données externes et aboutissant à une écriture produit une **liste d'actions** proposée, jamais une écriture directe. **Seul l'expert valide** (UI) ; le MCP ne peut jamais valider.

## Modules concernés (tous passent par `propositions.js`)

banque Powens (API AIS) · SuperPDP (factures API) · fichiers PDF/XML uploadés · notes de frais · connecteurs (Drive…) · import FEC N-1. Hors périmètre : Teledec/EDI, liasse, CERFA.

## Schéma d'une proposition (store `actions_proposees`, schéma local v11)

```js
{ id, session_id, groupe_id, document_id, type_document, piece_hash, source,
  statut, // propose|brouillon|valide|erreur|obsolete|duplicata
  actions: [{ id, op, data, justification, preuve: {extrait, page},
              remplace: action_id|null, depend_de: [action_id], statut }] }
```

- `op` : `insert_tiers` | `update_tiers` | `insert_compte` | `insert_ecriture`
- `insert_tiers`/`update_tiers` : **tous les champs légaux** de la pièce (nom, SIRET, SIREN, TVA intra, adresse complète, email, tel, IBAN, compte_aux)
- `insert_ecriture` : date, journal, compte, tiers_id, libelle, debit, credit, piece_ref (= nom du fichier), document_id

## Obsolescence

Dédup par clé métier dans la même session : tiers = SIRET/nom normalisé, compte = n° PCG, écriture = date|compte|montant|piece_ref. Doublon → `statut:'obsolete'`, `remplace` = action existante. À la validation, seules les actions `remplace` sont propagées obsolètes (une dépendance validée reste validable).

## Validation (UI expert uniquement)

`validerAction` / `validerProposition` (dépendances d'abord : tiers/compte avant écritures) → transaction idempotente → `etat:'valide'` posé **uniquement ici** + apprentissage libellé→compte. `corrigerAction` accepte tout patch sauf `statut:'valide'`.

## LLM pur (migration cible côté client)

`llm-ecritures.js` : `genererEcritures(pièce, {historiqueFec})` appelle l'API LLM (chat completions, image + OCR + historique en texte) avec les skills de `llm-skills.js`, produit `{date_retenue, actions}` puis `creerProposition`. Le filtrage de l'historique (date >= date de la pièce) est fait par le harness, jamais par le LLM.

## MCP flow (electron/mcp-server.js)

`list_tiers` (type/nom) · `get_tiers` (champs + solde) · `list_ecritures` (filtres : date_debut/date_fin, journal, compte id ou n°, tiers, libelle flou, piece_ref, montant_min/max, etat, limit → JSON + `fec_text` FEC 18 champs) · `lire_historique_fec({annee, date_debut?, date_fin?})` · `lire_document` · `list_propositions` · `corriger_proposition` (**refuse `statut:'valide'`**). Pas de `proposer_compte` côté benchmark : c'est le LLM qui propose.

## Benchmark (tools/)

- `tools/benchmark_mcp.py` : serveur MCP stdio mock sur un FEC fourni — contrat identique au MCP flow (`list_tiers`, `list_ecritures` filtré + `fec_text`, `lire_document`)
- `tools/benchmark_llm.py` : étape 0 (date_ref = date FEC N du PieceRef = nom de fichier) → **pass 1 sans apprentissage** (pièce seule) → JSON de sortie, corrections manuelles (`--corrections`) → **pass 2 avec passé** = FEC N filtré `date >= date_ref` servi via le MCP mock → métriques champ par champ (date, journal, compte, tiers, libelle, montant, piece_ref + actions annexes) → `score_global` par pass + **delta = gain de l'accès au passé**

```bash
python tools/benchmark_llm.py --fec FEC_N.txt --docs data/eval --backend mock --json
```

## Tests

- `tests/test_benchmark_llm.py` : mock MCP stdio (protocole JSON-RPC), filtres, pass 1/2, corrections manuelles, métriques — `pytest tests/ -q` → 71/71
- `ai-ui-tests/tests/unit/propositions.test.js` + `llm-ecritures.test.js` + `mcp-server.test.js` → 484/484 Vitest
