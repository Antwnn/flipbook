# Mon flipbook

Un petit site qui affiche un livre numérique **en 3D** sur fond noir : le livre flotte doucement au centre de l'écran, on peut le faire pivoter à la souris et ses pages se courbent quand on les tourne, comme un vrai livre.

**Vous n'avez jamais besoin de toucher au code.** Tout se règle dans deux endroits :

- le dossier **`pages`**, qui contient les images de votre livre ;
- le fichier **`flipbook.json`**, qui donne la liste des pages dans l'ordre.

---

## 1. Le fichier `flipbook.json`

Ouvrez-le avec VS Code (ou n'importe quel éditeur de texte). Il ressemble à ceci :

```json
{
  "titre": "Mon flipbook",
  "largeur": 595,
  "hauteur": 842,
  "cover": "pages/couverture.svg",
  "pages": [
    "pages/page-1.svg",
    "pages/page-2.svg",
    "pages/page-3.svg",
    "pages/page-4.svg"
  ],
  "dosCover": "pages/dos.svg"
}
```

| Ligne | À quoi elle sert |
|---|---|
| `titre` | Le titre affiché dans l'onglet du navigateur |
| `largeur` / `hauteur` | Le format des pages (voir section 4) |
| `cover` | L'image de la couverture (page rigide) |
| `pages` | La liste des pages intérieures, **dans l'ordre** |
| `dosCover` | L'image de la 4e de couverture (page rigide). Facultatif : supprimez la ligne si vous n'en voulez pas |

⚠️ **Les 3 règles à respecter pour ne pas casser le fichier :**

1. Chaque chemin est entre **guillemets droits** : `"pages/ma-page.jpg"`.
2. Dans la liste `pages`, il y a une **virgule entre chaque ligne**, mais **pas après la dernière**.
3. Le nom du fichier doit être **exactement** le même que dans le dossier `pages` (majuscules, accents et extension `.jpg` / `.png` compris).

Les formats d'image acceptés sont JPG, PNG, WEBP et SVG. Rangez toujours vos images dans le dossier `pages` : les images venant d'un autre site risquent de ne pas s'afficher.

---

## 2. Ajouter, supprimer ou réordonner une page

**Essayer des pages avec le bouton « Ajouter des pages »**

En bas de l'écran, cliquez sur le bouton en forme de page avec un « + », puis choisissez une ou plusieurs images **PNG ou JPG**. Les autres formats sont ignorés. Les pages s'ajoutent à la fin du livre, juste avant la 4e de couverture.

⚠️ Ces pages **ne sont pas enregistrées** : elles disparaissent dès qu'on recharge la page. C'est pratique pour voir le rendu d'une nouvelle page. Pour l'ajouter pour de bon, suivez la méthode ci-dessous. Pour les retirer sans recharger, ouvrez les miniatures (bouton aux 4 carrés) et cliquez sur « Retirer les pages ajoutées ».

**Ajouter une page pour de bon**


1. Copiez votre image dans le dossier `pages` (par exemple `pages/page-5.jpg`).
2. Dans `flipbook.json`, ajoutez une ligne à la liste `pages`, à l'endroit voulu :

```json
  "pages": [
    "pages/page-1.svg",
    "pages/page-2.svg",
    "pages/page-3.svg",
    "pages/page-4.svg",
    "pages/page-5.jpg"
  ],
```

(N'oubliez pas la virgule ajoutée à la fin de `page-4.svg`.)

**Supprimer une page** : effacez sa ligne dans la liste et vérifiez qu'il ne reste pas de virgule après la dernière ligne. Vous pouvez aussi supprimer l'image du dossier `pages`.

**Réordonner les pages** : déplacez simplement les lignes dans la liste. L'ordre de la liste est l'ordre du livre.

> 💡 Si une image est introuvable (faute de frappe dans le nom par exemple), le livre affiche une page grise « Page introuvable » au lieu de planter. Pratique pour repérer l'erreur !

> 💡 Pour que la 4e de couverture se retrouve bien seule à la fin du livre, le site ajoute automatiquement une page blanche si le nombre de pages est impair. Vous n'avez rien à faire.

---

## 3. Changer la couverture

1. Copiez votre nouvelle image dans le dossier `pages` (par exemple `pages/ma-couverture.jpg`).
2. Dans `flipbook.json`, remplacez la ligne `cover` :

```json
  "cover": "pages/ma-couverture.jpg",
```

C'est pareil pour la 4e de couverture avec la ligne `dosCover`.

---

## 4. Changer le format et l'aspect du livre

Les réglages du livre 3D sont regroupés tout en haut du fichier `app.js`, dans le bloc `MODEL` :

```js
const MODEL = {
  ratio: 1 / 1.35,       // largeur / hauteur d'une page
  thickness: 1 / 40,     // épaisseur du livre, en fraction de sa hauteur
  layers: 12,            // nombre de couches de pages visibles sur la tranche
  fan: 1,                // éventail des couches : 0 = alignées, 2 = très décalées
  coverCurl: 1,          // courbure de la couverture : 0 = plate, 2 = très soulevée
  coverRoughness: 0.72   // aspect de la couverture : 0 = brillant, 1 = mat
};
```

Changez seulement les nombres, enregistrez, et la page se recharge.

Pour reprendre à la place le format indiqué dans `flipbook.json`, mettez `ratio: null`. Le format est alors défini par `largeur` et `hauteur` (en pixels). Seul **le rapport** entre les deux compte : le livre s'agrandit ou se réduit automatiquement pour tenir dans l'écran.

| Format | largeur | hauteur |
|---|---|---|
| A4 portrait (par défaut) | 595 | 842 |
| A4 paysage | 842 | 595 |
| Carré | 600 | 600 |
| Format magazine US | 612 | 792 |

Le plus simple : mettez la largeur et la hauteur **réelles de vos images**. Elles s'afficheront alors sans bande blanche.

---

## 5. Tester sur votre ordinateur (Live Server)

Le site doit être ouvert par un petit serveur local : **un double-clic sur `index.html` ne fonctionne pas** (le navigateur bloque la lecture de `flipbook.json`).

1. Installez [Visual Studio Code](https://code.visualstudio.com/).
2. Dans VS Code, cliquez sur l'icône **Extensions** (les 4 carrés dans la barre de gauche), cherchez **Live Server** (auteur : Ritwick Dey) et cliquez sur **Installer**.
3. Menu **Fichier → Ouvrir le dossier…** et choisissez le dossier `flipbook`.
4. Faites un clic droit sur `index.html` → **Open with Live Server**
   (ou cliquez sur **Go Live** en bas à droite de VS Code).
5. Votre navigateur s'ouvre sur le flipbook. Chaque fois que vous enregistrez `flipbook.json`, la page se recharge toute seule.

Une connexion internet est nécessaire : le moteur 3D (Three.js) est chargé depuis internet.

---

## 6. Mettre le site en ligne gratuitement (Netlify)

1. Allez sur [app.netlify.com/drop](https://app.netlify.com/drop).
2. **Glissez-déposez le dossier `flipbook` entier** dans la zone prévue.
3. Quelques secondes plus tard, Netlify vous donne une adresse du type `https://nom-au-hasard.netlify.app`. Votre flipbook est en ligne !
4. Créez un compte gratuit (proposé à l'écran) pour garder le site en ligne durablement et pouvoir changer son nom.

**Pour mettre à jour le site** après avoir modifié vos pages : dans votre tableau de bord Netlify, ouvrez le site, allez dans l'onglet **Deploys**, et glissez-déposez à nouveau le dossier `flipbook` en bas de la page.

---

## 7. Utiliser le flipbook

| Action | Comment |
|---|---|
| Tourner les pages | Flèches en bas de l'écran, flèches ← → du clavier, clic sur une page (à droite : page suivante, à gauche : précédente), ou attraper le bord d'une page et la tirer. Sur téléphone : balayer rapidement du doigt ou toucher la page |
| Faire pivoter le livre | Cliquer-glisser (ou glisser du doigt) n'importe où ailleurs que sur le bord des pages. Le livre reste toujours au centre |
| Zoomer | Molette de la souris, ou pincer avec deux doigts |
| Recentrer la vue | Bouton flèche circulaire, ou double-clic sur le fond noir |
| Aller au début / à la fin | Touches Début / Fin du clavier |
| Aller à une page précise | Bouton miniatures (les 4 carrés), puis clic sur la page |
| Plein écran | Bouton aux 4 coins (non disponible sur iPhone) |
| Son de page | Bouton haut-parleur (coupé par défaut) |
| Partager une page | L'adresse se met à jour toute seule (ex : `…/#page=5`). Copiez-la et envoyez-la : le livre s'ouvrira directement sur cette page. |

Sur ordinateur le livre s'affiche en double page ; sur téléphone, il se décale pour centrer une page à la fois.

---

## Contenu du dossier

```
flipbook/
├── index.html      ← la page web (ne pas modifier)
├── style.css       ← l'apparence (ne pas modifier)
├── app.js          ← le fonctionnement (ne pas modifier)
├── book3d.js       ← le livre en 3D (ne pas modifier)
├── flipbook.json   ← ✏️ VOS RÉGLAGES
├── pages/          ← ✏️ VOS IMAGES
└── README.md       ← ce mode d'emploi
```
