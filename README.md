# Mistral

Jeu d'avion de chasse en 3D pour téléphone et ordinateur, dans le navigateur, sans installation.

**Jouer : https://cicoub13.github.io/mistral/** (sur téléphone, tenez l'écran en paysage)

![Survol du désert de Tamrar](docs/desert.jpg)
![Pénétration dans le canyon](docs/canyon.jpg)

- Une campagne de dix missions : frappe au sol, combat aérien, interception, attaque de navires et de convoi, escorte, vol dans un canyon, raid de nuit.
- Deux théâtres de 40 km de côté : une île et un désert.
- Trois avions : Rafale, Mirage 2000 et Typhoon, à débloquer avec des étoiles.
- Bâtiments, ponts et navires destructibles.

## Commandes

| | Téléphone | Clavier |
| --- | --- | --- |
| Manche | Pouce gauche | Flèches ou ZQSD |
| Gaz | Curseur à droite | Maj / Ctrl |
| Canon | CANON | Espace |
| Missile, quand « TIR » s'affiche | MISSILE | E |
| Leurres | LEURRES | F |
| Cible suivante | CIBLE | R |
| Vue, pause | VUE, II | C, P |

Ajoutez `?tout` à l'adresse pour ouvrir toutes les missions et tous les avions.

## Développement

```bash
npm install
npm run dev      # http://localhost:5180
npm run build    # version de production dans dist/
npm run deploy   # construit et publie sur GitHub Pages
```

Les mondes (`public/world`) et les modèles (`public/models`) sont déjà générés. `npm run world` les reconstruit, à condition d'avoir placé les fichiers d'origine dans `.cache/glb/<nom>/model.glb` et `.cache/tex/<nom>/`.

## Crédits

Modèles 3D sous licence CC BY 4.0 et textures CC0 : voir [CREDITS.md](CREDITS.md). Les lieux et les forces en présence sont imaginaires.
