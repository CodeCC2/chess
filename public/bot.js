// Web Worker: keeps the page responsive while the engine thinks.
import { bestMove } from './engine.js';

onmessage = ({ data: { id, fen, level, seen } }) => {
  postMessage({ id, move: bestMove(fen, level, seen) });
};
