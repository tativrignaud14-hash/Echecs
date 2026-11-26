# Analyse Échecs

Analyse de mes parties chess.com avec Stockfish, façon « Bilan de partie » de chess.com : classement des coups, précision, coups brillants, Insights, entraînement sur mes propres erreurs, explorateur d'ouvertures.

- **Version téléphone** (GitHub Pages) : tout tourne dans le navigateur, Stockfish 19 léger en WebAssembly. Les parties sont lues directement sur l'API publique de chess.com et les analyses restent dans le téléphone.
- **Version Mac** : `server.js` + Stockfish 19 natif, lancée depuis le dossier iCloud « Échecs ».

Stockfish est distribué sous licence GPL v3 (voir `public/stockfish/LICENCE-GPL3.txt`).
