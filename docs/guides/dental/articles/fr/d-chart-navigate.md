---
guideId: d-chart-navigate
product: dental
locale: fr
dir: ltr
status: MACHINE_DRAFT, NEEDS_NATIVE_REVIEW
riskTier: CLINICAL_RECORD_READ
personas: [dentist, hygienist, assistant]
lastVerified: origin/main@7221308
---

# Lire le schéma dentaire d'un patient et changer la numérotation

## 1. Objectif

- Qui: Dentiste, hygiéniste ou assistant(e) dentaire ayant accès aux dossiers patients.
- Résultat: Vous voyez chaque constatation enregistrée par dent et par face, dans le système de numérotation de votre équipe.

## 2. Où commencer

- Chemin: Patients › <patient> › Schéma
- Raccourci d'ouverture: `#/patients/<patient ref>/chart`
- Sur téléphone ou tablette: Le schéma fonctionne sur téléphone et tablette : touchez une dent puis une face. Le tableau des constatations sous le schéma est le plus simple à lire sur petit écran.

## 3. Avant de commencer

- Vous êtes connecté et le cabinet est actif (pas de bandeau de revue de sécurité clinique en attente).
- Le patient est déjà enregistré. L'enregistrement relève de l'accueil.

## 4. Étapes

1. Sélectionnez **Patients**.
2. Renseignez **Rechercher**. Saisissez un nom, un téléphone ou un numéro, puis sélectionnez le nom du patient dans la liste.
3. Sélectionnez **Schéma**.
4. Choisissez **Numérotation des dents**. Choisissez **FDI**, **Universelle** ou **Palmer**. Cela ne change que l'affichage des numéros sur votre écran.
5. Sélectionnez une dent sur le schéma. Ses constatations enregistrées s'affichent dans le panneau à côté.
6. Vérifiez **Faces**. Les faces sont indiquées par des lettres (M, D, B, L, P, O, I). Sélectionnez une face sur le schéma pour la voir en surbrillance.
7. Vérifiez **Légende**. La légende explique les couleurs et les symboles.
8. Vérifiez **Constatations sous forme de tableau**. Utilisez le tableau pour une vue texte de toutes les constatations.

## 5. Ce qui peut différer pour vous

- **Lecture seule** (`!perm:dental.chart`): Vous pouvez consulter sans modifier. Les commandes d'ajout de constatations ne sont pas affichées.
- **Examen signé** (`state:exam=SIGNED`): Un examen signé est scellé : **Cet examen est signé et ne peut plus être modifié. Commencez un nouvel examen ou rectifiez-le avec un motif.**
- **Aucun examen** (`state:exam=NONE`): Le schéma affiche **Aucun examen pour le moment**. Un clinicien démarre le premier (voir le guide d'enregistrement).

## 6. Ce que vous devez voir en cas de réussite

Le schéma s'ouvre avec le numéro de version et le statut (brouillon ou signé) du dernier examen ; la numérotation choisie s'applique à chaque dent.

## 7. Corriger, annuler ou revenir en arrière

- La lecture ne modifie rien. Pour revenir à votre numérotation habituelle, choisissez-la de nouveau dans la même commande.

## 8. Problèmes courants

| Ce que vous voyez | Cause probable | Prochaine étape sûre |
|---|---|---|
| **Vous n'avez pas l'autorisation d'effectuer cette action.** | Votre rôle ne comprend pas cette action. | Demandez à l'administrateur du cabinet de vérifier vos accès. |
| La vue 3D est absente | Le détail 3D est facultatif et peut être indisponible sur cet appareil. | Utilisez le schéma et le tableau : ils font foi. |

## 9. Voir aussi, questions, version

- Guides liés: `d-chart-record`, `d-plan-build`
- **Comment lire les numéros FDI ?** Deux chiffres : le premier est le quadrant (1 supérieur droit, 2 supérieur gauche, 3 inférieur gauche, 4 inférieur droit du patient), le second compte depuis la ligne médiane.
- Dernière vérification sur: origin/main@7221308 (vérifié par rapport au code et aux ressources de langue livrés ; capture locale synthétique uniquement là où une capture est indiquée)
- Commentaires: Utilisez le lien de commentaires du panneau du guide pour signaler tout écart avec l'écran.

> NEEDS_NATIVE_REVIEW : étapes cliniques, financières ou de consentement ; traduction automatique, à faire relire par un locuteur natif avant publication.
