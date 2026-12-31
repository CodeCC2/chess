// Web Worker: keeps the page responsive while the engine thinks.
import * as chess from './engine.js';
import * as makruk from './makruk-engine.js';

const engines = { chess, makruk };

onmessage = ({ data: { id, variant, moves, level } }) => {
  postMessage({ id, move: engines[variant].bestMove(moves, level) });
};
