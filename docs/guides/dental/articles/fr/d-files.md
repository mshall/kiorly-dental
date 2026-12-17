---
guideId: d-files
product: dental
locale: fr
dir: ltr
status: MACHINE_DRAFT, NEEDS_NATIVE_REVIEW
riskTier: CLINICAL_RECORD_WRITE
personas: [dentist, hygienist, assistant, coordinator]
lastVerified: origin/main@7221308
---

# Joindre photos, radiographies et documents à un patient

## 1. Objectif

- Qui: Cliniciens et assistants autorisés à saisir ; l'accueil peut aussi téléverser.
- Résultat: Le fichier est conservé au dossier avec son type, ses dents et une empreinte.

## 2. Où commencer

- Chemin: Patients › <patient> › Images et fichiers
- Raccourci d'ouverture: `#/patients/<patient ref>/files`
- Sur téléphone ou tablette: Fonctionne sur téléphone : le sélecteur peut prendre une photo ou choisir dans la galerie.

## 3. Avant de commencer

- Formats JPEG, PNG, WebP, PDF, DICOM ou STL, 6 Mo maximum.
- Ne téléversez les fichiers d'un patient que dans le compte du cabinet où il est enregistré.

## 4. Étapes

1. Sélectionnez **Images et fichiers**.
2. Sélectionnez **Téléverser**. _(s'applique si: `perm:dental.chart`)_
3. Choisissez **Fichier**. _(s'applique si: `perm:dental.chart`)_
4. Choisissez **Genre**. _(s'applique si: `perm:dental.chart`)_
5. Renseignez **Dents**. Facultatif : numéros FDI séparés par des virgules, par exemple 16, 17. _(s'applique si: `perm:dental.chart`)_
6. Renseignez **Note**. _(s'applique si: `perm:dental.chart`)_
7. Sélectionnez **Téléverser**. Utilisez le bouton de la fenêtre. _(s'applique si: `perm:dental.chart`)_
8. Sélectionnez **Demander une imagerie**. Facultatif, seulement si les demandes d'imagerie sont activées pour votre cabinet. Indiquez un motif ; chaque image en exige un. _(s'applique si: `perm:dental.imaging.request AND flag:dental.imaging`)_

## 5. Ce qui peut différer pour vous

- **Imagerie désactivée** (`!flag:dental.imaging`): Le bouton **Demander une imagerie** est désactivé et un avis l'explique. Le téléversement reste possible.
- **Lecture seule** (`!perm:dental.chart`): Vous pouvez ouvrir et consulter les fichiers mais le bouton de téléversement est masqué.

## 6. Ce que vous devez voir en cas de réussite

Le fichier apparaît dans le tableau avec son type, ses dents et sa date. Sélectionnez son nom pour l'afficher avec empreinte et taille.

## 7. Corriger, annuler ou revenir en arrière

- Cet écran n'offre pas de suppression de fichier. Si un mauvais fichier a été téléversé, ajoutez le bon avec une note claire et prévenez l'administrateur.

## 8. Problèmes courants

| Ce que vous voyez | Cause probable | Prochaine étape sûre |
|---|---|---|
| **Le fichier dépasse 6 Mo.** | Le fichier dépasse la taille maximale. | Exportez une copie plus petite (par exemple image réduite) puis téléversez de nouveau. |
| **Ce type de fichier n'est pas accepté.** | Le contenu du fichier n'est pas d'un type accepté, quel que soit son nom. | Enregistrez-le en JPEG, PNG, WebP ou PDF puis réessayez. |

## 9. Voir aussi, questions, version

- Guides liés: `d-notes`, `d-chart-record`
- Dernière vérification sur: origin/main@7221308 (vérifié par rapport au code et aux ressources de langue livrés ; capture locale synthétique uniquement là où une capture est indiquée)
- Commentaires: Utilisez le lien de commentaires du panneau du guide pour signaler tout écart avec l'écran.

> NEEDS_NATIVE_REVIEW : étapes cliniques, financières ou de consentement ; traduction automatique, à faire relire par un locuteur natif avant publication.
