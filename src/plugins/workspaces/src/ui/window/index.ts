// Opening a workspace in its own Herdr window: the command that asks for it and the plan that decides its steps. The adapter
// that runs the plan is in `adapters/open-window.ts`, which reaches Herdr.
export type { OpenWindowCommand } from "./command.ts";
export { ALREADY_RUNNING, STEP_LABELS, TITLE, failure, planOpen, stepProgram } from "./plan.ts";
export type { Notice, OpenWindowPlan, PlannedStep, ProgramStep } from "./plan.ts";
