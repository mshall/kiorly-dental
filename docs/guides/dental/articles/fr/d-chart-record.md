---
guideId: d-chart-record
product: dental
locale: fr
dir: ltr
status: MACHINE_DRAFT, NEEDS_NATIVE_REVIEW
riskTier: CLINICAL_RECORD_WRITE
personas: [dentist, hygienist]
lastVerified: origin/main@7221308
---

# Enregistrer des constatations sur le schéma, signer et corriger une erreur de saisie

## 1. Objectif

- Qui: Clinicien autorisé à saisir sur le schéma ; clinicien autorisé à signer pour signer ou amender.
- Résultat: Un examen brouillon contient vos constatations ; une fois signé, il est scellé et toute correction ultérieure est une nouvelle version avec motif.

## 2. Où commencer

- Chemin: Patients › <patient> › Schéma
- Raccourci d'ouverture: `#/patients/<patient ref>/chart`
- Sur téléphone ou tablette: Fonctionne dans un navigateur de tablette au fauteuil. Préférez un ordinateur pour les longues saisies.

## 3. Avant de commencer

- Vous avez l'autorisation de schéma. L'examen doit encore être en brouillon pour ajouter ou retirer des constatations.
- Le dossier reflète ce que vous avez observé. Ce guide explique comment saisir, pas quoi traiter.

## 4. Étapes

1. Sélectionnez **Schéma**.
2. Sélectionnez **Commencer l'examen**. Choisissez **Denture**, puis confirmez. _(s'applique si: `perm:dental.chart AND state:exam=NONE`)_
3. Sélectionnez la dent sur le schéma. _(s'applique si: `perm:dental.chart`)_
4. Choisissez **État**. _(s'applique si: `perm:dental.chart`)_
5. Choisissez **Faces**. Obligatoire pour les états de face : sélectionnez au moins une face. _(s'applique si: `perm:dental.chart`)_
6. Choisissez **Matériau**. Affiché pour les restaurations et couronnes. _(s'applique si: `perm:dental.chart`)_
7. Renseignez **Note**. _(s'applique si: `perm:dental.chart`)_
8. Sélectionnez **Ajouter la constatation**. _(s'applique si: `perm:dental.chart`)_
9. Sélectionnez **Signer**. Lisez le texte de confirmation, puis confirmez. La signature scelle l'examen. _(s'applique si: `perm:dental.sign AND state:exam=DRAFT`)_

## 5. Ce qui peut différer pour vous

- **Pas de signature** (`!perm:dental.sign`): Vous pouvez saisir mais le bouton **Signer** n'apparaît pas. Un clinicien autorisé à signer le fait.
- **Après signature** (`state:exam=SIGNED`): Les constatations ne peuvent plus être ajoutées ni retirées. Utilisez **Nouvel examen** pour une nouvelle visite ou **Rectifier** pour corriger l'examen signé.
- **Deux personnes éditent** (`any`): Quelqu'un d'autre a modifié cet enregistrement. Rechargez la page puis réessayez ; rien n'est perdu.

## 6. Ce que vous devez voir en cas de réussite

Un message « Enregistré » s'affiche après chaque constatation ; après signature, « Examen signé » apparaît et le statut passe à signé.

## 7. Corriger, annuler ou revenir en arrière

- Avant signature : sélectionnez la dent et utilisez **Retirer** à côté de la constatation erronée, ou **Effacer cette dent** pour vider la dent.
- Après signature (correction approuvée) : sélectionnez **Rectifier**, saisissez le motif et confirmez. Une nouvelle version est créée et l'examen signé reste au dossier. **Comparer** montre la différence.

## 8. Problèmes courants

| Ce que vous voyez | Cause probable | Prochaine étape sûre |
|---|---|---|
| **Sélectionnez d'abord au moins une face.** | Un état de face exige au moins une face. | Sélectionnez une face sur le schéma ou dans les pastilles, puis ajoutez de nouveau. |
| **Quelqu'un d'autre a modifié cet enregistrement. Rechargez et réessayez.** | Un autre utilisateur a modifié le même examen. | Quelqu'un d'autre a modifié cet enregistrement. Rechargez la page puis réessayez ; rien n'est perdu. |

## 9. Voir aussi, questions, version

- Guides liés: `d-chart-navigate`, `d-notes`, `d-plan-build`
- Dernière vérification sur: origin/main@7221308 (vérifié par rapport au code et aux ressources de langue livrés ; capture locale synthétique uniquement là où une capture est indiquée)
- Commentaires: Utilisez le lien de commentaires du panneau du guide pour signaler tout écart avec l'écran.

> NEEDS_NATIVE_REVIEW : étapes cliniques, financières ou de consentement ; traduction automatique, à faire relire par un locuteur natif avant publication.
