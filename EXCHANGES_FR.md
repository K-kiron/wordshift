# WordShift : échanges de contenu

Cette version ajoute un parcours de révision locale au projet fourni. L’objectif est de pouvoir conserver exactement une amélioration approuvée et changer le passage raccourci pour lui faire de la place.

## Démarrer

Installer Node.js 24 ou une version supérieure, ouvrir un terminal dans ce dossier, puis exécuter :

```sh
npm start
```

Ouvrir `http://127.0.0.1:8787`. Le projet ne demande pas d’installation de dépendances pour fonctionner. Pour les propositions par IA, utiliser **Connect a model** comme dans la version d’origine. Il est également possible de saisir les formulations manuellement.

## Principe

Un échange conserve deux modifications liées :

- le passage amélioré et sa formulation approuvée ;
- le passage condensé et sa formulation précédente, nécessaire à une restauration.

Avant l’application, un aperçu montre les deux changements et le nombre réel de mots du document. Dans ce parcours, le total configuré sert de plafond strict. Les autres contrôles de cibles de la version d’origine conservent leur fonctionnement.

Lorsqu’on change de compensation, l’application restaure l’ancienne coupe et applique la nouvelle dans une seule opération. Elle ne régénère pas le bénéfice approuvé. Le modèle, lorsqu’il est utilisé, fournit uniquement une proposition pour le passage choisi. Le texte extérieur à ce passage ne fait pas partie du remplacement accepté.

## Exemple sans modèle

Le dossier `examples/` contient :

- `exchange-demo-project.json` : un document fictif de quatre rubriques, prêt à importer ;
- `exchange-demo-source.md` : le même texte lisible ;
- `exchange-demo-candidates.json` : les passages sources et les formulations préparées à copier.

Le document initial contient **343 mots**. Les comptes ci-dessous ont été calculés avec le compteur de WordShift :

| Étape | Variation | Total |
| --- | ---: | ---: |
| Document initial | — | 343 |
| Explication de la Méthode et condensation du Contexte | +24 −25 | 342 |
| Conservation de l’explication, restauration du Contexte, condensation de la Conclusion | +24 −29 par rapport à l’original | 338 |

L’information sur le protocole est déjà fournie dans les notes du document fictif. L’exemple ne constitue pas un résultat scientifique.

1. Importer `exchange-demo-project.json` avec **Import**.
2. Cliquer sur **+ Make room** (ou **Make room here** dans Method). Dans le sélecteur de l’amélioration, choisir Method, sélectionner la phrase indiquée dans `benefit.source`, puis cliquer sur **Use selected passage**. Copier `benefit.replacement` dans le champ de remplacement.
3. Dans le sélecteur de compensation, choisir Background, sélectionner le passage indiqué dans `firstCompensation.source`, cliquer sur **Use selected passage**, puis copier sa proposition raccourcie. La sélection seule n’autorise pas une suppression : **Remove selected passage entirely** permet de la demander explicitement.
4. Vérifier l’aperçu, puis appliquer l’échange. Le total doit être de 342 mots.
5. Cliquer sur **Change compensation** sur la carte de l’échange, ou déplacer sa poignée sur Conclusion. Sélectionner le passage indiqué dans `alternativeCompensation.source` et entrer sa formulation plus courte. L’amélioration approuvée apparaît en lecture seule.
6. Prévisualiser et appliquer. Background doit retrouver exactement son texte original. L’explication de Method doit rester exactement identique à celle approuvée à l’étape 4. Le total doit être de 338 mots.
7. Utiliser Undo, exporter le projet ou recharger la page pour vérifier la conservation des décisions.

## Limites et décisions explicites

- Le mécanisme protège des formulations exactes. Il ne prétend pas vérifier automatiquement qu’une paraphrase préserve parfaitement le sens.
- Cette première version associe une amélioration qui ajoute des mots à une compensation qui en retire. Elle ne remplace pas les opérations ordinaires de reformulation sans augmentation de longueur.
- Les corrections et contradictions de contenu doivent être relues par l’auteur.
- Les propositions ordinaires déjà en attente doivent être acceptées ou rejetées avant de créer ou modifier un échange.
- Si un passage a changé, est ambigu, est verrouillé ou chevauche un autre engagement, l’application doit signaler le conflit plutôt que choisir silencieusement un emplacement.
- Un échange actif garde ses formulations liées protégées. Pour les modifier librement, il faut libérer explicitement cet échange ; cette opération conserve le texte courant.
- Un passage peut être raccourci manuellement ou proposé par le modèle. Le remplacement d’une compensation doit respecter le plafond même si la requête à l’IA visait un nombre de mots approximatif.
- Le nombre de mots est calculé sur les textes complets. Il ne résulte pas d’une addition de coûts sémantiques estimés.
- Les appels de modèle utilisent la connexion configurée par l’utilisateur. Les tests fournis utilisent des fournisseurs factices locaux ; ils ne démontrent pas la qualité rédactionnelle d’un modèle réel.
- Les parcours d’interface sont vérifiés par des tests de leurs vrais gestionnaires d’événements dans un DOM de test. Le rendu visuel dans un navigateur réel n’a pas pu être vérifié dans l’environnement de livraison, faute d’exécutable de navigateur disponible.

## Vérifier

```sh
npm test
npm run test:demo
```

Les tests couvrent le modèle de document, les propositions locales, le traitement des erreurs et les protections de la version d’origine. Les tests des échanges visent en particulier la préservation du bénéfice, la restauration de l’ancienne coupe, l’application atomique, les conflits et les comptes de mots.

## Ancrage HCI

La réification transforme le compromis en objet persistant. La manipulation de cet objet agit sur les passages associés, ce qui relève de la surrogate interaction. La sélection des deux côtés de l’échange saisit une relation éditoriale explicite et révisable. La contribution à vérifier expérimentalement est la possibilité de changer une compensation en conservant les décisions compatibles, avec moins de répétition et une meilleure compréhension des conséquences.
