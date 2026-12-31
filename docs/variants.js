// The two games on offer, behind one interface.
import { Makruk } from './makruk.js';
import { Chess } from './vendor/chess.js';

export const VARIANTS = ['chess', 'makruk'];
// Name of the shape that pieces.js and pieces3d.js draw for a piece: Thai sets look different.
export const shapeOf = (variant, type) => (variant === 'makruk' ? `t${type}` : type);
export const newGame = (variant) => (variant === 'makruk' ? new Makruk() : new Chess());

/** { winner: 'w' | 'b' | null, reason } once the position decides the game, otherwise null. */
export function outcome(game) {
  if (game.isCheckmate()) return { winner: game.turn() === 'w' ? 'b' : 'w', reason: 'checkmate' };
  if (game.isStalemate()) return { winner: null, reason: 'stalemate' };
  if (game.isInsufficientMaterial()) return { winner: null, reason: 'material' };
  if (game.isThreefoldRepetition()) return { winner: null, reason: 'repetition' };
  if (game.isCountedOut?.()) return { winner: null, reason: 'counting' };
  if (game.isDrawByFiftyMoves?.()) return { winner: null, reason: 'fifty' };
  return null;
}
