---
guideId: d-notes
product: dental
locale: fr
dir: ltr
status: MACHINE_DRAFT, NEEDS_NATIVE_REVIEW
riskTier: CLINICAL_RECORD_WRITE
personas: [dentist, hygienist]
lastVerified: origin/main@7221308
---

# Rédiger, signer et compléter une note clinique

## 1. Objectif

- Qui: Clinicien autorisé à saisir ; clinicien autorisé à signer.
- Résultat: Une note signée et scellée au dossier ; les ajouts ultérieurs sont des addenda, jamais des modifications silencieuses.

## 2. Où commencer

- Chemin: Patients › <patient> › Notes
- Raccourci d'ouverture: `#/patients/<patient ref>/notes`
- Sur téléphone ou tablette: Fonctionne dans un navigateur de téléphone ou de tablette ; un ordinateur est plus confortable pour les longs formulaires.

## 3. Avant de commencer

- Le dossier du patient est ouvert et vous avez l'autorisation de schéma.

## 4. Étapes

1. Sélectionnez **Notes**.
2. Sélectionnez **Nouvelle note**. _(s'applique si: `perm:dental.chart`)_
3. Choisissez **Type**. _(s'applique si: `perm:dental.chart`)_
4. Renseignez **Motif de consultation (S)**. Puis **Constatations (O)**, **Évaluation (A)** et **Plan (P)** selon le besoin, ou seulement **Texte**. _(s'applique si: `perm:dental.chart`)_
5. Sélectionnez **Enregistrer**. _(s'applique si: `perm:dental.chart`)_
6. Sélectionnez **Signer**. Ce bouton se trouve sur la fiche de la note. La signature scelle la note. _(s'applique si: `perm:dental.sign AND state:note=DRAFT`)_

## 5. Ce qui peut différer pour vous

- **Modifier un brouillon** (`state:note=DRAFT`): **Modifier** est disponible sur un brouillon que vous avez rédigé.
- **Note signée** (`state:note=SIGNED`): Une note signée n'est plus modifiable. Utilisez **Ajouter un addendum** pour ajouter.

## 6. Ce que vous devez voir en cas de réussite

La note affiche un badge brouillon ou signé. Après signature, « Note signée » apparaît et la fiche montre son sceau validé.

## 7. Corriger, annuler ou revenir en arrière

- Brouillon : utilisez **Modifier**, corrigez le texte puis **Enregistrer**.
- Signée (correction approuvée) : ajoutez **Ajouter un addendum** expliquant la correction. L'original reste inchangé.

## 8. Problèmes courants

| Ce que vous voyez | Cause probable | Prochaine étape sûre |
|---|---|---|
| **Quelqu'un d'autre a modifié cet enregistrement. Rechargez et réessayez.** | La note a été modifiée ailleurs. | Quelqu'un d'autre a modifié cet enregistrement. Rechargez la page puis réessayez ; rien n'est perdu. |
| **Vous n'avez pas l'autorisation d'effectuer cette action.** | Votre rôle ne comprend pas cette action. | Demandez à l'administrateur du cabinet de vérifier vos accès. |

## 9. Voir aussi, questions, version

- Guides liés: `d-chart-record`, `d-files`
- Dernière vérification sur: origin/main@7221308 (vérifié par rapport au code et aux ressources de langue livrés ; capture locale synthétique uniquement là où une capture est indiquée)
- Commentaires: Utilisez le lien de commentaires du panneau du guide pour signaler tout écart avec l'écran.

> NEEDS_NATIVE_REVIEW : étapes cliniques, financières ou de consentement ; traduction automatique, à faire relire par un locuteur natif avant publication.
