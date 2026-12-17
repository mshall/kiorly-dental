---
guideId: d-lab-order
product: dental
locale: fr
dir: ltr
status: MACHINE_DRAFT
riskTier: OPERATIONAL
personas: [assistant, dentist]
lastVerified: origin/main@7221308
---

# Commander et suivre un travail de laboratoire (couronnes, bridges, prothèses, aligneurs)

## 1. Objectif

- Qui: Assistant(e) ou clinicien autorisé au laboratoire.
- Résultat: Un bon de travail suivi du brouillon à l'envoi, la fabrication, l'expédition, la réception et la pose, avec retards et refabrications.

## 2. Où commencer

- Chemin: Travaux de laboratoire
- Raccourci d'ouverture: `#/lab`
- Sur téléphone ou tablette: Fonctionne dans un navigateur de téléphone ou de tablette ; un ordinateur est plus confortable pour les longs formulaires.

## 3. Avant de commencer

- Uniquement le travail de laboratoire dentaire. Les biopsies vont à un laboratoire de pathologie, jamais par cet écran.
- Une empreinte physique doit être désinfectée avant de quitter le cabinet.

## 4. Étapes

1. Sélectionnez **Travaux de laboratoire**.
2. Sélectionnez **Nouvelle commande de laboratoire**. _(s'applique si: `perm:dental.lab.manage`)_
3. Choisissez **Patient**. _(s'applique si: `perm:dental.lab.manage`)_
4. Choisissez **Type de travail**. _(s'applique si: `perm:dental.lab.manage`)_
5. Renseignez **Dents**. Numéros FDI séparés par des virgules. _(s'applique si: `perm:dental.lab.manage`)_
6. Choisissez **Matériau**. _(s'applique si: `perm:dental.lab.manage`)_
7. Renseignez **Teinte**. Nécessaire pour les travaux de la couleur de la dent, par ex. A2. _(s'applique si: `perm:dental.lab.manage`)_
8. Choisissez **Réalisé par**. **Laboratoire externe** ou **Interne**, puis le laboratoire. _(s'applique si: `perm:dental.lab.manage`)_
9. Choisissez **Empreinte**. **Physique** ou **Scan numérique**. Pour un scan, saisissez **Référence du fichier de scan**. _(s'applique si: `perm:dental.lab.manage`)_
10. Sélectionnez **Enregistrer la désinfection**. Pour une empreinte physique : indiquez le désinfectant utilisé. _(s'applique si: `perm:dental.lab.manage AND state:order=DRAFT`)_
11. Sélectionnez **Envoyer**. _(s'applique si: `perm:dental.lab.manage AND state:order=DRAFT`)_

## 5. Ce qui peut différer pour vous

- **Suivi** (`perm:dental.lab.manage`): Sur la même ligne, utilisez le bouton suivant : **Accepté par le laboratoire** ou **Refusé par le laboratoire**, puis **En fabrication**, **Expédié**, **Reçu**, puis **Essayage** ou **Posé, terminé**.
- **Sans autorisation laboratoire** (`!perm:dental.lab.manage`): L'entrée Travaux de laboratoire n'est pas dans votre menu.

## 6. Ce que vous devez voir en cas de réussite

« Enregistré » apparaît et la commande est listée avec un badge d'état ; le badge de retard apparaît quand l'échéance est dépassée.

## 7. Corriger, annuler ou revenir en arrière

- Si le résultat n'est pas bon, sélectionnez **Demander une refaçon** avec le motif : le compteur de refabrication augmente. **Ajustement nécessaire** sert aux petites retouches à l'essayage.

## 8. Problèmes courants

| Ce que vous voyez | Cause probable | Prochaine étape sûre |
|---|---|---|
| **Enregistrez la désinfection de l'empreinte avant l'envoi.** | L'empreinte physique n'a pas d'enregistrement de désinfection. | Enregistrez la désinfection puis renvoyez. |

## 9. Voir aussi, questions, version

- Guides liés: `d-plan-progress`, `d-chair-schedule`
- Dernière vérification sur: origin/main@7221308 (vérifié par rapport au code et aux ressources de langue livrés ; capture locale synthétique uniquement là où une capture est indiquée)
- Commentaires: Utilisez le lien de commentaires du panneau du guide pour signaler tout écart avec l'écran.
