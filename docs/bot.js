// Web Worker: keeps the page responsive while the engine thinks.
import { bestMove } from './engine.js';
import { bestMove as bestMakrukMove } from './makruk-engine.js';

onmessage = ({ data: { id, variant, moves, fen, level, seen } }) => {
  postMessage({ id, move: variant === 'makruk' ? bestMakrukMove(moves, level) : bestMove(fen, level, seen) });
};
