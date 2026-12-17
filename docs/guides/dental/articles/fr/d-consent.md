---
guideId: d-consent
product: dental
locale: fr
dir: ltr
status: MACHINE_DRAFT, NEEDS_NATIVE_REVIEW
riskTier: CONSENT
personas: [coordinator, dentist]
lastVerified: origin/main@7221308
---

# Enregistrer ou retirer le consentement d'un patient

## 1. Objectif

- Qui: Accueil ou coordinateur du cabinet ayant l'autorisation d'accueil.
- Résultat: Un enregistrement indique qui a consenti, à quelle version approuvée du formulaire et quand.

## 2. Où commencer

- Chemin: Patients › <patient> › Consentements
- Raccourci d'ouverture: `#/patients/<patient ref>/consents`
- Sur téléphone ou tablette: La signature sur tablette se fait bien avec la signature dessinée.

## 3. Avant de commencer

- Un formulaire de consentement approuvé par la revue juridique doit exister. Sinon, la signature est bloquée.
- Pour un patient sous l'âge de consentement, un tuteur signe et vous avez besoin de son identifiant.

## 4. Étapes

1. Sélectionnez **Consentements**.
2. Sélectionnez **Sign a consent form**. _(s'applique si: `perm:dental.front_desk`)_
3. Choisissez **Form**. Lisez le texte du formulaire dans **Form text** avec le patient. _(s'applique si: `perm:dental.front_desk`)_
4. Choisissez **Given by**. _(s'applique si: `perm:dental.front_desk`)_
5. Renseignez **Name of the person signing**. _(s'applique si: `perm:dental.front_desk`)_
6. Renseignez **Guardian identifier**. _(s'applique si: `perm:dental.front_desk AND state:minor=true`)_
7. Renseignez **Witness (optional)**. _(s'applique si: `perm:dental.front_desk`)_
8. Choisissez **Signature**. **Typed name** ou **Drawn on screen**. Si dessinée, signez d'abord dans la zone de signature. _(s'applique si: `perm:dental.front_desk`)_
9. Sélectionnez **Sign**. _(s'applique si: `perm:dental.front_desk`)_

## 5. Ce qui peut différer pour vous

- **Aucun formulaire approuvé** (`state:forms=NONE`): Un avis indique qu'aucun formulaire n'est approuvé et que rien ne peut être signé. Contactez le responsable des modèles juridiques.
- **Retrait** (`perm:dental.front_desk`): Sur un consentement valide, sélectionnez **Withdraw**, saisissez un motif et confirmez.

## 6. Ce que vous devez voir en cas de réussite

« Consentement enregistré » apparaît et le consentement est listé comme valide, avec la version du formulaire et le signataire.

## 7. Corriger, annuler ou revenir en arrière

- Pour annuler, utilisez **Withdraw** avec un motif. Les actes dépendant de ce consentement ne pourront plus démarrer. L'original reste visible comme retiré.

## 8. Problèmes courants

| Ce que vous voyez | Cause probable | Prochaine étape sûre |
|---|---|---|
| **No consent form has been approved by legal review yet, so nothing can be signed. Ask the person responsible to approve the forms in Settings.** | Aucun modèle approuvé. | Demandez à l'administrateur du cabinet de vérifier vos accès. |
| **Draw the signature first.** | Signature dessinée choisie mais zone vide. | Dessinez la signature ou passez au nom saisi. |

## 9. Voir aussi, questions, version

- Guides liés: `d-plan-accept`, `d-plan-progress`
- Dernière vérification sur: origin/main@7221308 (vérifié par rapport au code et aux ressources de langue livrés ; capture locale synthétique uniquement là où une capture est indiquée)
- Commentaires: Utilisez le lien de commentaires du panneau du guide pour signaler tout écart avec l'écran.

> Ces libellés s'affichent en anglais à l'écran (texte en attente de relecture native): "Sign a consent form", "Form", "Given by", "Name of the person signing", "Guardian identifier", "Witness (optional)", "Signature", "Sign"

> NEEDS_NATIVE_REVIEW : étapes cliniques, financières ou de consentement ; traduction automatique, à faire relire par un locuteur natif avant publication.
