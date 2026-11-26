// Version téléphone : tout tourne dans le navigateur (pas besoin du Mac).
import { setOpenings } from '../../lib/analysis.js';
import { createCore } from '../../lib/core.js';
import { WebEnginePool } from './engine-web.js';
import { ChessComWeb } from './chesscom-web.js';
import { store } from './store-web.js';

export const WEB_DEPTH = 16; // profondeur par défaut sur téléphone (Stockfish léger, un seul cœur)

export async function boot() {
  const [openings, engine] = await Promise.all([
    fetch('openings.json').then((r) => r.json()).catch(() => ({})),
    new WebEnginePool('stockfish/stockfish-19-lite-single.js').start(),
  ]);
  setOpenings(openings);
  const settings = (await store.getJSON('settings')) || {};
  const depth = settings.webDepth || WEB_DEPTH;
  const core = await createCore({ store, engine, cc: new ChessComWeb(), online: true, depth, syncDepth: depth, platform: 'web', log: console });
  core.start();
  return core;
}
