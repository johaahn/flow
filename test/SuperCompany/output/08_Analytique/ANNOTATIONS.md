# 08_Analytique — comptabilité analytique (axe : section)

Sections : **PROD** (production de tubes), **COM** (commercial), **ADM** (administration).

Clés de répartition (détail dans `../../data/analytical.json`) :
- 601, 602, 6155 → PROD ; 6061 → 80/20 PROD/ADM ; 6132 loyer → 60/20/20 ;
  6234, 6241 → COM ; 6064, 616, 626, 627, 6226, 6256, 6351, 6354, 6611, 695 → ADM ;
- 641/645 salaires → répartition au prorata des bruts (PROD 57,5 %, COM 26,5 %, ADM 15,9 %) ;
- 6478 titres-restaurant → 60/20/20 (effectifs) ; 6811 dotations → PROD 40 000 €,
  COM 7 500 €, ADM 7 500 € ; 701 ventes → PROD 100 %.

`RECAP-ANALYTIQUE-2026.pdf` = résultat analytique attendu par section
(référence de contrôle, voir `../../verification/expected_results.json`).
