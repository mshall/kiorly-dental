---
guideId: d-plan-build
product: dental
locale: fr
dir: ltr
status: MACHINE_DRAFT, NEEDS_NATIVE_REVIEW
riskTier: CLINICAL_PLAN_FINANCIAL
personas: [dentist, coordinator]
lastVerified: origin/main@7221308
---

# Construire un plan de traitement par phases, voir l'estimation et le présenter

## 1. Objectif

- Qui: Clinicien ou coordinateur ayant l'autorisation de plans de traitement.
- Résultat: Un plan brouillon dont les éléments sont groupés en phases, avec séances prévues et dépendances facultatives, puis présenté au patient.

## 2. Où commencer

- Chemin: Patients › <patient> › Plans de traitement
- Raccourci d'ouverture: `#/patients/<patient ref>/plans`
- Sur téléphone ou tablette: Fonctionne dans un navigateur de téléphone ou de tablette ; un ordinateur est plus confortable pour les longs formulaires.

## 3. Avant de commencer

- Les actes et prix viennent du barème du cabinet. Un acte sans prix est permis mais l'estimation est alors incomplète.
- La planification consigne ce qui est proposé. Paiement et assurance ne bloquent jamais le travail clinique.

## 4. Étapes

1. Sélectionnez **Plans de traitement**.
2. Sélectionnez **Nouveau plan de traitement**. _(s'applique si: `perm:dental.plan`)_
3. Choisissez **Acte**. Selon l'acte, on demande une dent, des faces, un quadrant ou une arcade. Des indications signalent consentement écrit, image ou travail de laboratoire. _(s'applique si: `perm:dental.plan`)_
4. Renseignez **Phase**. _(s'applique si: `perm:dental.plan`)_
5. Renseignez **séance(s)**. _(s'applique si: `perm:dental.plan`)_
6. Choisissez **Dépend de**. Facultatif : choisissez un élément à réaliser d'abord. _(s'applique si: `perm:dental.plan`)_
7. Sélectionnez **Ajouter au plan**. Répétez les étapes 3 à 7 pour chaque élément. La ligne d'estimation se met à jour. _(s'applique si: `perm:dental.plan`)_
8. Sélectionnez **Enregistrer comme brouillon**. _(s'applique si: `perm:dental.plan`)_
9. Sélectionnez **Devis**. Ouvre l'estimation avec le prix par ligne et le total. _(s'applique si: `any(perm:dental.plan | perm:dental.front_desk | perm:dental.billing.view)`)_
10. Sélectionnez **Montrer au patient**. Montre le plan au patient en termes simples, sans notes internes. _(s'applique si: `any(perm:dental.plan | perm:dental.front_desk | perm:dental.billing.view)`)_
11. Sélectionnez **Présenter au patient**. _(s'applique si: `perm:dental.plan AND state:plan=DRAFT`)_

## 5. Ce qui peut différer pour vous

- **Prix manquants** (`state:estimate=INCOMPLETE`): L'estimation liste les actes sans prix (**Aucun prix défini pour**). Demandez à l'administrateur de fixer le tarif ; la vue patient n'affiche alors aucun prix.
- **Sans autorisation de planification** (`!perm:dental.plan`): Vous pouvez lire les plans mais **Nouveau plan de traitement** et **Présenter au patient** ne sont pas affichés.

## 6. Ce que vous devez voir en cas de réussite

« Enregistré » apparaît ; la fiche montre la version, le statut brouillon et les éléments par phase, avec une barre de progression à zéro.

## 7. Corriger, annuler ou revenir en arrière

- Avant l'enregistrement, retirez un élément avec **Retirer**. Après, mettez-le de côté avec **Reporter** (motif requis) ou fermez le plan avec **Annuler le plan**. Les actes déjà réalisés restent au dossier.

## 8. Problèmes courants

| Ce que vous voyez | Cause probable | Prochaine étape sûre |
|---|---|---|
| **Aucun élément pour le moment** | Vous avez tenté d'enregistrer sans élément. | Ajoutez d'abord au moins un élément. |
| **Quelqu'un d'autre a modifié cet enregistrement. Rechargez et réessayez.** | Le plan a été modifié par quelqu'un d'autre. | Quelqu'un d'autre a modifié cet enregistrement. Rechargez la page puis réessayez ; rien n'est perdu. |

## 9. Voir aussi, questions, version

- Guides liés: `d-plan-accept`, `d-plan-progress`, `d-chart-navigate`
- Dernière vérification sur: origin/main@7221308 (vérifié par rapport au code et aux ressources de langue livrés ; capture locale synthétique uniquement là où une capture est indiquée)
- Commentaires: Utilisez le lien de commentaires du panneau du guide pour signaler tout écart avec l'écran.

> NEEDS_NATIVE_REVIEW : étapes cliniques, financières ou de consentement ; traduction automatique, à faire relire par un locuteur natif avant publication.
