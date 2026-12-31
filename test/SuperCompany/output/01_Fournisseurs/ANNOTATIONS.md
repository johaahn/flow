# 01_Fournisseurs — 120 factures d'achat (10 fournisseurs × 12 mois)

Saisie (journal ACH) : compte de charge au HT / `44566` TVA 20 % déductible / `401` au TTC.

| Fournisseur | Compte | Nature |
|---|---|---|
| FOU-001 Aciers du Nord | 601 | Matières premières (acier inox) |
| FOU-002 Emballages Express | 602 | Emballages |
| FOU-003 EDF | 6061 | Énergie |
| FOU-004 SCI Les Forgerons | 6132 | Loyer atelier |
| FOU-005 Geodis | 6241 | Transports |
| FOU-006 Maintenance Industrielle Service | 6155 | Entretien machines |
| FOU-007 Cabinet Fiduciaire & Associés | 6226 | Honoraires expert-comptable |
| FOU-008 AXA | 616 | Assurances |
| FOU-009 Orange Business | 626 | Telecom |
| FOU-010 Fournitures Bureau Plus | 6064 | Fournitures de bureau |

Paiement à 30 ou 45 jours (journal BQ, compte `512`) — les factures de
novembre/décembre non payées au 31/12 restent en `401` (dette fournisseurs).

Piège OCR : chaque fournisseur a sa propre mise en page (police, couleur,
format des montants/dates, tableaux, filigrane).
