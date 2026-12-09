import { Chess, type Color } from "chess.js";
import { createEngineClient } from "../src/web/engine/EngineClient.js";
import { NodeStockfishTransport } from "../src/web/engine/nodeTransport.js";
import { gradeMove } from "../src/web/coach/grade.js";
import {
  buildContext,
  runDetectors,
} from "../src/web/coach/detectors/index.js";
import { selectFact } from "../src/web/coach/detectors/priority.js";

const [color, fen, ...moves] = process.argv.slice(2);
if ((color !== "w" && color !== "b") || !fen || !moves.length) {
  throw new Error(
    'Usage: bun tools/record-chooser.ts w|b "FEN" UCI_MOVE [UCI_MOVE ...]',
  );
}
const kidColor: Color = color;
const chess = new Chess(fen);
const engine = createEngineClient(new NodeStockfishTransport(), { threads: 1 });
await engine.init();
const positions = [];
const observations = [];
async function record(position: string, depth: number, multiPv: number) {
  await engine.newGame();
  const lines = await engine.analyze(position, { depth, multiPv });
  const truncated = lines.map((line) => ({ ...line, pv: line.pv.slice(0, 8) }));
  positions.push({ fen: position, lines: truncated });
  return truncated;
}
try {
  let preAnalysis =
    chess.turn() === kidColor ? await record(chess.fen(), 14, 3) : undefined;
  for (const [index, uci] of moves.entries()) {
    const before = chess.fen();
    const kidTurn = chess.turn() === kidColor;
    const legal = chess.moves({ verbose: true });
    const move = chess.move(uci);
    if (kidTurn) {
      if (!preAnalysis)
        throw new Error(`Missing analysis before ply ${index + 1}`);
      const afterLines = await record(chess.fen(), 12, 2);
      const analysis = gradeMove({
        ply: index + 1,
        fenBefore: before,
        move: { uci, san: move.san },
        kidColor,
        linesBefore: preAnalysis,
        linesAfter: afterLines,
      });
      const facts = runDetectors(buildContext({ analysis, kidColor }));
      observations.push({
        ply: index + 1,
        uci,
        grade: analysis.grade,
        selectedFact: selectFact(facts),
      });
      preAnalysis = undefined;
    } else {
      observations.push({
        ply: index + 1,
        uci,
        legalReplyCount: legal.length,
        forced: legal.length === 1,
      });
      preAnalysis = await record(chess.fen(), 14, 3);
    }
  }
  process.stdout.write(
    `${JSON.stringify({ startFen: fen, kidColor, moves, positions, observations }, null, 2)}\n`,
  );
} finally {
  engine.terminate();
}
