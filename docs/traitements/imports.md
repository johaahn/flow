# Exigences — Sessions d'import et relevés mensuels (tous documents)

Document fils de [l'exigence principale](../exigences-edition-ecritures.md) (EF-32).

## Périmètre

Unifier les quatre flux d'injection de données — **relevé bancaire**, **facture d'achat**,
**note de frais**, **facture de vente** — autour de deux concepts :

- la **session d'import** : une action de récupération de la donnée (injection de PDF ou
  voie numérique : API banque, API facture électronique type SuperPDP) ;
- le **relevé mensuel** : la liste résultante (lignes de relevé ou liste de factures) pour
  un type de document et une période AAAA-MM, mise à jour à chaque session, avec un
  indicateur du nombre d'éléments restant à valider.

Chaque ligne du relevé présente les **écritures proposées correspondantes** à valider par
l'opérateur ; une fois validées, les écritures sont insérées en comptabilité.

## Exigences

- **IMP-1** — Côté client (IndexedDB, chiffré dans le blob de synchro — le serveur ne voit
  rien) : une session d'import (`sessions_import` : type_document, source
  `pdf|api_banque|api_facture`, référence/hash du fichier, date, période AAAA-MM, statut)
  regroupe toutes les lignes proposées par une récupération ; chaque session **met à jour
  le relevé mensuel** correspondant (`releves_mensuels` : type, période, session, compteurs
  total/validé/restant).
- **IMP-2** — La vue « Relevés mensuels » liste les relevés par type et période avec un
  badge « N éléments à valider » ; le clic ouvre le détail des lignes restantes (grille
  EF-9, états EF-22). *Vérifié par* : test — après import de 5 lignes et validation de 2,
  le badge indique 3.
- **IMP-3** — Récupération **PDF** : comportement EF-17/EF-19 existant, rattaché à une
  session et à un relevé mensuel.
- **IMP-4** — Récupération **numérique** : connecteurs déclaratifs (`api_banque`,
  `api_facture` type SuperPDP). Les credentials ne sont **jamais en clair côté serveur**
  (coffre chiffré EF-26, saisie côté client). Tant que l'API d'un connecteur n'est pas
  fournie, l'action répond « connecteur non configuré » (même pattern que Teledec EF-14).
  *Vérifié par* : test avec connecteur simulé.
- **IMP-5** — La validation d'une ligne insère l'écriture en comptabilité, enregistre
  l'apprentissage et **décrémente le compteur du relevé mensuel** ; le relevé passe
  « soldé » quand tout est validé.
- **IMP-6** — L'anti-doublon EF-21 (hash SHA-256) s'applique à toutes les sources, y
  compris API (idempotence sur l'identifiant externe facture/ligne bancaire).
- **IMP-7** — Chaque ligne du relevé présente **les écritures correspondantes à valider**
  (une ligne bancaire ou une facture peut générer plusieurs écritures, ex. HT + TVA + tiers) ;
  la validation s'applique à l'ensemble des écritures de la ligne. Les lignes d'une même
  facture partagent un `groupe_id` ; un bouton **« ＋ »** ajoute librement une ligne
  d'écriture au groupe, et tant que **la somme du groupe n'est pas nulle, ses lignes sont
  surlignées** (classe `groupe-desequilibre`) dans l'IHM.
- **IMP-8** — **Identification automatique du tiers** depuis le JSON d'entrée
  (`donnees_json` : nom/SIREN pour une facture, libellé pour une ligne bancaire) par
  matching sur `tiers.nom_norm` ; si le tiers est inconnu, l'opérateur peut **le créer
  depuis la ligne** (formulaire inline : nom, SIREN, compte auxiliaire, type
  fournisseur/client/salarié/actionnaire).
- **IMP-9** — **Sélection compte + tiers par apprentissage** : la proposition de chaque
  ligne est calculée à partir du `donnees_json` via la table `apprentissage`, clé =
  (contenu normalisé → compte_id, tiers_id), fréquence = confiance (extension 2D de
  `proposer_compte`, EF-17). Fallback : matching flou **par tokens** (EF-43), puis valeur vide.
- **IMP-10** — **Correction réinjectée** : si l'opérateur modifie le compte ou le tiers
  d'une ligne avant validation, la paire (contenu normalisé → compte, tiers) est
  enregistrée dans `apprentissage` et **resservie telle quelle pour la prochaine
  facture/ligne du même fournisseur ou du même contenu**.
- **IMP-11** — Tous les paramètres d'écriture restent **éditables** avant validation
  (date, journal, compte, libellé, débit/crédit, tiers, pièce jointe — grille EF-9/EF-22,
  aucun champ verrouillé).

## Hors périmètre

- Lettrage automatique des tiers (hors IMP-6).
- Connecteurs API effectifs : déclarés et stubés « non configuré » (IMP-4) ; le branchement
  réel suivra la fourniture des API.
