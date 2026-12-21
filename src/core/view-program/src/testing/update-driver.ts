/** What `driveUpdate` gives back: the model at the end, the model after each message, and every command asked for. */
export type UpdateRun<Model, Command> = {
  readonly model: Model;
  readonly models: readonly Model[];
  readonly commands: readonly Command[];
};

/**
 * Runs a program's `update` over a list of messages with no loop and no host, so a table of messages can assert each step.
 *
 * @param {(model: Model, msg: Msg) => readonly [Model, readonly Command[]]} update - The program's `update`.
 * @param {Model} model - The model the first message meets.
 * @param {readonly Msg[]} msgs - The messages, in the order they are dispatched.
 * @returns {UpdateRun<Model, Command>} The final model, the model after each message and the commands in order.
 */
export function driveUpdate<Model, Msg, Command>(
  update: (model: Model, msg: Msg) => readonly [Model, readonly Command[]],
  model: Model,
  msgs: readonly Msg[],
): UpdateRun<Model, Command> {
  const models: Model[] = [];
  const commands: Command[] = [];
  let current = model;
  for (const msg of msgs) {
    const [next, asked] = update(current, msg);
    current = next;
    models.push(next);
    commands.push(...asked);
  }
  return { model: current, models, commands };
}
