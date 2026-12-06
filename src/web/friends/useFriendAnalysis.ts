import { useEffect, useLayoutEffect, useRef } from "react";
import { Chess } from "chess.js";
import { createAnalysisPipeline } from "../coach/analysisPipeline.js";
import { gradeMove } from "../coach/grade.js";
import { buildContext, runDetectors } from "../coach/detectors/index.js";
import { chooseBuild } from "../engine/chooseBuild.js";
import { createEngines } from "../engine/engines.js";
import type { Event, Machine } from "./friendMachine.js";

type Dispatch = (event: Event) => void;

export function useFriendAnalysis(machine: Machine, dispatch: Dispatch) {
  const latest = useRef(machine);
  useLayoutEffect(() => {
    latest.current = machine;
  }, [machine]);
  const game = machine.state.kind === "game" ? machine.state : undefined;
  const view = game?.view;
  const session = game?.session;
  const round = view?.round;
  const active = view?.status === "playing";
  const wake = useRef<(() => void) | undefined>(undefined);

  useEffect(() => {
    if (!active || session === undefined || round === undefined) return;
    let cancelled = false;
    let running = false;
    let failed = false;
    let preFen: string | undefined;
    let engine:
      ReturnType<ReturnType<typeof createEngines>["analyst"]> | undefined;
    let pipeline: ReturnType<typeof createAnalysisPipeline> | undefined;
    const valid = () => {
      const state = latest.current.state;
      return (
        !cancelled &&
        state.kind === "game" &&
        state.session === session &&
        state.view?.round === round &&
        state.view.status === "playing"
      );
    };
    const process = async () => {
      if (running || !valid()) return;
      if (failed) {
        const state = latest.current.state;
        if (state.kind === "game" && state.view) {
          const record = state.creds.analyses[String(round)];
          const stored =
            typeof record === "object" && record !== null ? record : {};
          state.view.moves.forEach((_, index) => {
            const ply = index + 1;
            if (
              ply % 2 === (state.view!.you === "w" ? 1 : 0) &&
              !(String(ply) in stored)
            )
              dispatch({ type: "analysis", session, round, ply, value: null });
          });
        }
        return;
      }
      if (!pipeline) return;
      running = true;
      try {
        while (valid()) {
          const state = latest.current.state;
          if (state.kind !== "game" || !state.view) break;
          const record = state.creds.analyses[String(round)];
          const stored =
            typeof record === "object" && record !== null ? record : {};
          const chess = new Chess();
          let job:
            | {
                ply: number;
                before: string;
                after: string;
                uci: string;
                san: string;
                color: "w" | "b";
              }
            | undefined;
          for (const [index, uci] of state.view.moves.entries()) {
            const before = chess.fen();
            const move = chess.move({
              from: uci.slice(0, 2),
              to: uci.slice(2, 4),
              promotion: uci[4],
            });
            const ply = index + 1;
            if (move.color === state.view.you && !(String(ply) in stored)) {
              job = {
                ply,
                before,
                after: chess.fen(),
                uci,
                san: move.san,
                color: move.color,
              };
              break;
            }
          }
          if (!job) {
            if (
              state.view.turn === state.view.you &&
              preFen !== state.view.fen
            ) {
              preFen = state.view.fen;
              void pipeline.preAnalyze(preFen).catch(() => undefined);
            }
            break;
          }
          dispatch({
            type: "analysis",
            session,
            round,
            ply: job.ply,
            value: null,
          });
          const current = job;
          try {
            const lines = await pipeline.analyzeKidMove(
              current.before,
              current.after,
            );
            if (!valid()) break;
            const graded = gradeMove({
              ply: current.ply,
              fenBefore: current.before,
              move: { uci: current.uci, san: current.san },
              kidColor: current.color,
              ...lines,
            });
            const analysis = {
              ...graded,
              facts: runDetectors(
                buildContext({ analysis: graded, kidColor: current.color }),
              ),
            };
            dispatch({
              type: "analysis",
              session,
              round,
              ply: current.ply,
              value: analysis,
            });
          } catch {
            /* Missing grades remain ungraded. */
          }
          // Let the reducer commit the marker before scanning again.
          await new Promise<void>((resolve) => setTimeout(resolve, 0));
        }
      } finally {
        running = false;
      }
    };
    wake.current = () => {
      void process();
    };
    try {
      const selection = chooseBuild({
        crossOriginIsolated: globalThis.crossOriginIsolated === true,
        hardwareConcurrency: navigator.hardwareConcurrency || 1,
      });
      engine = createEngines(selection).analyst();
      const instance = engine;
      void instance
        .init()
        .then(() => {
          if (!valid()) return;
          pipeline = createAnalysisPipeline(instance);
          void process();
        })
        .catch(() => {
          failed = true;
          void process();
        });
    } catch {
      failed = true;
      void process();
    }
    return () => {
      cancelled = true;
      wake.current = undefined;
      pipeline?.dispose();
      engine?.terminate();
    };
  }, [active, dispatch, round, session]);

  useEffect(() => {
    wake.current?.();
  }, [view?.moves, view?.version]);
}
