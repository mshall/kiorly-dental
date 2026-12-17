---
guideId: d-chair-schedule
product: dental
locale: fr
dir: ltr
status: MACHINE_DRAFT
riskTier: OPERATIONAL
personas: [coordinator, assistant, dentist]
lastVerified: origin/main@7221308
---

# Réserver un fauteuil, déplacer une visite et suivre le patient dans la journée

## 1. Objectif

- Qui: L'accueil réserve et reprogramme ; accueil, assistants et cliniciens font avancer la visite (arrivée, installation, fin).
- Résultat: La visite occupe un fauteuil à un horaire libre, avec son état (réservée, confirmée, arrivée, au fauteuil, terminée).

## 2. Où commencer

- Chemin: Planning
- Raccourci d'ouverture: `#/schedule`
- Sur téléphone ou tablette: L'agenda est utilisable sur tablette ; sur téléphone, utilisez la vue du jour et le bouton de réservation.

## 3. Avant de commencer

- Au moins un fauteuil actif existe. L'administrateur ajoute les fauteuils dans les paramètres.
- Seuls les créneaux libres sont proposés : le système refuse la double réservation d'un fauteuil ou d'un dentiste.

## 4. Étapes

1. Sélectionnez **Planning**.
2. Sélectionnez **Réserver une visite**. _(s'applique si: `perm:dental.front_desk`)_
3. Choisissez **Patient**. _(s'applique si: `perm:dental.front_desk`)_
4. Choisissez **Fauteuil**. _(s'applique si: `perm:dental.front_desk`)_
5. Renseignez **Date**. _(s'applique si: `perm:dental.front_desk`)_
6. Choisissez **Minutes**. _(s'applique si: `perm:dental.front_desk`)_
7. Choisissez **Choisir une heure**. Choisissez l'un des horaires libres affichés. _(s'applique si: `perm:dental.front_desk`)_
8. Sélectionnez **Réserver une visite**. Utilisez le bouton de la fenêtre. _(s'applique si: `perm:dental.front_desk`)_
9. Sélectionnez **Enregistrer l'arrivée**. Sélectionnez d'abord la visite dans la vue du jour. Puis dans l'ordre : **Confirmer** (facultatif), **Enregistrer l'arrivée**, **Installer au fauteuil**, **Terminer la visite**. _(s'applique si: `any(perm:dental.front_desk | perm:dental.assist | perm:dental.plan)`)_
10. Sélectionnez **Déplacer le rendez-vous**. Facultatif : seulement tant que la visite est réservée ou confirmée. Saisissez le nouveau début et les minutes. _(s'applique si: `any(perm:dental.front_desk | perm:dental.assist | perm:dental.plan)`)_

## 5. Ce qui peut différer pour vous

- **Vue calendrier** (`perm:dental.view`): Dans **Calendrier**, faites glisser une visite vers un autre fauteuil ou horaire, ou utilisez **Déplacer**. Les déplacements risqués sont refusés avec un motif, par ex. **Ce fauteuil est pris à cette heure**.
- **Aucun fauteuil** (`state:chairs=NONE`): L'agenda affiche **Aucun fauteuil pour le moment**. L'administrateur en ajoute un dans **Fauteuils** des paramètres.

## 6. Ce que vous devez voir en cas de réussite

« Enregistré » apparaît et la visite figure dans la colonne du fauteuil à l'heure choisie, avec son badge d'état.

## 7. Corriger, annuler ou revenir en arrière

- Sélectionnez la visite puis **Annuler la visite** (avec motif ; le fauteuil est libéré et les rappels cessent) ou **Absence au rendez-vous** si le patient ne s'est pas présenté. **Déplacer le rendez-vous** déplace une visite réservée.

## 8. Problèmes courants

| Ce que vous voyez | Cause probable | Prochaine étape sûre |
|---|---|---|
| **Aucun créneau libre ce jour-là sur ce fauteuil** | Aucun créneau libre ce jour-là sur ce fauteuil. | Essayez un autre jour, un autre fauteuil ou une durée plus courte. |
| **Le dentiste est avec un autre patient** | Le dentiste a déjà une visite à cette heure. | Choisissez un autre horaire ou un autre dentiste. |

## 9. Voir aussi, questions, version

- Guides liés: `d-plan-progress`, `d-lab-order`
- Dernière vérification sur: origin/main@7221308 (vérifié par rapport au code et aux ressources de langue livrés ; capture locale synthétique uniquement là où une capture est indiquée)
- Commentaires: Utilisez le lien de commentaires du panneau du guide pour signaler tout écart avec l'écran.
