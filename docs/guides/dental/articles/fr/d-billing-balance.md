---
guideId: d-billing-balance
product: dental
locale: fr
dir: ltr
status: MACHINE_DRAFT, NEEDS_NATIVE_REVIEW
riskTier: FINANCIAL
personas: [billing, coordinator]
lastVerified: origin/main@7221308
---

# Facturer un plan, encaisser en plusieurs versements et lire le solde

## 1. Objectif

- Qui: Personnel de facturation autorisé à gérer ; les autres peuvent consulter avec l'autorisation de lecture.
- Résultat: Une facture émise, chaque paiement enregistré sur sa ligne, et un solde égal aux factures émises moins les paiements.

## 2. Où commencer

- Chemin: Patients › <patient> › Billing
- Raccourci d'ouverture: `#/patients/<patient ref>/billing  (all invoices: #/billing)`
- Sur téléphone ou tablette: Fonctionne dans un navigateur de téléphone ou de tablette ; un ordinateur est plus confortable pour les longs formulaires.

## 3. Avant de commencer

- Un plan accepté, en cours ou terminé, avec des prix au barème.
- Ceci est le registre de paiement du cabinet. Kiorly Dental ne déclare rien à une autorité fiscale.

## 4. Étapes

1. Sélectionnez **Billing**. _(s'applique si: `perm:dental.billing.view`)_
2. Sélectionnez **Invoice from plan**. Choisissez **Formule**, cochez les éléments à facturer puis **Create invoice**. Les éléments sans prix ne peuvent pas être facturés. _(s'applique si: `perm:dental.billing.manage`)_
3. Sélectionnez **Issue**. _(s'applique si: `perm:dental.billing.manage AND state:invoice=DRAFT`)_
4. Sélectionnez **Take payment**. Saisissez **Amount** (il propose tout le solde : modifiez-le pour un paiement partiel), choisissez **Method** et, si vous en avez un, **Reference**. _(s'applique si: `perm:dental.billing.manage AND state:invoice=ISSUED`)_
5. Vérifiez **Balance**. Ouvrez le numéro de facture pour voir total, payé, solde et chaque reçu. Le **Balance** du patient figure dans l'onglet de vue d'ensemble.
6. Sélectionnez **Export CSV for your accountant**. Facultatif : un CSV pour votre comptable. _(s'applique si: `perm:dental.billing.view`)_

## 5. Ce qui peut différer pour vous

- **Échelonnement** (`any`): L'application web n'a pas d'écran d'échéancier pour l'instant. Enregistrez chaque paiement reçu avec **Take payment** ; le solde diminue à chaque fois.
- **Lecture seule** (`!perm:dental.billing.manage`): Vous pouvez consulter factures et soldes. **Invoice from plan** et **Take payment** ne sont pas affichés.

## 6. Ce que vous devez voir en cas de réussite

« Enregistré » apparaît ; la facture montre le nouveau montant payé et un solde réduit, avec le paiement dans le tableau des reçus. Une facture soldée affiche le statut payé.

## 7. Corriger, annuler ou revenir en arrière

- Un paiement saisi par erreur s'annule avec **Refund** (il faut un paiement) ; le remboursement apparaît sur sa propre ligne. Une facture sans paiement peut être annulée avec **Void** ; elle reste au dossier.

## 8. Problèmes courants

| Ce que vous voyez | Cause probable | Prochaine étape sûre |
|---|---|---|
| **There is no accepted plan to invoice.** | Aucun plan accepté à facturer. | Présentez et faites accepter le plan d'abord (voir les guides de plans). |
| **Quelqu'un d'autre a modifié cet enregistrement. Rechargez et réessayez.** | Quelqu'un a modifié la facture, par ex. enregistré un paiement. | Rechargez et vérifiez les reçus avant de ressaisir : cela évite un paiement en double. |

## 9. Voir aussi, questions, version

- Guides liés: `d-billing-online`, `d-plan-accept`
- Dernière vérification sur: origin/main@7221308 (vérifié par rapport au code et aux ressources de langue livrés ; capture locale synthétique uniquement là où une capture est indiquée)
- Commentaires: Utilisez le lien de commentaires du panneau du guide pour signaler tout écart avec l'écran.

> Ces libellés s'affichent en anglais à l'écran (texte en attente de relecture native): "Billing", "Invoice from plan", "Issue", "Take payment", "Balance", "Export CSV for your accountant"

> NEEDS_NATIVE_REVIEW : étapes cliniques, financières ou de consentement ; traduction automatique, à faire relire par un locuteur natif avant publication.
