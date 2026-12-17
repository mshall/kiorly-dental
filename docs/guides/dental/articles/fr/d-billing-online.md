---
guideId: d-billing-online
product: dental
locale: fr
dir: ltr
status: MACHINE_DRAFT, NEEDS_NATIVE_REVIEW
riskTier: FINANCIAL
personas: [billing]
lastVerified: origin/main@7221308
---

# Envoyer un lien de paiement Kiorly Pay pour tout ou partie d'une facture

## 1. Objectif

- Qui: Personnel de facturation autorisé, dans les cabinets où Kiorly Pay est activé.
- Résultat: Le patient reçoit un lien vers la page de paiement sécurisée ; la facture n'affiche le paiement qu'après confirmation du service de paiement.

## 2. Où commencer

- Chemin: Billing › Invoices
- Raccourci d'ouverture: `#/billing/invoices`
- Sur téléphone ou tablette: Fonctionne dans un navigateur de téléphone ou de tablette ; un ordinateur est plus confortable pour les longs formulaires.

## 3. Avant de commencer

- Kiorly Pay n'est disponible que si Kiorly l'a activé pour votre cabinet. L'écran n'indique pas si le service est en mode test ou réel : confirmez auprès de Kiorly avant de l'utiliser avec de vrais patients.
- La facture doit être émise et avoir un solde.

## 4. Étapes

1. Sélectionnez **Billing**. _(s'applique si: `perm:dental.billing.view`)_
2. Sélectionnez **Pay online**. Sur la ligne de la facture. Saisissez **Amount** : laissez tout le solde ou diminuez-le pour un paiement partiel. _(s'applique si: `perm:dental.billing.manage AND flag:dental.kiorly_pay AND state:invoice=ISSUED`)_
3. Sélectionnez **Créer un lien de paiement**. _(s'applique si: `perm:dental.billing.manage AND flag:dental.kiorly_pay`)_
4. Vérifiez **Lien de paiement**. Partagez le lien avec le patient. Il indique le montant et son statut. _(s'applique si: `flag:dental.kiorly_pay`)_
5. Sélectionnez **Copier le lien**. Variante : ouvrez le numéro de facture, sélectionnez **Lien de paiement**, puis copiez le lien. _(s'applique si: `perm:dental.billing.manage AND flag:dental.kiorly_pay`)_

## 5. Ce qui peut différer pour vous

- **Kiorly Pay désactivé** (`!flag:dental.kiorly_pay`): Les boutons de paiement en ligne et de lien n'apparaissent pas. Enregistrez espèces, carte ou virement avec le guide d'encaissement.
- **Paiements partiels** (`flag:dental.kiorly_pay`): Chaque paiement partiel a son propre lien. Créez un autre lien pour la suite une fois le premier visible sur la facture.

## 6. Ce que vous devez voir en cas de réussite

La fenêtre montre le lien avec le montant et un statut. Le montant payé de la facture ne change qu'après confirmation du service ; ne le marquez jamais payé vous-même.

## 7. Corriger, annuler ou revenir en arrière

- Si le statut n'est pas clair, ne créez pas un second lien pour le même montant. Rechargez la facture et vérifiez ses reçus d'abord ; seulement si aucun paiement n'apparaît et que le patient n'a pas payé, créez un nouveau lien.
- Pour rembourser un paiement fait en ligne, utilisez **Refund** sur la facture.

## 8. Problèmes courants

| Ce que vous voyez | Cause probable | Prochaine étape sûre |
|---|---|---|
| Les boutons de paiement manquent | Kiorly Pay est désactivé pour votre cabinet ou votre rôle ne gère pas la facturation. | Demandez à l'administrateur du cabinet de vérifier vos accès. |
| **Vous n'avez pas l'autorisation d'effectuer cette action.** | Votre rôle ne comprend pas cette action. | Demandez à l'administrateur du cabinet de vérifier vos accès. |

## 9. Voir aussi, questions, version

- Guides liés: `d-billing-balance`
- Dernière vérification sur: origin/main@7221308 (vérifié par rapport au code et aux ressources de langue livrés ; capture locale synthétique uniquement là où une capture est indiquée)
- Commentaires: Utilisez le lien de commentaires du panneau du guide pour signaler tout écart avec l'écran.

> Ces libellés s'affichent en anglais à l'écran (texte en attente de relecture native): "Billing", "Pay online"

> NEEDS_NATIVE_REVIEW : étapes cliniques, financières ou de consentement ; traduction automatique, à faire relire par un locuteur natif avant publication.
