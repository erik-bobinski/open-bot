/**
 * Whether apps from another version and this gateway understand each other, message by message:
 *
 *   node apps/gateway/verify/wire.ts <another checkout>
 *
 * Makes a few hundred samples of every message from its definition (packages/contracts) and reads
 * them with the other version's. So a field, event or value an older app can't read is caught here
 * even when no screen in `verify` happens to show it. Exits 1 with what doesn't fit.
 */
import * as NodePath from "node:path";
import { pathToFileURL } from "node:url";

import * as Mine from "@open-bot/contracts";
import * as Arbitrary from "effect/Arbitrary";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import * as RpcSchema from "effect/rpc/RpcSchema";

const other = NodePath.resolve(process.argv[2] ?? "");
const Theirs = (await import(
  pathToFileURL(NodePath.join(other, "packages/contracts/src/index.ts")).href
)) as typeof Mine;

const SAMPLES = 400;
type Any = Schema.Codec<unknown, unknown>;
type Rpc = { readonly payloadSchema: Any; readonly successSchema: Any; readonly errorSchema: Any };
const rpcs = (contracts: typeof Mine) =>
  contracts.GatewayRpcs.requests as unknown as ReadonlyMap<string, Rpc>;
/** What a call answers: for a stream, each thing it sends. */
const answerOf = (rpc: Rpc): Any => {
  const schema = rpc.successSchema as unknown as Schema.Constraint;
  return (RpcSchema.isStreamSchema(schema) ? schema.success : schema) as Any;
};

const problems = new Map<string, string>();
let count = 0;

/** Every sample of `from` has to be readable as `to`. */
const readable = async (
  what: string,
  from: Any,
  to: Any,
  sent: (value: unknown) => boolean = () => true,
) => {
  if (from.ast._tag === "Never") return; // a call that can't fail
  const samples = await Effect.runPromise(
    Arbitrary.sampleEffect(Arbitrary.schema(from), { count: SAMPLES, seed: what }),
  );
  for (const sample of samples) {
    if (!sent(sample)) continue;
    // Through JSON, as over the connection.
    const wire: unknown = JSON.parse(
      JSON.stringify(Schema.encodeUnknownSync(from)(sample)) ?? "null",
    );
    const read = Schema.decodeUnknownExit(to)(wire ?? undefined);
    count++;
    if (Exit.isFailure(read) && !problems.has(what)) problems.set(what, String(read.cause));
  }
};

/** The gateway leaves out events the app didn't say it knows. */
const known = (apps: typeof Mine) => (value: unknown) => {
  const event = (value as { envelope?: { event?: Mine.ThreadEvent } } | null)?.envelope?.event;
  return !event || Mine.understood(event, apps.LATER_EVENTS);
};
const history = (apps: typeof Mine) => (value: unknown) =>
  (value as { events: ReadonlyArray<{ event: Mine.ThreadEvent }> }).events.every(({ event }) =>
    Mine.understood(event, apps.LATER_EVENTS),
  );

if (Theirs.PROTOCOL_VERSION < Mine.OLDEST_PROTOCOL) {
  console.log(
    `Apps from that version (protocol ${Theirs.PROTOCOL_VERSION}) are told to update: this gateway needs ${Mine.OLDEST_PROTOCOL}.`,
  );
  process.exit(0);
}
const mine = rpcs(Mine);
for (const [name, theirs] of rpcs(Theirs)) {
  const here = mine.get(name);
  if (!here) {
    problems.set(name, "It's gone, and older apps still ask for it.");
    continue;
  }
  const sent =
    name === "threads.subscribe"
      ? known(Theirs)
      : name === "threads.history"
        ? history(Theirs)
        : undefined;
  // Their app on this gateway: what it asks, and what it gets back.
  await readable(`an older app asks ${name}`, theirs.payloadSchema, here.payloadSchema);
  await readable(`an older app gets ${name}`, answerOf(here), answerOf(theirs), sent);
  await readable(`an older app gets an error from ${name}`, here.errorSchema, theirs.errorSchema);
  // And after the gateway went back to their version, before this version's apps did.
  await readable(`a newer app gets ${name}`, answerOf(theirs), answerOf(here));
}
for (const [what, why] of problems)
  console.log(`  FAIL  ${what}\n        ${why.replaceAll("\n", "\n        ")}`);
console.log(problems.size ? `${problems.size} don't fit` : `all ${count} messages understood`);
process.exit(problems.size ? 1 : 0);
