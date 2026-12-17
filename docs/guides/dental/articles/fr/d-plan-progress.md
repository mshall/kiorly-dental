---
guideId: d-plan-progress
product: dental
locale: fr
dir: ltr
status: MACHINE_DRAFT, NEEDS_NATIVE_REVIEW
riskTier: CLINICAL_RECORD_WRITE
personas: [dentist, assistant]
lastVerified: origin/main@7221308
---

# Suivre un plan sur plusieurs visites : séance, consentement d'élément et matériaux

## 1. Objectif

- Qui: Dentiste autorisé à traiter ; l'assistant(e) autorisé(e) peut enregistrer les matériaux.
- Résultat: Chaque visite fait avancer le plan, de accepté à en cours puis terminé, au fil des éléments.

## 2. Où commencer

- Chemin: Patients › <patient> › Au fauteuil
- Raccourci d'ouverture: `#/patients/<patient ref>/chairside`
- Sur téléphone ou tablette: Pensé pour la tablette au fauteuil.

## 3. Avant de commencer

- Le plan est accepté. Les éléments exigeant un consentement écrit portent un badge « sans consentement » jusqu'à signature.

## 4. Étapes

1. Sélectionnez **Au fauteuil**.
2. Vérifiez **Soins à réaliser**. Chaque ligne indique les séances faites sur prévues et le badge de consentement.
3. Sélectionnez **Sign consent**. Sur la fiche du plan dans l'onglet des plans. Complétez le formulaire comme dans le guide du consentement. _(s'applique si: `perm:dental.treat AND state:item=NEEDS_CONSENT`)_
4. Sélectionnez **Enregistrer un matériau**. Choisissez le lot et la quantité. Un lot rappelé ou périmé ne peut pas être choisi. _(s'applique si: `any(perm:dental.treat | perm:dental.assist)`)_
5. Sélectionnez **Terminer une séance**. Utilisez-le une fois par visite, une fois le travail fait. _(s'applique si: `perm:dental.treat`)_
6. Sélectionnez **Reporter**. Seulement si un élément est mis de côté ; indiquez le motif. _(s'applique si: `perm:dental.plan`)_

## 5. Ce qui peut différer pour vous

- **Assistant(e)** (`perm:dental.assist AND !perm:dental.treat`): Vous pouvez enregistrer les matériaux. **Terminer une séance** n'apparaît pas : le dentiste traitant enregistre la séance.
- **Plan non accepté** (`!state:plan=ACCEPTED`): Les boutons de séance n'apparaissent que pour les plans acceptés ou en cours : l'onglet affiche **Aucun soin accepté n'est en attente**.

## 6. Ce que vous devez voir en cas de réussite

« Enregistré » apparaît ; l'élément affiche une séance de plus, par exemple 1 / 3, et la barre de progression avance.

## 7. Corriger, annuler ou revenir en arrière

- Une séance enregistrée fait partie du dossier et n'a pas de bouton d'annulation. En cas d'erreur, prévenez le dentiste traitant et l'administrateur pour correction selon la procédure de votre cabinet.

## 8. Problèmes courants

| Ce que vous voyez | Cause probable | Prochaine étape sûre |
|---|---|---|
| **Aucun lot utilisable en stock** | Aucun lot actif, non périmé, avec du stock. | Demandez à la personne qui réceptionne le stock d'ajouter un lot. |
| **Quelqu'un d'autre a modifié cet enregistrement. Rechargez et réessayez.** | Quelqu'un a mis à jour le plan. | Quelqu'un d'autre a modifié cet enregistrement. Rechargez la page puis réessayez ; rien n'est perdu. |

## 9. Voir aussi, questions, version

- Guides liés: `d-plan-build`, `d-consent`, `d-lab-order`
- Dernière vérification sur: origin/main@7221308 (vérifié par rapport au code et aux ressources de langue livrés ; capture locale synthétique uniquement là où une capture est indiquée)
- Commentaires: Utilisez le lien de commentaires du panneau du guide pour signaler tout écart avec l'écran.

> Ces libellés s'affichent en anglais à l'écran (texte en attente de relecture native): "Sign consent"

> NEEDS_NATIVE_REVIEW : étapes cliniques, financières ou de consentement ; traduction automatique, à faire relire par un locuteur natif avant publication.
