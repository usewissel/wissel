import * as z from 'zod';

const revisionSchema = z.number().int().nonnegative();

const appInfoSchema = z.object({ name: z.string(), version: z.string() });

/** The state of the main process that the interface mirrors, by slice, each with the revision of its last change. */
const stateSnapshotSchema = z.object({
  app: z.object({ revision: revisionSchema, value: appInfoSchema }),
});

/** A change to one slice of the mirrored state: the slice whole, with the revision of the change. */
const stateChangeSchema = z.discriminatedUnion('slice', [
  z.object({ slice: z.literal('app'), revision: revisionSchema, value: appInfoSchema }),
]);

/** The calls the interface makes to the main process: the schema of each call's argument and of its result. */
export const calls = {
  'state:snapshot': { args: z.undefined(), result: stateSnapshotSchema },
} satisfies Record<string, { args: z.ZodType; result: z.ZodType }>;

/** The events the main process sends to the interface: the schema of each event's payload. */
export const events = {
  'state:changed': stateChangeSchema,
} satisfies Record<string, z.ZodType>;

export type StateSnapshot = z.output<typeof stateSnapshotSchema>;
export type State = { [Slice in keyof StateSnapshot]: StateSnapshot[Slice]['value'] };
export type StateChange = z.output<typeof stateChangeSchema>;

export type CallChannel = keyof typeof calls;
export type CallArgs<Channel extends CallChannel> = z.input<(typeof calls)[Channel]['args']>;
export type CallResult<Channel extends CallChannel> = z.output<(typeof calls)[Channel]['result']>;

export type EventChannel = keyof typeof events;
export type EventPayload<Channel extends EventChannel> = z.output<(typeof events)[Channel]>;
