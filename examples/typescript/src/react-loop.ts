export interface ReActStep<TAction, TObservation> {
  thought: string;
  action: TAction;
  observation: TObservation;
}

export type ReActDecision<TAction, TResult> =
  | {
      type: "action";
      thought: string;
      action: TAction;
    }
  | {
      type: "final";
      thought: string;
      result: TResult;
    };

export interface ReActLoopContext<TAction, TObservation> {
  step: number;
  scratchpad: readonly ReActStep<TAction, TObservation>[];
}

export interface ReActLoopResult<TAction, TObservation, TResult> {
  result: TResult | undefined;
  scratchpad: ReActStep<TAction, TObservation>[];
  stopReason: "final" | "max_steps";
}

interface ReActLoopOptions<TAction, TObservation, TResult> {
  maxSteps: number;
  decide: (
    context: ReActLoopContext<TAction, TObservation>,
  ) => Promise<ReActDecision<TAction, TResult>>;
  act: (
    action: TAction,
    context: ReActLoopContext<TAction, TObservation>,
  ) => Promise<TObservation>;
}

export async function runReActLoop<TAction, TObservation, TResult>(
  options: ReActLoopOptions<TAction, TObservation, TResult>,
): Promise<ReActLoopResult<TAction, TObservation, TResult>> {
  if (!Number.isInteger(options.maxSteps) || options.maxSteps < 1) {
    throw new Error("ReAct loop maxSteps must be a positive integer.");
  }

  const scratchpad: ReActStep<TAction, TObservation>[] = [];
  for (let step = 1; step <= options.maxSteps; step += 1) {
    const context = { step, scratchpad };
    const decision = await options.decide(context);
    if (decision.type === "final") {
      return {
        result: decision.result,
        scratchpad,
        stopReason: "final",
      };
    }

    const observation = await options.act(decision.action, context);
    scratchpad.push({
      thought: decision.thought,
      action: decision.action,
      observation,
    });
  }

  return {
    result: undefined,
    scratchpad,
    stopReason: "max_steps",
  };
}
