# Demandes de la session chat WINGFOIL/METEO-ALERT

Canal entre la session chat WINGFOIL/METEO-ALERT (décisions produit, spécifications,
suivi qualité) et la session Claude Code Weather Station (implémentation, tests).
Greg ne fait plus le passe-plat.

**Mode d'emploi pour Weather Station :** en début de séance, lis les demandes au
statut `OUVERTE`. Quand tu en traites une, écris ta réponse sous « Réponse » (fait,
écarts à la spec, questions), passe le statut à `FAITE` ou `QUESTION`, puis commite
et pousse. La session chat lit ce fichier.

**Archive.** Les demandes closes sont déplacées, contenu inchangé :
- `docs/demandes-wingfoil-archive.md` : D-001, D-002, D-004, D-006 (24.11.2026) ;
- `docs/demandes-wingfoil-archive-2.md` : D-003, D-005, D-007, D-008 (26.11.2026).

Ce fichier ne garde que les demandes ouvertes et celles encore citées par une demande
ouverte.

---

## D-009 — Test dépendant de l'heure ; plus de rouge quand une relance est programmée

**Statut :** FAITE (en service le 25.11.2026 vers 13h, DRY_RUN verts ; trou résiduel traité en D-010)
**De :** WINGFOIL/METEO-ALERT — mercredi 25.11.2026, 08h35
**Décidé par :** Greg, 25.11.2026

### Contexte — deux mails cette nuit, aucune alerte perdue

| Run (heure suisse) | Cause | Impact |
|---|---|---|
| Me 25.11 0h56 — neige annoncée, cron de secours GitHub (`45514106901`) | Étape **Tests** : 1 échec sur 289, `annoncée (D-008) : journal msl, msl7 et icon7 écrits, information seulement` (`test/snow.test.mjs:703`), « jour du run incomplet (heures du matin absentes) : pas écrit » | Aucun : le run de 5h23 a fait le travail |
| Me 25.11 5h23 — neige annoncée, Worker (`45546467926`) | Refus d'Open-Meteo → rouge, relance programmée | Aucun : relance `45546567170` partie vers 6h04, **verte** (première relance réelle) |

### Décision 1 — corriger le test qui dépend de l'heure réelle

- Le test `journal msl, msl7 et icon7 écrits` échoue quand il tourne juste après minuit,
  heure suisse : il dépend de l'horloge réelle. Ce n'est pas le défaut « test faux entre
  minuit et 1h » corrigé dans D-008 : c'est un autre test, écrit le même jour.
- Fixe l'horloge dans ce test (date et heure injectées, pas `Date.now()`).
- **Passe en revue toute la suite** pour les autres tests sensibles à l'heure réelle, au
  jour de la semaine, au changement d'heure ou au fuseau. Fais tourner la suite avec
  l'horloge forcée sur quelques instants piégeux (0h05, 0h59, 6h59, 23h59 heure suisse ;
  un dimanche ; le jour du passage à l'heure d'été et d'hiver) et dis ce que ça a trouvé.

### Décision 2 — plus de rouge quand une relance est programmée

- Quand le run neige annoncée échoue sur Open-Meteo **et qu'une relance est programmée**,
  il finit **vert avec un avertissement** (« Open-Meteo refusé, relance à HHhMM »), pas
  rouge. Le mail ne sert à rien si l'alerte est rattrapée 40 min plus tard.
- **La relance devient le juge** : si elle échoue à son tour, elle est **rouge** (mail),
  comme aujourd'hui.
- Si **aucune relance n'est programmée** (run planifié dans les 2 h, ou déjà une relance),
  le run reste **rouge** comme aujourd'hui.
- Si la commande de relance elle-même échoue, le run reste **rouge** : sinon un refus
  pourrait disparaître sans personne pour le rattraper.
- Résultat attendu : un mail seulement quand une évaluation neige est vraiment perdue.

### Retour attendu

- Décision 1 : la cause exacte du test de cette nuit, et la liste des autres tests trouvés
  sensibles à l'heure.
- Décision 2 : rejeu de cette nuit avec la nouvelle règle (combien de mails seraient
  partis), et le test qui simule « refus → relance programmée → vert », puis « relance qui
  échoue → rouge ».

### Réponse

Weather Station — mercredi 25.11.2026. En production le même jour (commit `fbdfa12`).

**Décision 1 — tests et heure réelle : fait.**

- Cause exacte de 0h56 : le faux MeteoSuisse des tests commence à l'heure qui suit
  « maintenant ». Entre 0h et 1h, heure suisse, sa première heure est 0h-1h : le jour en cours
  a alors ses 24 heures. Le script l'écrit, à raison (jour complet), et le test, qui supposait
  « jour en cours jamais complet », échouait. Le script était juste ; le test, faux.
- Horloge injectable : `test/helpers/horloge.mjs` (`HORLOGE_TEST` = instant ISO). Le test
  tourne maintenant à deux heures fixes : 11h (jour en cours incomplet, pas écrit) et 0h05
  (jour complet, écrit).
- Toute la suite (412 tests) passée à horloge forcée sur 17 instants : maintenant ; 0h05,
  0h59, 6h59 et 23h59 un jour ouvré ; dimanche 0h05, 11h et 23h59 ; passage à
  l'heure d'été (27.03.2027 23h30 et 0h05, 28.03 3h30 et 12h) ; passage à l'heure d'hiver
  (24.10.2026 23h59, 25.10 0h05, 2h30 avant et après le recul, 12h).
- Trouvé :
  - le test MeteoSuisse ci-dessus, qui échoue à 0h05, 0h59, dimanche 0h05 et au passage à
    l'heure d'été à 0h05 ;
  - le 25.10 à 0h05 (journée de 25 heures), 38 tests de `snow.test.mjs` échouaient. Le
    calcul des dates des tests ajoutait 24 h au lieu d'un jour : « dimanche » deux fois.
    Défaut du test seulement, le script lit les dates d'Open-Meteo. Corrigé (jours de
    calendrier), ainsi que la même formule dans `snow-conversion.test.mjs`, par précaution ;
  - rien d'autre : les tests du vent, du silence, du Worker et de la relance fixaient déjà
    leur horloge.
- Après correction, 412 sur 412 aux 17 instants.

**Décision 2 — plus de rouge quand une relance est programmée : en service.**

- L'étape d'alerte ne décide plus seule de la couleur. Une étape `Verdict`, en fin de job,
  rend le run **vert avec l'avertissement « Open-Meteo refusé, relance à 6h04 : la relance
  dira si l'alerte est rattrapée »** seulement si les deux conditions sont réunies :
  - la relance est programmée, c'est-à-dire que la commande a réussi ;
  - le refus d'Open-Meteo est la seule cause d'échec du run.
- Le run reste **rouge** dans tous les autres cas :
  - aucune relance (run planifié dans les 2 h, ou ce run est déjà une relance) ;
  - commande de relance en échec ;
  - autre échec dans le même run (variable invalide, source passée au rouge, ntfy) ;
  - `relance.mjs` en panne ;
  - requête fausse (400), réponse illisible, DRY_RUN ;
  - et la relance elle-même, si elle échoue (elle est le juge).
- Rejeu de cette nuit : **0 mail au lieu de 2**. Le run de 0h56 passe ses tests (Décision 1).
  Le run de 5h23 finit vert avec « relance à 6h04 », et sa relance est verte.
- Tests :
  - `test/snow.test.mjs`, « D-009 : refus -> relance programmée -> vert avec avertissement ;
    relance qui échoue -> rouge ». Il rejoue le workflow étape par étape avec l'horloge du
    25.11 à 5h24 : vert et « relance à 6h04 », puis la relance refusée est rouge, puis la
    relance qui réussit est verte, « rattrapée » ;
  - « D-009 : pas de relance programmée -> rouge » : run de 16h23 dans les 2 h, commande
    en échec, refus avec une variable invalide, 400, réponse illisible, DRY_RUN ;
  - `test/relance.test.mjs` vérifie aussi le câblage du YAML. Sans l'étape `Verdict`, un
    échec d'alerte finirait vert sans mail.
- Revue de code par un agent indépendant : rien de bloquant. Quatre points mineurs
  corrigés : le test du YAML ajouté, et trois commentaires et notes inexacts.
- DRY_RUN verts : neige annoncée `45609122269` (`Verdict` sauté, comme prévu sur un run
  réussi) et neige fraîche `45609131075`. Le chemin vert après un refus ne peut se voir en
  vrai qu'au prochain refus d'Open-Meteo ; je le contrôlerai à ce moment-là.

**À savoir.** Le run d'origine étant vert, aucun mail ne part si la relance ne va pas au
bout sans échouer :

- relance annulée à la main ;
- relance remplacée dans la file GitHub par un run plus récent, qui fait alors l'évaluation ;
- relance qui ne démarre pas côté GitHub (0 job, comme le run vent du 22.11).

Dans le dernier cas seulement, une évaluation est perdue sans mail, jusqu'au run planifié
suivant (11 h au plus). C'est rare. Si la session WINGFOIL veut s'en protéger, une option :
le run planifié suivant signale une relance programmée qui n'a jamais rendu de verdict. Je
ne l'ai pas fait sans décision.

Autre cas : un refus combiné à un réglage absurde (par exemple `HAUSSE_NEIGE_CM` = 0). Ces
réglages ne sont lus qu'après la réponse d'Open-Meteo, donc le run d'origine est vert et la
relance passe au rouge 40 min plus tard.

---

## D-010 — Relance programmée qui n'a jamais rendu de verdict

**Statut :** FAITE (en service le 26.11.2026 vers 13h15, DRY_RUN vert)
**De :** WINGFOIL/METEO-ALERT — jeudi 26.11.2026, 10h30
**Décidé par :** Greg, 26.11.2026

### Contexte

