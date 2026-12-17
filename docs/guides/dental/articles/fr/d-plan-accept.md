---
guideId: d-plan-accept
product: dental
locale: fr
dir: ltr
status: MACHINE_DRAFT, NEEDS_NATIVE_REVIEW
riskTier: CONSENT_FINANCIAL
personas: [coordinator, dentist, billing]
lastVerified: origin/main@7221308
---

# Émettre un devis et enregistrer l'acceptation du plan par le patient

## 1. Objectif

- Qui: Coordinateur ou clinicien autorisé aux plans. L'émission d'un devis est aussi possible avec l'autorisation de gestion de facturation.
- Résultat: Un devis versionné pour le prix et, séparément, l'acceptation enregistrée du plan présenté, appuyée par un consentement signé.

## 2. Où commencer

- Chemin: Patients › <patient> › Plans de traitement
- Raccourci d'ouverture: `#/patients/<patient ref>/plans`
- Sur téléphone ou tablette: Fonctionne dans un navigateur de téléphone ou de tablette ; un ordinateur est plus confortable pour les longs formulaires.

## 3. Avant de commencer

- Le plan a été présenté au patient.
- Accepter un prix n'est pas accepter le traitement ni consentir. Les deux sont enregistrés séparément.

## 4. Étapes

1. Sélectionnez **Plans de traitement**.
2. Sélectionnez **Devis**. Ouvre les devis de ce plan.
3. Sélectionnez **Émettre un devis**. Une nouvelle version remplace l'ancienne quand le plan a changé. _(s'applique si: `any(perm:dental.plan | perm:dental.billing.manage)`)_
4. Sélectionnez **Accepter le prix**. Ou **Refuser le prix**. Indiquez qui répond, saisissez le nom du signataire et confirmez.
5. Sélectionnez **Fermer**.
6. Sélectionnez **Enregistrer l'acceptation**. Une fenêtre de consentement s'ouvre : complétez-la comme dans le guide du consentement, puis indiquez le tuteur si le patient est mineur. _(s'applique si: `perm:dental.plan AND state:plan=PRESENTED`)_

## 5. Ce qui peut différer pour vous

- **Le patient refuse le plan** (`state:plan=PRESENTED`): Sélectionnez **Refusé** au lieu de **Enregistrer l'acceptation**.
- **Prix modifié** (`state:quotation=PLAN_CHANGED`): Le devis indique **Le plan a changé : émettez-en un nouveau**. Émettez-en un nouveau avant de demander une décision.
- **Mineur** (`state:minor=true`): Un tuteur doit signer et fournir un identifiant.

## 6. Ce que vous devez voir en cas de réussite

Le devis affiche son statut ; après acceptation, « Plan accepté » apparaît et la fiche indique qui a accepté et la date.

## 7. Corriger, annuler ou revenir en arrière

- Un devis peut être retiré tant qu'il est émis. Pour annuler un consentement, utilisez l'étape de retrait du guide du consentement ; le plan peut être fermé avec **Annuler le plan**.

## 8. Problèmes courants

| Ce que vous voyez | Cause probable | Prochaine étape sûre |
|---|---|---|
| **No consent form has been approved by legal review yet, so nothing can be signed. Ask the person responsible to approve the forms in Settings.** | Aucun modèle de consentement approuvé. | Demandez à l'administrateur du cabinet de vérifier vos accès. |
| **Quelqu'un d'autre a modifié cet enregistrement. Rechargez et réessayez.** | Le plan ou le devis a changé. | Quelqu'un d'autre a modifié cet enregistrement. Rechargez la page puis réessayez ; rien n'est perdu. |

## 9. Voir aussi, questions, version

- Guides liés: `d-consent`, `d-plan-build`, `d-billing-balance`
- Dernière vérification sur: origin/main@7221308 (vérifié par rapport au code et aux ressources de langue livrés ; capture locale synthétique uniquement là où une capture est indiquée)
- Commentaires: Utilisez le lien de commentaires du panneau du guide pour signaler tout écart avec l'écran.

> NEEDS_NATIVE_REVIEW : étapes cliniques, financières ou de consentement ; traduction automatique, à faire relire par un locuteur natif avant publication.
