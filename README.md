# Quantum Chess 3D

3D chess using the laws of quantum mechanics: superposition, split and merge
moves, and measurement on capture. Two players share the board (hotseat).
There is no AI opponent.

Play it: open `index.html` in a browser, or serve the folder with any static
server (`python3 -m http.server`) and visit the page. No build step.

## How to play

- **Drag** to rotate the board, **scroll** to zoom, **click** a piece to select it.
  Legal destinations light up green (red ring for captures).
- **Move**: an ordinary chess move. Classical rules apply throughout: check,
  checkmate, stalemate, castling, en passant, promotion.
- **Split**: with a non-pawn piece selected, press **Split** and pick two
  destination squares. The piece enters a superposition, 50/50 on each square,
  shown as two semi-transparent ghosts with probability labels. A split cannot
  capture, and both targets must be empty.
- **Merge**: with a superposed piece selected, press **Merge** and pick a
  square reachable from both branches. The piece becomes definite there.
  A merge cannot capture.
- **Measurement on capture**: attempting to capture a superposed piece
  collapses it under the Born rule, 50% on each branch. If it is measured to
  be on the target square, the capture succeeds. If it is measured to be on
  its other square, the capture fails: the piece collapses to its other
  square, and the attacking piece still moves onto the target square.
- **Check and checkmate**: a king is in check if any of its positions is
  attacked. Checkmate is when no move, classical or quantum, leaves the king
  safe in every position. A capture attempt on a superposed piece is legal
  only if the mover's king is safe under both possible measurement outcomes.
- The move log records quantum events: splits, merges, and collapses with
  their outcomes and probabilities. The Superpositions panel lists every
  piece currently in superposition.

## Rules implemented, and where they differ from Cantwell

The ruleset follows Chris Cantwell's quantum chess (Quantum Realm Games)
where possible. The departures, all documented in the in-game rules panel:

- **Check and checkmate exist here.** Cantwell's official game has no check
  or checkmate: the king can always split, so the game is won by actually
  capturing the king. This game keeps classical check and checkmate, with the
  superposition rule above, so checkmate is the only way to win.
- **Every superposition is exactly 50/50.** A piece already in superposition
  cannot split again until it merges or collapses. Cantwell's full engine
  allows repeated splits, more branches and unequal amplitudes.
- **A classical move of a superposed piece collapses it to the branch you
  clicked, then moves from there.** In Cantwell's engine the move acts on
  both branches.
- **A failed capture measurement still moves the attacker onto the target
  square.** In Cantwell's engine the failed outcome leaves the attacker
  unmoved (measurement outcome 0 in his notation). This follows the
  presentation in Rising Entropy's quantum chess instead.
- **Split and merge targets must be empty.** Cantwell also allows targets
  occupied by a piece of the same kind and colour; that is not implemented.
- **A superposed piece blocks sliding pieces from all of its branches, and
  attacks from all of its branches.**
- **Castling** is allowed only when the king and the rook involved are both
  definite. **En passant** is allowed only when the pawn being captured is
  definite (pawns can never be in superposition).
- **Draws**: stalemate is a draw. The fifty-move rule and threefold
  repetition are not tracked.
- **Entanglement is not implemented.** In Cantwell's game, measuring one
  piece can determine the position of another piece it is entangled with.
  That is a planned feature, not a shipped one.

## Sources

- Cantwell, C. Quantum Chess: official rules and implementation
  documentation. https://cantwellc.github.io/QuantumChessDocs/rules
- Born, M. (1926). Zur Quantenmechanik der Stoßvorgänge. *Zeitschrift für
  Physik*, 37, 863–867. (The Born rule: the probability of a measurement
  outcome is the squared amplitude.)
- New Scientist, "First ever quantum chess tournament won by Amazon
  researcher". https://www.newscientist.com/article/2262613-first-ever-quantum-chess-tournament-won-by-amazon-researcher/
- Rising Entropy, "Quantum Mechanics" (quantum chess variant with split,
  merge, collapse and branch moves).
  https://risingentropy.com/category/quantum-mechanics/
- Classical move legality: chess.js 1.4.0.
  https://github.com/jhlywa/chess.js
- 3D rendering: Three.js 0.160.0. https://threejs.org/

## Tech

Static site, no build step. `index.html` + `app.js` + `styles.css`.
Three.js and chess.js load from the jsDelivr CDN through an import map.
The quantum state (superpositions, amplitudes, measurement outcomes) is
layered on top of chess.js: chess.js supplies classical move legality from
a reference board, and the game applies the quantum rules (split, merge,
measurement, superposition-aware check) around it.

## Files

- `index.html` — page, UI panels, rules panel, import map.
- `app.js` — game logic and the Three.js scene.
- `styles.css` — layout and theme.