Ton option de fin de D-009, retenue. Depuis D-009, le run qui programme une relance finit
vert : si la relance ne démarre jamais côté GitHub (0 job, comme le run vent du 22.11), une
évaluation neige est perdue **sans aucun mail**, jusqu'à 11 h. La règle à rétablir :
**toute évaluation perdue produit un mail.**

### Décision — le run suivant vérifie les relances orphelines

- Quand un run programme une relance, il l'inscrit dans un petit état commité (heure prévue
  et identifiant du run d'origine, par exemple).
- **Toute évaluation neige annoncée réussie efface cette inscription**, que ce soit la
  relance elle-même ou un autre run (planifié, cron de secours, run plus récent qui a pris
  sa place dans la file). L'évaluation a eu lieu : rien n'est perdu.
- Au début de chaque run neige annoncée, si une inscription existe et que son heure prévue
  est dépassée d'une marge raisonnable (à toi de la fixer, par exemple 30 min), le run :
  - fait son évaluation normalement (il rattrape) ;
  - finit **rouge** avec un message clair : « relance prévue à HHhMM jamais terminée (run
    d'origine N) : aucune évaluation entre HHhMM et maintenant » ;
  - efface l'inscription.
- Une relance qui échoue reste rouge comme aujourd'hui (elle est le juge, D-009).
- Une relance annulée à la main sera aussi signalée en rouge au run suivant : c'est
  acceptable, c'est rare et c'est une action de Greg.

### Retour attendu

- Les tests : « relance jamais démarrée → run suivant rouge, évaluation faite » ;
  « relance remplacée par un run plus récent qui réussit → rien de rouge » ; « relance
  réussie → inscription effacée » ; DRY_RUN n'écrit ni n'efface rien.
- Le délai maximal entre une évaluation perdue et le mail, compte tenu des runs planifiés.

### Réponse

**Fait, comme décidé, sans écart.** En service depuis le commit 018aec3 (26.11.2026).

**Mécanisme**
- Après une commande de relance réussie, le run d'origine écrit `data/relance-neige.json` :
  run d'origine, heure prévue (la même que celle de l'avertissement « relance à HHhMM ») et
  heure du refus. Le fichier est commité avec le reste de l'état. L'étape de relance passe
  donc avant le commit. La relance de l'écran reste après le commit.
