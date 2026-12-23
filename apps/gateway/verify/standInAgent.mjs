// A `codex` for the app checks: it speaks enough of the app-server protocol for a bot to answer, and
// nothing leaves the machine. What it says depends only on what it's told.
import readline from "node:readline";

if (process.argv[2] !== "app-server") {
  console.log("codex-cli 0.0.0 (stand-in)");
  process.exit(0);
}
const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
const notify = (method, params) => send({ method, params });
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
let n = 0;

/** Asks the gateway something; its answer comes back. */
const asked = new Map();
const ask = (method, params) =>
  new Promise((done) => {
    const id = `ask-${++n}`;
    asked.set(id, done);
    send({ id, method, params });
  });

const answer = (text) => {
  // An offer accepted: some work, then the reply. Any other reaction needs nothing.
  if (/reacted 👍/.test(text))
    return { work: "order lamp", say: "Done, the second lamp is on its way." };
  // Long enough to watch it at work: thinking, then a command, in ms.
  if (/take your time/i.test(text))
    return { think: 10_000, work: "sleep", works: 2000, say: "That was worth the wait." };
  if (/That's all: they didn't write/.test(text)) return { say: "NO_REPLY" };
  const wants = /^Run: (.+)$/m.exec(text)?.[1];
  if (wants) return { wants };
  return { say: `You said: ${text.split("\n").at(-1)}` };
};

const takeTurn = (threadId, text) => {
  const turnId = `turn-${process.pid}-${++n}`;
  const { think = 0, work, works = 0, wants, ...reply } = answer(text);
  setTimeout(async () => {
    notify("turn/started", { threadId, turn: { id: turnId } });
    if (think) await sleep(think);
    let { say } = reply;
    if (wants) {
      // As Codex asks: the command inside a shell, and why.
      const command = `/usr/bin/bash -lc '${wants}'`;
      const params = { threadId, turnId, itemId: `${turnId}-ask`, command, reason: "git status" };
      const { decision } = await ask("item/commandExecution/requestApproval", params);
      say = decision === "decline" ? `Didn't run ${wants}` : `Ran ${wants}`;
    }
    if (work) {
      const item = { type: "commandExecution", id: `${turnId}-work`, command: work };
      notify("item/started", { item: { ...item, status: "inProgress" } });
      if (works) await sleep(works);
      notify("item/completed", { item: { ...item, status: "completed", aggregatedOutput: "ok" } });
    }
    const itemId = `${turnId}-say`;
    for (const delta of say.match(/.{1,6}/gs)) notify("item/agentMessage/delta", { itemId, delta });
    notify("item/completed", { item: { type: "agentMessage", id: itemId, text: say } });
    notify("turn/completed", { threadId, turn: { id: turnId, status: "completed" } });
  }, 50);
  return { turn: { id: turnId } };
};

const methods = {
  "account/read": () => ({ account: { planType: "stand-in" } }),
  "model/list": () => ({ data: [{ id: "stand-in", displayName: "Stand-in", isDefault: true }] }),
  "thread/start": () => ({ thread: { id: `thread-${process.pid}-${++n}` } }),
  "thread/resume": ({ threadId }) => ({ thread: { id: threadId } }),
  "turn/start": ({ threadId, input }) =>
    takeTurn(threadId, input.map((part) => part.text ?? "").join("\n")),
};
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params, result } = JSON.parse(line);
  if (!method) return asked.get(id)?.(result);
  if (id !== undefined) send({ id, result: methods[method]?.(params) ?? {} });
});