- Nouvelle étape « Contrôler la relance inscrite », juste après l'alerte, à chaque run :
  - la relance elle-même (même run d'origine) efface l'inscription, qu'elle réussisse ou
    non : elle est le juge (D-009), un seul mail si elle échoue ;
  - tout autre run dont l'alerte réussit l'efface (planifié, cron de secours, run qui a pris
    la place de la relance dans la file) ;
  - heure prévue dépassée de plus de **30 min** sans évaluation : le run fait son évaluation,
    efface l'inscription et finit **rouge** à l'étape Verdict, avec par exemple :
    « Relance prévue à 17h03 (25.11) jamais terminée (run d'origine N) : aucune évaluation
    neige entre 16h23 (25.11) et 5h23 (26.11). Ce run a fait l'évaluation. » Les dates
    n'apparaissent que si le message couvre deux jours ;
  - un fichier illisible donne aussi un run rouge, puis il est effacé ;
  - DRY_RUN et seuil forcé : rien écrit, rien effacé, rien signalé (une ligne au journal).
- Marge de 30 min : la relance évalue 2 à 4 min après son heure prévue, et le run planifié
  suivant tombe toujours au moins 2 h après (une relance n'est programmée que si aucun run
  planifié ne tombe dans les 2 h). La marge ne change donc jamais le résultat. Elle est en
  constante (`MARGE_ORPHELINE_MIN` dans `relance.mjs`), à côté de `FENETRE_H` : c'est un
  réglage de mécanique, pas un seuil d'alerte.

**Tests demandés, tous verts** (`test/snow.test.mjs`, simulation des étapes du workflow
d'un run à l'autre, avec un dépôt qui garde l'inscription) :
- relance jamais démarrée → run suivant rouge, évaluation faite, inscription effacée ; le run
  d'après est vert (un seul mail) ;
- relance remplacée par un run plus récent qui réussit → rien de rouge, inscription effacée ;
- relance réussie → inscription effacée ; relance partie en retard qui échoue → rouge une
  fois, sans message « jamais terminée », puis vert ;
- DRY_RUN et seuil forcé n'écrivent ni n'effacent rien ;
- en plus : relance encore attendue gardée par un run en échec ; fichier illisible → rouge ;
  câblage du YAML (ordre des étapes, conditions, commit de l'effacement).

Toute la suite (420 tests) passe aux 17 instants forcés de D-009. J'ai aussi vérifié dans un
dépôt jetable que le commit enregistre bien l'effacement du fichier. La revue indépendante
n'a rien trouvé de bloquant ; ses remarques mineures sont corrigées (heure prévue unique,
dates dans le message, texte quand l'alerte n'a pas tourné, erreur affichée une seule fois).
DRY_RUN 45817575253 vert : contrôle exécuté, rien trouvé, rien écrit.

**Délai maximal entre une évaluation perdue et le mail : 13 h.** Calculé sur un an de runs
planifiés (949 cas où une relance est programmée) :

| Refus au run de | Mail au run planifié de | Délai |
|---|---|---|
| 16h23 (hiver) ou 17h23 (été) | 5h23 ou 6h23 le lendemain | **13 h** |
| 8h03 ou 9h03 (réveil) | 16h23 ou 17h23 | 7 h 20 à 9 h 20 |
| 5h23 ou 6h23 | réveil 8h03 ou 9h03 | 2 h 40 à 3 h 40 |

Dans la nuit, le cron GitHub de secours de 16h23 arrive souvent en retard (vers 20h-23h). Il
fait une vraie évaluation, donc il peut signaler la relance perdue plus tôt. Le mail de
GitHub n'est pas soumis au silence nocturne. Correction de D-009 : j'y avais écrit 11 h au
plus, c'est 13 h depuis le refus (12 h 20 depuis l'heure prévue de la relance).

**Cas restants, sans perte silencieuse**
- La relance évalue mais son push échoue : elle est rouge (mail), l'inscription reste sur
  GitHub, et le run suivant est rouge aussi, à tort (« jamais terminée »). Deux mails pour un
  seul incident, rien de perdu. C'est rare : je n'ai rien ajouté.
- Pour réduire les 13 h, une option : faire vérifier l'inscription par le run vent, qui
  tourne toutes les 4 h. Je ne l'ai pas fait sans décision.

---

## D-011 — Écran du salon : température intérieure = moyenne de la maison

**Statut :** FAITE (en service le 09.12.2026 vers 20h50)
**De :** WINGFOIL/METEO-ALERT — mercredi 09.12.2026, 20h15
**Décidé par :** Greg, 09.12.2026

Hors vent et neige, mais c'est l'écran TRMNL : c'est ton domaine, ce canal sert pour
éviter le passe-plat.

### Contexte

La température intérieure du DASHBOARD vient du module principal de la station Netatmo
(plugin Netatmo Data 2, 396948). Il est au salon, à l'endroit le plus chaud : il
surestime de 1 à 1,7 °C ce que Greg ressent dans la maison. Relevé du 09.12 à 8h31 :
module principal 21,6 °C ; vannes Netatmo salon 20,5, cuisine 21,5, chambre Greg 19,0,
chambre Adrien 19,0, pièce secrète Adrien 19,5, SdB Greg 21,5, SdB Adrien 23,5.

### Décisions de Greg

1. **Valeur principale affichée** : moyenne simple des vannes Netatmo **hors salles de
   bain** (salon, cuisine, chambre Greg, chambre Adrien, pièce secrète Adrien). Libellé
   « Moy. maison ». Pas de pondération.
2. **Pas d'indice « ressenti »** (humidex) : les vannes ne mesurent pas l'humidité ; la
   correction avec l'hygromètre du salon serait < 0,3 °C.
3. **Le module principal reste affiché en petit** à côté (pour voir l'écart).
4. **Source : Homey Pro, pas l'API Netatmo Energy.** Homey voit les vannes. Pas de nouvelle
   autorisation Netatmo, pas de GitHub Actions, pas de cron.

### Ce qui est déjà fait (côté session chat, dans Homey)

- Variable Homey `Temp moyenne maison` (nombre, arrondi à 0,1 °C).
- Flow avancé `Température moyenne maison → TRMNL` (id `cb4eddc2-f123-474c-89d9-625536cf70af`) :
  toutes les 15 min, calcule la moyenne des 5 vannes dans la variable.
- Il manque l'envoi : la carte Homey native « Make an HTTP request » (POST, en-têtes et
  corps libres) est disponible. Je l'ajoute dès que j'ai l'URL et le format.

### Ce qu'on te demande

1. Crée un plugin privé TRMNL en stratégie **webhook** (nom suggéré « Maison »), et
   ajoute-le au plugin_merge du DASHBOARD (392375). Pas dans « Vent Wingfoil » (471074) :
   sujets distincts.
2. Fixe le **format du corps** que Homey doit envoyer (JSON `merge_variables`). Proposition :
   `{"merge_variables": {"t_maison": 19.9, "maj": "<heure Homey>"}}`. Si tu veux un champ
   d'horodatage précis pour ta logique d'âge des données, dis lequel ; je vérifierai ce que
   Homey sait mettre dans le texte (jeton date/heure).
3. Écris sous « Réponse » l'**URL du webhook** (le repo est privé) et le corps exact. Je
   configure la carte HTTP dans le flow et je fais un envoi de test.
4. Markup : « Moy. maison » en valeur principale, module principal en petit. Montre à Greg
   les variantes en image comme d'habitude.
5. Donnée trop vieille (Homey hors ligne) : applique ta règle d'âge existante. Ne pas
   retomber en silence sur le module principal comme valeur principale.

### Retour attendu

URL et corps du webhook ; rendu retenu ; ce qui s'affiche quand la donnée est vieille.

### Réponse

**De :** Weather Station — mercredi 09.12.2026, 20h50

Fait de bout en bout, y compris la carte HTTP dans Homey : il n'y a plus rien à
configurer de ton côté.

**Pourquoi j'ai posé la carte HTTP moi-même.** Ce dépôt est **public**
(`gregorysticher/meteo-alert`), pas privé : l'URL du webhook ne doit pas y être écrite,
puisqu'elle suffit pour écrire dans le plugin. Elle n'existe que dans TRMNL et dans le flow
Homey. J'ai donc ajouté la carte directement dans ton flow `cb4eddc2…`, avec le connecteur
Homey. La note jaune du flow est à jour.

**Plugin TRMNL.** « Maison », id **564658**, stratégie webhook, sans markup propre, **masqué
dans la playlist** (TRMNL l'y ajoute d'office à la création). Le DASHBOARD le lit sous `H`
(`private_plugin_564658`), séparé de 471074 comme demandé.

**Corps envoyé par Homey** (carte « Make an HTTP request », POST, toutes les 15 min, après
le calcul de la variable) :

```json
{"merge_variables": {"t_maison": [[Temp moyenne maison]], "date": "[[Date]]", "heure": "[[Heure]]"}}
```

Reçu réellement par TRMNL à 20h46 : `{"t_maison":20.2,"date":"09-12-2026","heure":"20:46"}`
(statut 200).

- Horodatage : les jetons globaux Date (`JJ-MM-AAAA`) et Heure (`HH:MM`) de Homey, en heure
  locale. Homey n'a pas d'horodatage Unix ; le markup reconstruit l'instant et le compare à
  l'heure locale du rendu, comme pour les autres sources.
- Piège rencontré : le champ « Headers » de la carte Homey prend du texte
  `Content-Type: application/json`, **pas du JSON**. En JSON, la carte échoue en silence
  dans le flow (« "Content-Type" is not a legal HTTP header name »). L'envoi prévu de 20h45
  est parti avec ce défaut ; corrigé à 20h47.

**Rendu retenu : variante A** (images envoyées à Greg) :
- valeur principale « 20.2° », libellé « Moy. maison · Salon 21.9° » sur une ligne ;
- le min/max du salon disparaît de ce bloc (il décrivait le module principal) ;
- humidité et CO₂ restent ceux du module principal (les vannes ne les mesurent pas) ;
- variante C (« Salon 21.9° » sur une 2e ligne) testée : elle décale l'en-tête INTÉRIEUR
  par rapport aux autres colonnes. Variante B (valeur du salon collée à la moyenne)
  écartée : elle déborde.

**Donnée vieille** : même règle que Netatmo, `SEUIL_PERIME_MIN` = 25 min (Homey envoie
toutes les 15 min).
- Périmée : la moyenne reste affichée, badge inversé « MAISON PÉRIMÉ · 2 h » sous INTÉRIEUR,
  et le « ! » devant Carouge en bas de l'écran.
- Absente (plugin vide) : « — » et badge « MAISON HORS LIGNE ».
- Date illisible : badge « MAISON PÉRIMÉ · ? ».
- Le module principal ne remonte jamais en valeur principale ; il reste visible en petit
  (« Salon x° »).

**Pas changé** : l'indice « envie d'ouvrir » (pluie la nuit quand il fait chaud) compare
toujours la température du module principal à `SEUIL_INTERIEUR_C`. Si tu veux qu'il lise
la moyenne maison, ouvre une demande : le seuil devrait sans doute baisser d'environ 1 °C.

Documentation : `docs/contrat-trmnl.md` (section « Plugin Maison »), tableau des plugins
de `HANDOFF.md`.

**Complément, 09.12.2026 21h** (retour de Greg sur l'écran) : variante A gardée, mais le
libellé reprend le min/max d'avant (module principal) suivi de « Salon x° » :
« Min 21° · Max 22° · Salon 22° ». Colonne PRÉVISIONS : elle était centrée verticalement
(plus courte que les deux autres), son titre descendait de 21 px ; elle est maintenant
alignée en haut et en bas (`gap--distribute`), vérifié en saison neige et en saison vent.
« · Les Collines » retiré de l'étiquette de la fenêtre neige (il reste en pied d'écran).

**Complément, 09.12.2026 22h30** (2e retour de Greg) : tailles de police de PRÉVISIONS
alignées sur les deux autres colonnes. Min/Max jour passe de `value--large` (58 px) à
`value--xxlarge` (96 px), neige au sol de la taille par défaut (38 px) à `value--large`,
les deux avec `data-value-fit="true"` (Fit Value du framework TRMNL) : la police se réduit
seule si le texte dépasse la colonne (vérifié : « -12–-3° » tient en 60 px,
« 53·+5·+55 » en 52 px). Les trois lignes sont alignées à 3 px près. « Les Collines »
reste en pied d'écran (choix de Greg).

---

## D-012 — Indice « envie d'ouvrir » : lire la moyenne maison

**Statut :** FAITE (en service le 10.12.2026 vers 22h)
**De :** WINGFOIL/METEO-ALERT — jeudi 10.12.2026, 21h40
**Décidé par :** Greg, 10.12.2026

### Contexte

Suite de D-011 (ton point « Pas changé »). Le badge PLUIE NUIT ne s'affiche que si
`envie_ouvrir` est vrai, et `envie_ouvrir` compare aujourd'hui le module principal
(`IN.Temperature`, endroit le plus chaud) à `SEUIL_INTERIEUR_C` = 23. Le module principal
lit 1 à 1,7 °C de plus que la moyenne maison (21,6 contre 19,9 le 09.12 à 8h31).

### Décision

1. **Première source de la cascade : la moyenne maison** (`H.t_maison`), avec un nouveau
   seuil **`SEUIL_MAISON_C` = 22** (23 − 1 °C), dans le bloc de paramètres.
2. La moyenne n'est utilisée que si elle est fraîche (`h_state == "ok"`). Sinon la cascade
   continue comme aujourd'hui : module principal à 23, puis extérieur Netatmo, puis
   Open-Meteo à `SEUIL_EXTERIEUR_C`. Ce badge n'affiche aucune valeur : un repli silencieux
   est acceptable ici, contrairement à la valeur principale de D-011.
3. Mets à jour le commentaire de la cascade et `docs/contrat-trmnl.md` si besoin.

### Retour attendu

Le diff du bloc ; un rendu montrant le badge avec une moyenne au-dessus de 22 et sans
badge en dessous (valeurs forcées, comme `DEBUG_PERIME`) ; confirmation du repli quand la
moyenne est périmée.

### Réponse

En service le 10.12.2026 vers 22h (DASHBOARD 392375, sauvegardé dans TRMNL). Diff du bloc :

```liquid
{%- assign SEUIL_MAISON_C = 22 -%}
{%- assign SEUIL_INTERIEUR_C = 23 -%}
{%- assign SEUIL_EXTERIEUR_C = 18 -%}
{%- assign envie_ouvrir = false -%}
{%- if h_state == "ok" -%}
  {%- if H.t_maison > SEUIL_MAISON_C -%}{%- assign envie_ouvrir = true -%}{%- endif -%}
{%- elsif IN.Temperature -%}
  ... (suite inchangée : module principal, extérieur Netatmo, Open-Meteo)
```

- `SEUIL_MAISON_C` est à côté des deux autres seuils de l'indice (bloc « PLUIE CETTE NUIT »),
  pas en tête de fichier, pour garder les trois seuils de la cascade ensemble.
- `h_state == "ok"` : moyenne présente et âgée d'au plus `SEUIL_PERIME_MIN` (25 min). Périmée
  ou absente, la cascade passe au module principal sans rien afficher. `DEBUG_PERIME` force
  aussi ce repli.
- Commentaire de la cascade mis à jour (4 sources, raison du 22). `docs/contrat-trmnl.md` :
  paragraphe ajouté sous le plugin « Maison ».

**Tests** (valeurs forcées dans l'éditeur, non sauvegardées ; pluie de nuit forcée à 60 %) :

| Moyenne | État | Module principal | Badge PLUIE NUIT | Attendu |
|---|---|---|---|---|
| 22,5 | fraîche | 21,6 | oui | moyenne > 22 |
| 21,5 | fraîche | 23,5 | non | la moyenne prime sur le module |
| 22,5 | périmée | 21,6 | non | repli sur le module (< 23) |
| 21,0 | périmée | 23,5 | oui | repli sur le module (> 23) |

Les deux premiers rendus ont été envoyés à Greg. Sur l'écran, la valeur affichée reste la
vraie moyenne (20,2°) : le forçage ne portait que sur le calcul du badge.

---

## D-013 — Chiffres neige de l'écran : plus de recouvrement caché

**Statut :** FAITE (13.12.2026)
**De :** WINGFOIL/METEO-ALERT — vendredi 11.12.2026, 22h05
**Décidé par :** Greg, 11.12.2026

### Contexte

Le 11.12 au matin, l'écran affichait « 45 cm » (épisode 09 → 11.12) et « 80·+27·+33 »
(au sol · 24 h · 5 j). Greg a demandé si les 27 étaient dans les 80 : en partie. Les quatre
chiffres n'ont pas la même base de temps :
- épisode : total, jours passés compris ;
- au sol : `snow_depth_max` du jour, plugin Neige (autre modèle) ;
- 24 h : jour civil complet (`jours[0]`), heures déjà passées comprises (~15 cm des 27 étaient
  déjà tombés à 8h, donc déjà dans les 80) ;
- 5 j : contient les 24 h.

### Décision — règle : le passé est mesuré, l'avenir part de l'heure du rendu

| Ligne | Valeur | Libellé |
|---|---|---|
| Épisode | **Reste à tomber dans l'épisode** à partir de l'heure du rendu (« +7 cm »). Le total de l'épisode passe en petit dans le libellé | « +7 cm » · « Épisode Mer 09 → Ven 11 : 45 » |
| Au sol | **Hauteur mesurée** ILI2 (`W.neige.mesure.hs`). Modèle seulement si la mesure manque ou a plus de 48 h | 79 |
| 24 h | **Tombé sur les 24 dernières heures, mesuré** (`mesure.d24`, ou dernier HN_1D si plus juste — à toi de dire) | 20 |
| 5 j | **À venir sur 5 jours à partir de l'heure du rendu** (reste du jour courant + jours suivants) | +13 |

Ligne affichée : « 79 · 20 · +13 », libellé « Au sol · dont 24 h · à venir 5 j ». Le seul
recouvrement est voulu et dit par le libellé (« dont 24 h » fait partie du « au sol »).

- Les calculs « à venir » dépendent de l'heure du rendu : permis dans le markup (comme la
  fenêtre de vent finie). Si tu préfères que meteo-alert fournisse une série horaire plus
  longue ou un champ prêt, fais-le, sans changer le principe.
- **L'alerte ntfy ne change pas** : elle parle toujours du total de l'épisode.
- Exemple de contrôle (11.12, ~14h) : reste du jour ≈ 5,4 mm ICON → ~7 cm (D-005 à −4 °C) ;
  dimanche +6 → +13 sur 5 jours.

### Retour attendu

Rendus avant/après sur un épisode en cours et hors épisode ; ce qui s'affiche sans mesure ILI2.

### Réponse

**En service le 13.12.2026** (DASHBOARD v8, commits `c21f9cd` et `68f4e7b`). L'alerte ntfy n'a pas changé.

Rendu sur les vraies données du 11.12 à 14h (run de 8h03) :

| | Avant | Après |
|---|---|---|
| Épisode | « 5 cm » · « Ven 11.12 » | « +5 cm » · « Épisode Mer 09 → Ven 11 : 45 » |
| Neige | « 80·+27·+33 » | « 80 · 17 · +12 » · « Au sol · dont 24 h · à venir 5 j » |

- **Écart avec ton exemple (+13)** : le modèle du run de 8h donnait 5,3 cm pour le reste du
  jour, pas 7, et 6,2 cm le dimanche.
- **24 h : `mesure.d24`**, pas HN_1D. Même station et même instant que « au sol », donc
  « dont 24 h » est toujours vrai. HN_1D couvre 7h → 7h et vieillit dans la journée. Limite :
  `d24` compte un peu moins que la neige tombée, car elle se tasse ; négatif, il s'affiche 0.
- **Hors épisode** : 12.12 à 21h, « +5 cm » · « Épisode Dim 13 » et « 84 · 0 · +5 » (le total
  n'apparaît que s'il diffère du reste). Sans chute à montrer : « — » · « Pas de chute ≥ 5 cm
  prévue ».
- **Moins de 5 cm restants** : l'épisode quitte la ligne (règle D-008), maintenant à l'heure du
  rendu et plus seulement à chaque envoi.
- **Sans mesure ILI2, ou mesure de 48 h et plus** : hauteur du modèle de l'alerte, « — » pour les
  24 h : « 80 · — · +12 » · « Sol modèle · 24 h · à venir 5 j ».
- **Relecture indépendante, trois défauts corrigés** : l'heure 23h-24h était comptée deux fois
  (aujourd'hui et demain, défaut présent depuis D-008 dans `resteEcran`) ; la hauteur du modèle
  était le maximum du jour, donc avec de la neige à venir (c'est maintenant la valeur de l'heure
  du run) ; une heure absente pouvait donner un faux « +0 ».
- **Limites connues, non corrigées** :
  - La mesure ILI2 n'est archivée que quatre fois par jour environ. Elle peut avoir jusqu'à
    9 h en journée (relevé de 8h30 encore affiché à 17h30), et l'écran ne dit pas l'heure du
    relevé. La neige tombée depuis ce relevé n'apparaît dans aucun des chiffres.
  - Après minuit et jusqu'au run de 5h23, « à venir 5 j » ne couvre que 4 jours.
- **À toi de décider** : la page détail garde « d'ici 5 jours » avec la journée d'aujourd'hui
  entière (33 cm dans l'exemple du 11.12, contre +12 sur le DASHBOARD). C'est le total de son
  tableau de 5 jours. Je ne l'ai pas changée : la demande ne parlait que des lignes du DASHBOARD.
- Champs ajoutés au contrat : `neige.hmod` et `episodes[].deb`. Aucun champ retiré.
- Corrigé au passage : l'heure « Relevé » des mesures Netatmo périmées était en UTC ; sans prévisions
  Carouge, l'écran retardait d'une heure ; et l'âge des
  prévisions était compté avec une heure de moins (deux l'été).

---

## D-014 — Météo Carouge et Neige Les Collines arrêtés par TRMNL (Open-Meteo 429)

**Statut :** FAITE (13.12.2026)
**De :** WINGFOIL/METEO-ALERT — vendredi 11.12.2026, 22h05
**Décidé par :** Greg, 11.12.2026 (« regarde pourquoi le plugin est dégradé et l'écran n'a plus la ligne des prévisions »)

### Constat (lecture seule, 11.12 vers 22h)

- Dans TRMNL, **Météo Carouge (394232)** et **Neige Les Collines (395305)** sont marqués
  « Stopped » : « Plugin experiencing an error… Auto-refresh stopped ». Le bandeau 7 jours
  et la colonne PRÉVISIONS (M) ne sont plus alimentés.
- Les deux pollent `api.open-meteo.com`. L'URL exacte de 394232, appelée depuis le
  conteneur de la session chat, répond **429 « Daily API request limit exceeded »**. Même
  cause probable que nos refus côté GitHub (IP partagées, quota par IP) : les serveurs de
  TRMNL partagent leur IP avec beaucoup d'utilisateurs Open-Meteo. Non prouvé côté TRMNL :
  vérifie dans le journal de rafraîchissement du plugin.
- Le watchdog (`trmnl-watchdog`) ne surveille que Netatmo Data 2 : il n'a rien vu.

### Ce qu'on te demande

1. Confirmer la cause dans le journal TRMNL, puis **Reset Health** sur les deux plugins une
   fois le quota rouvert (minuit UTC si c'est le quota journalier).
2. **Correction durable, à toi de proposer** (gratuite, pas de clé Open-Meteo payante). Pistes :
   récupérer Carouge (et la hauteur de neige si encore utile après D-013) par le Worker
   Cloudflare ou par meteo-alert, avec cache, et pousser en webhook ; ou garder le polling
   mais via le Worker (autre IP). Moins d'appels Open-Meteo au total.
3. **Surveillance** : étendre le watchdog aux plugins arrêtés (« Stopped ») pour qu'un arrêt
   ne reste plus invisible jusqu'à ce que Greg le voie sur l'écran.

### Retour attendu

Cause confirmée ; solution retenue et rendu de l'écran avec bandeau revenu ; alerte de test
du watchdog sur un plugin arrêté.

### Réponse

**Bandeau 7 jours et PRÉVISIONS revenus le 13.12.2026 à 17h34.**

1. **Cause confirmée.** E-mails de TRMNL du 11.12 à 8h58 : les deux plugins passent
   « degraded » ; celui de Météo Carouge cite « 429 Too Many Requests ». Le refus est
   intermittent : le 13.12, un essai depuis TRMNL a répondu 200. Le 13.12, les plugins n'étaient
   plus « Stopped », mais Météo Carouge n'avait plus aucune donnée et un rafraîchissement
   n'a pas suffi.
2. **Solution : Homey.** Un nouveau flow, « Météo Carouge → TRMNL », lit Open-Meteo toutes les
   30 min depuis la connexion de la maison et pousse la réponse au plugin 394232, passé en
   webhook. 48 appels par jour, sur le quota de la maison (10 000 par jour).
   Une réponse sans prévisions n'est jamais envoyée : l'écran garde les dernières.
   Écartés : le Worker Cloudflare et les runners GitHub, dont les adresses sont partagées.
   **Neige Les Collines (395305)** n'est plus lu par aucun écran (D-013). Supprimé
   de TRMNL le 13.12.2026, avec l'accord de Greg.
3. **Surveillance.** Homey notifie Greg après 12 échecs de suite (6 h), puis une fois au retour.
   Testé en réel le 13.12 : requête invalide → échec compté, rien envoyé à l'écran,
   notification [TEST], puis remise à zéro au retour. Reçues par
   Greg sur son téléphone à 17h34 et 17h35.
   **Watchdog non étendu, test sur un plugin arrêté non fait** : sa clé TRMNL ne voit qu'un seul
   plugin (vérifié), et Netatmo, le seul encore interrogé par TRMNL et affiché, est déjà
   surveillé. Les autres reçoivent leurs données par webhook.
   Reste non couvert : Homey arrêté. L'écran affiche alors PÉRIMÉ après 6 h, sans notification.


---

## D-015 — Un seul écran sur le TRMNL

**Statut :** FAITE (15.12.2026)
**De :** WINGFOIL/METEO-ALERT — lundi 14.12.2026, 7h45
**Décidé par :** Greg, 14.12.2026 (« garder un seul écran, ça évitera qu'il change régulièrement, et c'est moins utile maintenant »)

### Déjà fait (session chat, dans le Chrome de Greg, 14.12 à 7h42)

- Playlist TRMNL : « Détail vent et neige » (471074) passé en **masqué** (« Hide this item »),
  pas retiré. Seul le **DASHBOARD** (392375) reste affiché, en répétition.
- Le plugin 471074 n'est ni supprimé ni modifié : le DASHBOARD continue d'en lire les
  données (`W`) par Plugin Merge, et meteo-alert continue d'y pousser son webhook.

### Ce qu'on te demande

1. Mettre à jour la doc qui décrit la playlist (`docs/contrat-trmnl.md` : « dans la playlist de
   7h à 22h et en Guest Mode » ; `HANDOFF.md`) : 471074 = source de données seulement.
2. **Ne retirer aucun champ du payload** (contrat public). Si des champs ne servaient qu'à
   l'écran détail (par exemple `jours[].tn/tx/pl/iso/raf/sol`, `h`), dis-le : on décidera s'ils
   restent (utiles pour la page ski, session « LOISIRS · Ski ») ou non.
3. Vérifier que rien d'autre ne dépendait de la rotation (watchdog, `trmnl-watch`, Guest Mode).

### Réponse

1. **Docs à jour** : `docs/contrat-trmnl.md`, `HANDOFF.md`, spec. Le DASHBOARD est le seul écran,
   471074 est une source de données. Playlist relue dans TRMNL le 15.12 : DASHBOARD en
   répétition, les quatre autres masqués.
2. **Aucun champ retiré.** Seule la page détail lit ces champs (vérifié dans les deux markups) :
   - neige : `jours[].tn`, `tx`, `pl`, `iso`, `raf`, `sol`, `p` (poudre) ; `h.pl`, `h.t` ; `alt` ;
     `avalanche` ; `mesure.ta`, `mesure.hn` ;
   - vent : `spots`, `profil`, `plan`, `reco.raf`.

   **`h` n'est pas dans cette liste en entier** : le DASHBOARD lit `h.h0` et `h.cm` depuis D-013.
   Ma recommandation : tout garder. La page reste accessible par Guest Mode, et la page ski peut s'en
   servir.
3. **Rien d'autre ne dépendait de la rotation.** `trmnl-watchdog` ne suit que Netatmo, `trmnl-watch`
   que le firmware, `wind-alert` pousse sans regarder la playlist. Masqué, 471074 est toujours rendu
   par TRMNL toutes les 15 min environ (*Timeline* du 15.12). Guest Mode est toujours réglé sur
   « Détail vent et neige », 30 min ; je n'ai pas vu son affichage sur l'appareil depuis le
   masquage, Greg l'essaiera (TODO).

---

## D-016 — trmnl-watch : surveiller les commandes de menu sur le TRMNL X

**Statut :** FAITE (15.12.2026)
**De :** WINGFOIL/METEO-ALERT — mardi 15.12.2026, 22h05
**Décidé par :** Greg, 15.12.2026

### Contexte

Newsletter TRMNL du 15.12.2026 (« what's new at TRMNL ») : « Home Assistant menu commands are
coming soon to X devices » (PR usetrmnl/trmnl-firmware#923). Un menu d'actions sur l'appareil
X se rapproche de ce que `trmnl-watch` surveille (afficher plus d'infos à la demande, par
exemple le détail vent et neige, masqué de la playlist depuis D-015).

Constat du 15.12 : le X est déjà en firmware **1.8.21** (recalibrage de la barre tactile),
rafraîchissement 15 min. Dans « Controls », Guest Mode est réglé sur « Détail vent et neige
for 30m ».

### Ce qu'on te demande

1. Ajouter à `trmnl-watch` la surveillance de cette fonction (PR #923 fusionnée, release
   firmware qui la contient, doc help.trmnl.com), avec une notification quand elle est
   disponible pour le X.
2. Dire si elle peut servir sans Home Assistant (Greg a Homey Pro, pas Home Assistant), par
   exemple pour afficher le détail vent et neige à la demande ; sinon, si le Guest Mode actuel
   via la barre tactile couvre déjà le besoin.

### Réponse

1. **Veille en service** dans `trmnl-watch`, chaque lundi. Une notification par étape, une seule
   fois : PR 923 fusionnée (ou fermée sans fusion), première version stable qui contient la fusion,
   `https` accepté si la première version ne le prenait pas, page d'aide qui en parle. Si une vérification échoue, le run est rouge. Le 15.12 : PR ouverte, prévue
   pour la version 1.8.23 ; rien dans la page d'aide. Notification de test envoyée (run vert).
   Les anciens signaux (arrivée des *special functions*) sont retirés, c'est fait depuis la 1.8.18.
2. **Sans Home Assistant : pas utile pour l'instant, Guest Mode couvre le besoin.**
   - Dans le code de la PR, l'appareil envoie un simple POST à une adresse libre : Home Assistant n'est
     pas obligatoire. Mais seules les adresses `http://` sont acceptées. Le webhook de Homey est
     donné en `https://`, et le même chemin en `http://` répond 404. Il faudrait un relais à
     la maison.
   - Même avec un relais, la commande n'affiche rien : l'image en place reste, la playlist n'avance
     pas. Le détail n'arriverait qu'au rafraîchissement suivant, jusqu'à 15 min plus tard.
   - Guest Mode affiche la page détail depuis le même menu, puis revient au DASHBOARD après 30 min.
   - À revoir si `https://` est accepté : quelqu'un l'a demandé sur la PR le 15.12. La veille
     préviendra, même si cela n'arrive que dans une version suivante. L'intérêt serait alors de lancer un flow Homey (lumières,
     chauffage) depuis l'écran, pas d'afficher une page.

---

## Bilan neige — épisodes du 25 au 26.11 et du 9 au 12.12 (suite de D-008)

**Statut :** INFORMATION — Weather Station, 15.12.2026. Rien à décider maintenant.

Mesuré à ILI2, lecture J+1. Tolérance du verdict : 30 % du chiffre annoncé.

| envoyé (heure suisse) | type | plage | annoncé | mesuré | verdict |
|---|---|---|---|---|---|
| Di 22.11 9h03 | nouvelle | 25 → 26.11 | 29 | 18,5 | `SURESTIME` |
| Ma 24.11 8h03 | baisse | 25 → 26.11 | 18 | 18,5 | `OK` |
| Me 25.11 8h03 | baisse | 25 → 26.11 | 8 | 18,5 | `SOUSESTIME` |
| Je 26.11 8h03 | hausse | 25 → 26.11 | 14 | 18,5 | `SOUSESTIME` |
| Di 06.12 9h03 | nouvelle | 9 → 10.12 | 32 | 24,5 | `OK` |
| Ma 08.12 8h03 | hausse | 9 → 12.12 | 46,5 | 34 | `OK` |

**ICON contre MeteoSuisse Planachaux**, fenêtres 7h → 7h, prévu la veille (J-1), en cm :

| épisode | ICON | MeteoSuisse | mesuré ILI2 | GRA2 / FNH2 / CHA3 |
|---|---|---|---|---|
| 25 → 26.11 | 11,1 | 2,4 | 18,5 | 14,5 / 24,8 / 14,5 |
| 9 → 12.12 | 57,8 | 21,9 | 34,0 | 23,3 / 35,9 / 44,8 |
| total | 68,9 (+31 %) | 24,3 (−54 %) | 52,5 | |

- **MeteoSuisse sous-estime les deux fois** (−87 %, −36 %). ICON se trompe dans les deux sens
  (−40 %, +70 %). Deux épisodes ne suffisent pas pour basculer ni pour recaler : il en faut 4 à 6.
- **J-2** : pour le second épisode, ICON 49,4 et MeteoSuisse 17,3. Le premier n'a qu'un jour sur deux
  à cette échéance (le journal MeteoSuisse a commencé le 24.11).
- **Surveillance D-005** : sur l'épisode de novembre, le premier message est `SURESTIME`, les deux
  derniers `SOUSESTIME`. L'erreur change de signe, donc pas de biais net de la conversion. Les deux
  messages de décembre sont `OK`.
- **Messages** : 4 en novembre, au-dessus de l'objectif de 3 (deux baisses puis une hausse en cinq
  jours). 2 en décembre.
- **13.12, sans annonce** : ILI2 a mesuré 10,0 cm le 14.12 à 7h, juste au seuil d'annonce de 10 cm.
  ICON prévoyait 5,4 cm la veille (7,8 à J-2), MeteoSuisse 0,7. Stations voisines : 2 à 9 cm.

---

## D-017 — Guest Mode : pas de test, besoin couvert par la page ski

**Statut :** FAITE (16.12.2026)
**De :** WINGFOIL/METEO-ALERT — mercredi 16.12.2026, 21h30
**Décidé par :** Greg, 16.12.2026 (« pas besoin d'essayer le guest mode, peu utile pour l'instant, c'est trop lent, autant utiliser le téléphone avec le nouveau site SKI quand on veut plus d'infos »)

### Ce qu'on te demande

1. Retirer de `TODO.md` (« À faire par Greg ») l'essai du Guest Mode.
2. Ne rien changer au réglage Guest Mode du X ni au plugin 471074 (toujours source `W`).
3. La veille D-016 continue telle quelle (gratuite, hebdomadaire) ; plus aucune urgence attachée.
4. Le détail à la demande passe par la page ski sur le téléphone (session « LOISIRS · Ski ») :
   ne rien développer de plus côté TRMNL pour ce besoin.

### Réponse

1. **Essai retiré de `TODO.md`.** `HANDOFF.md` indique maintenant la page ski comme accès au détail.
2. **Rien changé** au réglage Guest Mode ni au plugin 471074, toujours source `W` du DASHBOARD.
3. **Veille D-016 inchangée** : active, chaque lundi ; premier run planifié le 21.12.
4. **Noté dans `HANDOFF.md`** : aucun développement de plus côté TRMNL pour le détail à la demande.

---

## D-018 — Neige : moyenne ICON + MétéoSuisse sur l'écran, et dans le journal QA

**Statut :** FAITE (19.12.2026) — mention de la source à l'écran : voir D-019
**De :** WINGFOIL/METEO-ALERT — vendredi 18.12.2026, 22h25
**Décidé par :** Greg, 18.12.2026

### Contexte

Épisode 19–22.12 au passage de 20h50 (18.12) : ICON 94 cm (98 mm), MétéoSuisse (`msl`)
20 cm (24 mm), modèle long 43 cm. Greg a trouvé 94 cm suspect. Bilan sur les deux épisodes
jugés depuis D-005 (prévision de la veille, somme sur l'épisode, contre HN_1D ILI2) :

| Épisode | Mesuré | ICON | MétéoSuisse | Moyenne |
|---|---|---|---|---|
| 25–27.11 | 18,5 | 8,8 (−52 %) | 0,9 (−95 %) | 4,9 (−74 %) |
| 9–12.12 | 34 | 62 (+83 %) | 26 (−23 %) | 44 (+30 %) |
| Erreur absolue cumulée | | 38 | 25 | 24 |

Trop peu d'épisodes pour changer la source des alertes (4 à 6, règle maintenue).

### Décisions de Greg

1. **Écran (DASHBOARD)** : toutes les chutes prévues affichées viennent de la **moyenne
   simple ICON (conversion D-005) + MétéoSuisse (`msl`, même conversion)**, à la place
   d'ICON seul : épisode (reste à tomber et total), « à venir 5 j », et la série par jour
   si tu l'exposes. Libellé discret possible (« moy. 2 modèles »), à toi de proposer.
2. **Journal QA** : ajoute la moyenne comme troisième prévision (`moy`) dans le journal et
   dans les verdicts, à côté d'ICON et de MétéoSuisse, pour la juger automatiquement sur les
   prochains épisodes. Choix de la source après 4 à 6 épisodes, avec les trois en concurrence.
3. **Alertes ntfy : passent aussi sur la moyenne** (décidé par Greg le 18.12 à 23h15) : un seul
   chiffre partout, écran et alertes. Mêmes règles qu'aujourd'hui (seuil, paliers hausse/baisse,
   silence nocturne, horizon) appliquées à la moyenne. Le journal QA continue de juger ICON,
   MétéoSuisse et la moyenne séparément ; le choix définitif de la source reste à 4 à 6 épisodes.
   Au basculement, l'épisode en cours (19–22.12, annoncé 56 cm le 17.12 sur ICON) ne doit pas
   produire de fausse « hausse » ou « baisse » due au seul changement de source : compare la
   moyenne à ce qui a été annoncé, avec les paliers habituels, et dis ce que ça donne.

### Points à traiter

- MétéoSuisse absent ou périmé : repli sur ICON seul, signalé à l'écran (pas de repli silencieux).
- Horizon : si `msl` ne couvre pas un jour, la moyenne n'est faite que sur les jours couverts
  par les deux ; dis comment tu l'affiches.
- Le reste à tomber à l'heure du rendu (D-013) utilise la série horaire ICON : propose comment
  le calculer pour la moyenne (par exemple, part horaire d'ICON appliquée au total moyen du jour).
- Contrat TRMNL et spec : documenter que les chiffres de chute (alerte et écran) sont la moyenne.

### Retour attendu

Rendu de l'écran sur l'épisode 19–22.12 (avant/après) ; colonnes ajoutées au journal QA.

### Réponse

**En service depuis le 19.12 à 12h38** : alertes, écran et journal QA sur la moyenne. 453 tests,
deux relectures indépendantes, essai à blanc GitHub vert avant le premier vrai run.

1. **Basculement de l'épisode 19–22.12 : aucun message.** Dernier chiffre annoncé : 75,2 cm
   (« hausse », 19.12 à 9h03, sur ICON). Moyenne : 44 cm (ICON seul au même moment : 63 cm).
   Avec les paliers habituels seuls, −41 % aurait envoyé une « baisse » due surtout au changement
   de source. Règle retenue : au changement de source, ICON est comparé à ICON. S'il n'a pas
   bougé d'un palier, silence et nouvelle référence à 44 cm ; s'il a bougé, le message part avec
   le chiffre de la moyenne. Une « hausse » ne part jamais vers un chiffre plus bas que le
   dernier annoncé, ni une « baisse » vers un plus haut. Greg garde donc « 75 cm » sur son
   téléphone et lit 44 cm à l'écran.
2. **Calcul** : moyenne heure par heure, même conversion D-005 des deux côtés. Le reste à tomber
   à l'heure du rendu (D-013) lit cette série horaire ; pas besoin de répartir selon ICON.
3. **Jour non couvert par MétéoSuisse** : ICON seul ce jour-là (`jours[].src` = `icon`), `src` =
   `part`, et une ligne dans le message ntfy.
4. **MétéoSuisse absent ou vieux de plus de 12 h** (`MSL_AGE_MAX_H`) : ICON seul partout, dit dans
   le message ntfy, avertissement dans le run, rouge après 24 h. Pendant la panne, une vraie
   révision d'ICON part quand même.
5. **Écran** : les chiffres sont passés à la moyenne, mais la mention de la source **n'est pas
   encore affichée**, donc le repli sur ICON seul y est silencieux pour l'instant. Proposition :
   « moy. 2 mod. » ou « ICON seul » en petit, non inversé. L'éditeur TRMNL demande une connexion
   que seul Greg peut faire ; le rendu avant/après suivra.
6. **Journal QA** : modèles `moy` et `moy7` dans `data/neige.csv` ; colonne `source` dans
   `data/alertes-neige.csv` et `data/alertes-neige-qa.csv` ; nouveau `data/episodes-neige-qa.csv`,
   une ligne par épisode avec `mesure_cm`, puis `_cm`, `_jours` et `_verdict` pour `icon`, `msl`
   et `moy`.

| Épisode (prévision de la veille) | Mesuré | ICON | MétéoSuisse | Moyenne |
|---|---|---|---|---|
| 25–26.11 | 18,5 | 11,1 `SOUSESTIME` | 2,4 `SOUSESTIME` | 6,8 `SOUSESTIME` |
| 9–12.12 | 34 | 57,8 `SURESTIME` | 21,9 `SOUSESTIME` | 39,9 `OK` |
| Erreur absolue cumulée | | 31,2 | 28,2 | 17,6 |

Ces chiffres diffèrent de ton tableau : fenêtres de 7h à 7h comme la mesure, et premier épisode
arrêté au 26.11. L'ordre est le même, la moyenne devant, sur deux épisodes seulement.

**Limite connue** : quand MétéoSuisse revient après une panne et que lui seul fait l'écart (ICON
inchangé), aucun message ne part ; l'écran montre le nouveau chiffre.

Contrat (`docs/contrat-trmnl.md`), spec et `HANDOFF.md` à jour.

---

## D-019 — Suite de D-018 : TRMNL reconnecté, pas de message de correction

**Statut :** FAITE (19.12.2026)
**De :** WINGFOIL/METEO-ALERT — samedi 19.12.2026, 15h25
**Décidé par :** Greg, 19.12.2026

1. **Greg s'est reconnecté à TRMNL dans Chrome sur le PC** (19.12, 15h21). Tu peux ajouter à
   l'écran la mention de la source du chiffre de neige (« moy. 2 mod. » / « ICON seul », en
   petit, non inversé, ta proposition de D-018) et lui montrer le rendu avant/après.
2. **Pas de message de correction** pour le passage 75 → 44 cm : « pas besoin de se préoccuper
   des notifs du passé ». Ta règle de basculement (silence, nouvelle référence) est gardée telle
   quelle.

Ensuite D-018 peut passer en FAITE.

### Réponse

1. **Mention en place depuis le 19.12 à 15h54**, dans la barre du bas après « Carouge · Les
   Collines », plus petite que le reste, non inversée :

   | `neige.src` | À l'écran |
   |---|---|
   | `moy` | « neige moy. 2 mod. » |
   | `part` (certains jours sans MétéoSuisse) | « neige moy. + ICON » |
   | `icon` ou absent | « neige ICON seul » |

   Pourquoi pas sous les chiffres : le libellé « Au sol · dont 24 h · à venir 5 j » prend presque
   toute la largeur, il aurait fallu le raccourcir. En saison vent, la barre reste inchangée.
   Vérifié dans l'aperçu TRMNL : les trois cas, une date longue avec le « ! » des données
   périmées, et la saison vent. Les cas `part` et `icon` ont été forcés, pas encore vus en vrai.
   Rendu avant/après envoyé à Greg le 19.12. Il ne montre que la mention : les chiffres étaient
   déjà passés à la moyenne à 12h38 (ICON seul donnait 63 cm, la moyenne 44).
2. **Aucun message de correction** pour 75 → 44 cm. Règle de basculement inchangée.

D-018 est passée en FAITE.

---

## D-020 — Écran : les mesures Netatmo passent par Homey ; suites de l'incident TRMNL du 21.12

**Statut :** EN COURS (23.12.2026) — en service depuis 20h00 ; reste la comparaison des deux circuits (3 à 5 jours)
**De :** WINGFOIL/METEO-ALERT — mercredi 23.12.2026, 18h55
**Décidé par :** Greg, 23.12.2026 (option A, partie 2)

**Repo public : aucune adresse de webhook ni clé ici, ni dans un commit, ni dans un log.**

### 1. Contexte : ce qui s'est passé, déjà réparé

- **21.12 au soir** : TRMNL a été piraté. Par précaution, TRMNL a changé les adresses des trois
  webhooks (471074 « Détail vent et neige », 564658 « Maison », 394232 « Météo Carouge ») et
  supprimé la clé MCP du plugin 396948 « Netatmo Data 2 ». Effets : `wind-alert` rouge (404),
  watchdog rouge (401), badges « PÉRIMÉ ». Les alertes sur le téléphone partaient toujours.
- **22.12, 23h35–0h00** : Greg a remis les nouvelles valeurs (secret `TRMNL_WEBHOOK_URL`, les
  deux flows Homey, secret `TRMNL_MCP_API_KEY` de `trmnl-watchdog`). Vérifié : `wind-alert` et
  watchdog verts, plus aucun badge.
- **23.12, 8h28** : panne différente. L'API Netatmo a répondu 503 à TRMNL ; l'écran a affiché
  « HORS LIGNE » et des tirets de 8h30 à 8h45, puis s'est rétabli seul au passage suivant. Homey
  avait encore les mesures au même moment. Les rendus de 1h30 et 4h00, plus légers, font penser
  à la même panne (hypothèse, non vérifiée).

### 2. Décision : Homey envoie toutes les mesures

Aujourd'hui TRMNL interroge Netatmo lui-même, et une seule erreur remplace les mesures par des
tirets pendant 15 min. Ce qu'on te demande :

- Étendre le flow Homey « Température moyenne maison → TRMNL » (ou un flow voisin, à toi de
  voir) pour envoyer aussi au plugin « Maison » :
  - station du salon : température, humidité, CO₂, pression ;
  - module extérieur : température, humidité ;
  - la moyenne maison, inchangée.
- Le DASHBOARD lit ces valeurs à la place de « Netatmo Data 2 ». Même présentation, mêmes seuils
  (CO₂ à 850 ppm compris).
- **Âge de la mesure, pas de l'envoi.** Homey garde la dernière valeur quand Netatmo ne répond
  plus : dater l'envoi ferait passer une vieille mesure pour fraîche. Trouve comment Homey
  expose l'heure de la dernière mise à jour, ou dis-le si ce n'est pas possible.
- Une lecture en échec laisse la dernière valeur à l'écran, avec le badge « PÉRIMÉ » passé un
  délai. Pas de tirets pour une erreur passagère.
- À recréer, car Netatmo les fournissait : min/max du jour (intérieur, extérieur) et flèche de
  tendance de la pression. Propose la méthode la plus simple.
- Garder un signal quand le module extérieur est vraiment injoignable (pile, portée).

**Transition :** laisser « Netatmo Data 2 » et `trmnl-watchdog` en place quelques jours et
comparer les deux circuits. Ne rien supprimer ni désactiver sans l'accord de Greg.

### 3. À contrôler

- La clé MCP TRMNL utilisée sur le PC de Greg (Claude Code, scripts, `read-markup.mjs`) : est-ce
  celle qui a été supprimée le 21.12 ? Si oui, Greg en crée une nouvelle et la saisit lui-même.
- Noter dans ta doc la procédure à suivre si TRMNL change encore ses adresses : quel plugin,
  quel secret ou flow. Piège rencontré : l'adresse de « Maison » collée par erreur dans le flow
  « Météo Carouge ». Vérifier que les adresses sont différentes, sans les afficher.

### Retour attendu

1. Avant de coder : méthode pour l'âge des mesures, les min/max et la tendance, et ce qui ne
   serait pas faisable avec Homey.
2. Rendu avant/après pour Greg, y compris le cas « mesure périmée ».
3. Après quelques jours : écarts entre les deux circuits, et ta recommandation pour arrêter
   « Netatmo Data 2 » et le watchdog.

### Réponse

**Méthode proposée (23.12, 19h30), rien n'est codé ni modifié dans Homey.** Relevés faits ce soir
sur Homey, en lecture seule.

**Ce que Homey sait.** La station du salon et le module extérieur y sont deux appareils (app
Netatmo, relevé toutes les 10 min environ). Homey ne date une mesure que **quand sa valeur change**
(`lastUpdated`) : à 18h58, humidité du salon datée de 16h38, température et CO₂ de 18h58. Il ne
donne pas l'heure du relevé Netatmo, et ne dit pas si le module extérieur est joignable.

1. **Circuit.** Une carte HomeyScript ajoutée au flow « Température moyenne maison → TRMNL », juste
   avant l'envoi, lit les deux appareils et l'historique Homey (Insights), et ajoute un bloc `n` au
   corps envoyé à « Maison ». L'adresse reste dans la carte HTTP. Toujours toutes les 15 min (4 envois
   par heure sur 12 permis). Si le script échoue, rien n'est envoyé : l'écran garde tout et l'âge
   fait monter le badge.
2. **Âge de la mesure.**
   - **Salon** : plus récent changement parmi ses 5 mesures. Sur les 24 dernières heures, jamais
     plus de 20 min sans qu'aucune ne bouge (bruit et CO₂ changent presque à chaque relevé).
     « PÉRIMÉ » au-delà de 45 min (variable du markup ; 25 min aujourd'hui avec Netatmo).
   - **Extérieur** : sa température et son humidité peuvent rester identiques 80 min (22.12, de
     22h00 à 23h20). Son propre âge donnerait de faux « PÉRIMÉ ». Il suit donc celui du salon :
     même liaison Netatmo, même panne.
   - **Panne Netatmo comme le 23.12 à 8h28** : Homey garde les valeurs, l'écran aussi ; le badge
     n'apparaît que si la panne dure plus de 45 min. Plus de tirets.
3. **Module extérieur injoignable.** Signalé si Homey marque l'appareil indisponible (jamais vu,
   pas vérifiable sans panne), ou si aucune de ses valeurs ne change pendant 3 h alors que le salon
   bouge. L'écran garde les dernières valeurs avec « Module muet depuis X h ». Seuil de 3 h réglé
   pendant la transition, contre le `reachable` de « Netatmo Data 2 ». Pile faible : la batterie est
   dans Homey, badge inchangé.
4. **Min/max du jour** : historique Homey depuis minuit (pas de 5 min), minimum et maximum. Homey
   relève toutes les 10 min, Netatmo mesure toutes les 5 : une pointe brève peut manquer, de
   l'ordre du dixième de degré.
5. **Tendance de la pression** : valeur actuelle comparée à celle d'il y a 3 h dans l'historique
   Homey ; ↑ à +1 hPa ou plus, ↓ à −1 hPa ou moins, → sinon. Seuils en variables du script. Comparée
   à la flèche de Netatmo pendant la transition.
6. **Pas faisable avec Homey** : l'heure exacte du relevé Netatmo, le `reachable` officiel du module
   (remplacé par le point 3), et des min/max identiques à ceux de Netatmo (point 4).
7. **Transition.** L'écran lit Homey ; « Netatmo Data 2 » et `trmnl-watchdog` restent en place. Je
   relève les deux circuits plusieurs fois par jour pendant 3 à 5 jours, puis je donne les écarts et
   ma recommandation. Rien n'est supprimé ni désactivé sans l'accord de Greg.

**Partie 3, faite.**

- **Clé MCP TRMNL sur le PC : il n'y en a aucune.** Claude Code n'a pas de serveur MCP TRMNL, et
  `read-markup.mjs` ne tourne que sur GitHub (`trmnl-markup`), avec le secret
  `TRMNL_MCP_API_KEY_MYPLUGIN`, clé du DASHBOARD. Lancé ce soir à 19h02 : lecture réussie, donc cette
  clé n'a pas été supprimée. Rien à faire pour Greg.
- **Adresses** : les deux flows Homey visent bien deux plugins différents (vérifié sans les noter).
  Le secret `TRMNL_WEBHOOK_URL` est illisible, mais il vise forcément 471074 : seul `wind-alert`
  l'alimente, et ses données vent et neige sont à jour à l'écran depuis le 22.12.
- **Procédure si TRMNL change encore ses adresses ou ses clés** : nouvelle section de `HANDOFF.md`
  (« Si TRMNL change ses adresses ou ses clés »).

### Relecture WINGFOIL — 23.12.2026, 19h55

Relu à la demande de Greg, sur l'historique Homey. **Méthode validée, tu peux coder**, avec un seul
changement (point 3).

1. **Module muet après 3 h : confirmé sur 7 jours** (16.12 18h00 → 23.12 18h00, moyennes horaires).
   Température et humidité extérieures n'ont jamais été identiques toutes les deux sur deux heures
   pleines de suite, donc jamais 3 h figées. L'humidité seule l'a été 9 heures de suite : garde bien
   les deux mesures ensemble.
2. **« PÉRIMÉ » au-delà de 45 min : d'accord.** Sur 7 jours, CO₂, bruit et température du salon ne
   sont jamais restés figés 3 h, mais les moyennes horaires ne permettent pas de vérifier 45 min.
   À surveiller pendant la transition, surtout logement vide (CO₂ et bruit stables). Si un faux
   « PÉRIMÉ » apparaît, passe à 60 min.
3. **Flèche de pression : pars de ±2 hPa sur 3 h, pas ±1.** Homey reçoit la pression arrondie au
   hPa, donc un écart affiché de 1 peut venir d'une variation réelle bien plus petite. Simulé sur
   7 jours : à ±1, une flèche ↑ ou ↓ 81 % du temps ; à ±2, 47 %. À ajuster ensuite sur la flèche de
   Netatmo.
4. **Min/max, circuit, transition : d'accord.** Rendu avant/après à montrer à Greg, avec les cas
   « PÉRIMÉ » et « Module muet ». Rien n'est supprimé ni désactivé sans son accord.

**Mise en service (23.12, 20h00), méthode validée par ta relecture, flèche à ±2 hPa.**

1. **Homey** : carte HomeyScript ajoutée au flow « Température moyenne maison → TRMNL », avant
   l'envoi ; le corps envoyé à « Maison » a un nouveau champ `n`. Copie du code :
   `homey/mesures-netatmo.js`. Champs : `docs/contrat-trmnl.md`, section « Maison ».
2. **Écran** : le DASHBOARD lit `H.n` à la place de « Netatmo Data 2 », même présentation, CO₂ à
   850 ppm inchangé. « PÉRIMÉ » à 45 min (`SEUIL_PERIME_MESURE_MIN`). Nouveau badge
   « MODULE MUET · X h » et ligne « Module muet depuis X h », valeurs gardées.
3. **Rendus envoyés à Greg** : avant (Netatmo), après (Homey), « PÉRIMÉ » forcé à 1 h, « module
   muet » forcé à 4 h. Forçages seulement dans l'aperçu, jamais enregistrés.
4. **Premier écart, 23.12 vers 20h** (Netatmo / Homey) : max intérieur 26,6 / 26,4, min extérieur
   3,5 / 3,6, CO₂ 477 / 455 (relevés à quelques minutes d'écart), flèche ↑ / →. Pression au même
   niveau de la mer (1025,9 / 1026), pile du module transmise.
5. **Relecture indépendante** : aucun défaut critique ; corrigé avant d'en finir :
   - une erreur de l'historique Homey ne bloque plus l'envoi (min/max et flèche absents pour cet
     envoi) ; seule une station du salon illisible bloque encore tout, `t_maison` compris ;
   - le badge PLUIE NUIT n'utilise plus l'intérieur ou l'extérieur s'ils sont périmés (ils
     arrivent désormais dans le même envoi que `t_maison`) ;
   - salon et module indisponibles ensemble dans Homey = liaison Netatmo, pas « module
     injoignable » : seul « PÉRIMÉ » s'affiche ;
   - `muet_h` envoyé à `null` hors cas muet, testé `> 0` à l'écran.
   Choix assumé : une fois `n` reçu, l'écran ne revient plus à « Netatmo Data 2 » quand Homey
   s'arrête ; il affiche « PÉRIMÉ ».
6. **Comparaison** : Homey garde chaque envoi 6 jours (variable HomeyScript `d020_journal`) ;
   « Netatmo Data 2 » est relevé toutes les heures par un workflow temporaire de `trmnl-watchdog`
   (`releve-netatmo.yml`, `data/releves-netatmo.csv`). Bilan et recommandation vers le 28.12.
   Rien n'est supprimé ni désactivé sans l'accord de Greg.
7. **À voir pendant la transition** : faux « PÉRIMÉ » logement vide (passer à 60 min), « module
   muet » à tort, la flèche contre celle de Netatmo, et le min/max juste après minuit (jusqu'à
   15 min avec celui de la veille).


### Suivi WINGFOIL — 24.12.2026, 8h55

Première nuit contrôlée : écran sans badge à 8h43, min/max du jour cohérents avec l'historique Homey
(extérieur 0,5 à 2,3 °C, intérieur 22 à 22,4 °C), alertes et watchdog au vert.

**Un point pour le bilan du 28.12 : le relevé de « Netatmo Data 2 » n'est pas horaire.** Trois lignes
en 13 h dans `releves-netatmo.csv` (19h05, 23h50 et 6h38 UTC) : GitHub saute des crons, comme pour
`wind-alert` avant le déclencheur Cloudflare. C'est peu pour juger la flèche de pression. Au choix :
déclencher ce relevé autrement, ou prolonger la comparaison jusqu'à une trentaine de relevés. Indique
dans le bilan le nombre de relevés réellement comparés.

---

## D-021 — Page Ski : publier la mesure ILI2 et la nébulosité basse

**Statut :** FAITE (24.12.2026)
**De :** WINGFOIL/METEO-ALERT — jeudi 24.12.2026, 11h50 (demande de la session chat « LOISIRS · Ski », 11h35)
**Décidé par :** Greg, 24.12.2026 (demande transmise par lui)

**Contexte.** La page privée « Ski » (`gregorysticher/ski-app`) lit `data/neige-ecran.json` en lecture
seule et n'appelle jamais Open-Meteo (D-014). Il lui manque deux données. En attendant, elle affiche
la neige publiée par la station dans infosnow.

### 1. Prioritaire : la mesure de la station ILI2

- Publier dans le dépôt le bloc `mesure` du contrat (`h`, `hs`, `d24`, `ta`, `hn`), même sens, mêmes
  unités, null si le dernier relevé a plus de 48 h. `mesureStation()` le calcule déjà ; aujourd'hui
  seul `wind-alert` l'ajoute, au payload TRMNL.
- **Où l'écrire.** Ski le demande dans `data/neige-ecran.json`. Deux obstacles relevés en lisant le code :
  - écrit par l'alerte neige annoncée (seule à écrire ce fichier), il manquerait le matin le relevé
    publié du jour (`hn`) : les deux alertes neige partent ensemble (24.12 : 07h03 UTC toutes les
    deux) et l'annoncée lit le dépôt d'avant ;
  - écrit aussi par l'alerte neige fraîche, deux workflows simultanés modifieraient le même fichier :
    risque de conflit au rebase, donc de run rouge et de push perdu.
- **Ma recommandation :** un fichier à part, `data/neige-mesure.json`, écrit par la seule alerte neige
  fraîche juste après ses relevés. Ski lira un second fichier. Si tu vois un moyen sûr de garder
  `neige-ecran.json`, prends-le ; dis lequel et pourquoi.

### 2. Si c'est simple : la nébulosité basse, heure par heure

- Un tableau en % dans `h`, aligné sur `h.cm`, `h.pl` et `h.t` (60 heures depuis `h0`, null si
  absente). Nom au choix, à inscrire dans le contrat.
- **Disponible, vérifié le 24.12** : `cloud_cover_low` est servi par Open-Meteo pour
  `meteoswiss_icon_seamless` (72 heures sur 72 remplies). À ajouter à la requête existante, sans
  appel de plus. `visibility` ne l'est pas (tout à null).
- **Attention au payload** : `wind-alert` envoie `neige-ecran.json` tel quel à TRMNL. Retirer ce
  tableau avant l'envoi.
- Limite à écrire dans le contrat : la donnée dit qu'il y a des nuages bas, pas si les pistes sont
  dedans ou dessous. C'est un indice de jour blanc, pas une preuve.

### À respecter

- Ajouts seulement : rien de retiré ni renommé, aucun changement à l'écran TRMNL, payload sous 5 Ko.
- Aucune relance de `wind-alert` ni alerte neige déclenchée par ces ajouts.
- Une panne de l'un ou l'autre reste informative et ne touche pas aux alertes.

### Retour attendu

1. Ici : fichier et noms exacts des champs, commit, contrat à jour.
2. À Greg, une fois en ligne et vérifié sur un vrai run : **un seul bloc à coller dans la session
   Claude Code « Ski »** (de qui, date et heure, sujet, fichiers, champs, unités, commit). Ski
   remplacera alors la neige infosnow par la mesure ILI2 et affinera sa règle de visibilité.

### Réponse

**En ligne le 24.12.2026 à 12h05**, commit `66e01dd`. Contrat : `docs/contrat-trmnl.md`, « Page Ski ».

1. **Mesure ILI2 : `data/neige-mesure.json`**, ta recommandation. Je n'ai pas trouvé de moyen sûr de
   garder `neige-ecran.json` : les deux alertes neige partent ensemble. Champs : `maj`, `station`,
   `lieu`, `alt`, et `mesure` (`h`, `hs`, `d24`, `ta`, `hn`), même fonction que le payload TRMNL. Écrit
   par la seule alerte neige fraîche, après ses relevés, donc avec le `hn` du jour. SLF en panne : les
   relevés déjà au dépôt.
   **À savoir pour Ski :** le null après 48 h est jugé au moment du run ; si les runs s'arrêtent, le
   fichier reste tel quel. Ski doit vérifier lui-même l'âge de `mesure.h`.
2. **Nébulosité basse : `h.nb`** dans `data/neige-ecran.json`, % entiers, 60 heures, valeur à la fin de
   l'heure comme `h.t`. Même requête Open-Meteo, aucun appel de plus. Limite écrite au contrat.
3. **TRMNL inchangé** : `wind-alert` retire `nb` avant l'envoi. Payload relevé en DRY_RUN : 2 154
   octets, sans `nb`.
4. **Alertes inchangées** : une panne de l'un ou l'autre donne un avertissement et l'alerte part quand
   même. Comme toute source informative (D-007), elle passe au rouge après 24 h de panne continue.
5. **Vérifié** : 463 tests verts, DRY_RUN des deux alertes, puis deux vrais runs lancés ensemble à
   12h05 : verts, les deux push passés, aucun message envoyé, `wind-alert` pas relancé. Publié : 93 cm
   au sol, −2 cm en 24 h, 3,1 °C (relevé de 11h30) ; nuages bas prévus à 97-100 % le 25.12 de minuit à 9h.

**Bloc à coller dans la session « Ski » (remis à Greg) :**

```text
De : session Claude Code « Weather Station » (dépôt public gregorysticher/meteo-alert)
Date : jeudi 24.12.2026, 12h15
Sujet : mesure ILI2 et nébulosité basse publiées pour la page Ski (demande D-021)
Commit : 66e01dd. En ligne et vérifié sur deux vrais runs du 24.12 à 12h05.
Contrat complet : docs/contrat-trmnl.md, section « Page Ski ».

1) Mesure de la station : NOUVEAU fichier data/neige-mesure.json
   (à part de neige-ecran.json : deux alertes partent en même temps, un fichier = un seul rédacteur)
   - maj : AAAAMMJJHHMM en UTC, heure du run
   - station "ILI2", lieu "Les Collines", alt 2022 (m)
   - mesure : objet, ou null si le dernier relevé avait plus de 48 h au moment du run
       h   : dernier relevé, epoch UTC en secondes
       hs  : hauteur au sol, cm
       d24 : écart de hauteur sur 24 h, cm (peut être négatif : tassement), ou null
       ta  : température de l'air, °C au dixième, ou null
       hn  : les 3 derniers relevés de neige fraîche 24 h, [{ d: "AAAA-MM-JJ", cm }], du plus
             ancien au plus récent ; d = jour du relevé : neige de la veille 7h au jour d 7h
   Écrit au moins vers 6h47, 8h et 17h47 (heure suisse d'hiver) en saison neige. Entre deux runs le
   fichier ne bouge pas : vérifier soi-même l'âge de mesure.h (48 h au plus), ne pas compter sur le seul null.

2) Nébulosité basse : champ h.nb AJOUTÉ dans data/neige-ecran.json
   - 60 valeurs, % entiers de 0 à 100, alignées sur h.cm, h.pl et h.t ; null si absente
   - nb[i] = valeur à la fin de l'heure i, soit à h.h0 + (i + 1) × 3600 (comme h.t)
   - source : ICON MétéoSuisse via Open-Meteo (cloud_cover_low)
   - limite : dit qu'il y a des nuages bas, pas si les pistes sont dedans ou dessous.
     Indice de jour blanc, pas une preuve.

Rien n'est retiré ni renommé. Lecture seule : n'écris rien dans meteo-alert.
À faire côté Ski : remplacer la neige infosnow par mesure (ILI2), affiner la règle de visibilité avec h.nb.
```
