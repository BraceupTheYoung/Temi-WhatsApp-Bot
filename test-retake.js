// Tests for the four Témí changes. Mocked WhatsApp (no network, no real token).
// Run ONE of these (each line turns the switches on or off for that run):
//   node test-new-changes.js                                   (switches OFF: proves nothing changed)
//   NEXT_BUTTONS=on FAST_PACING=on NEXT_COURSE_BUTTON=on MORE_BUTTONS=on node test-new-changes.js   (switches ON)
// It works in a throwaway temp folder, so your real users_db.json is never touched.
const fs = require("fs");
const os = require("os");
const path = require("path");
const assert = require("assert");

const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), "temi-new-changes-"));
process.chdir(sandbox);

const mkUser = (name) => ({
  createdAt: Date.now(), progress: {}, agreedToTerms: true, fullName: name,
  email: "t@gmail.com", province: "Lagos", country: "Nigeria", community: "Urban",
  gender: "Female", age: "25-34", language: "English", jobRole: "Teacher",
});
const MODS = ["chatgpt", "magicschool", "eduaide"];
const withProgress = (name, doneMods, score) => ({
  ...mkUser(name),
  lastTopic: "ai-tools",
  progress: { "ai-tools": { completed: false, modules: Object.fromEntries(doneMods.map((m) => [m, { slides: [], completed: true, quizScore: score }])) } },
});
fs.writeFileSync(path.join(sandbox, "users_db.json"), JSON.stringify({
  "555000000001": mkUser("Next Tester"),
  "555000000002": mkUser("Course Tester"),
  "555000000003": { ...mkUser("All Done"), certificateRequests: [
    { name: "All Done", topicId: "ai-tools" }, { name: "All Done", topicId: "lesson-planning" } ] },
  "555000000004": mkUser("Cert Tester"),
  "555000000005": mkUser("Quiz Tester"),
  "555000000006": mkUser("Final Quiz Tester"),
  "555000000007": withProgress("Done Tester", MODS, 5),
  "555000000008": withProgress("Low Score", MODS, 2),
  "555000000009": withProgress("Partial Tester", ["chatgpt"], 5),
  "555000000010": mkUser("Topic Tester"),
  "555000000020": withProgress("Returning Tester", ["chatgpt"], 5),
  "555000000021": withProgress("Fail Cert", MODS, 5),
}, null, 2));

process.env.META_PHONE_ID = "1234567890";
process.env.META_ACCESS_TOKEN = "test-token";
process.env.META_VERIFY_TOKEN = "test-verify-secret";
process.env.BOT_PORT = "3998";
process.env.MORE_COURSES_URL = "https://example.org/courses";

const graphCalls = [];
let failNextInteractive = false;
globalThis.fetch = async (url, opts = {}) => {
  let body = null;
  try { body = JSON.parse(opts.body); } catch { body = opts.body; }
  graphCalls.push({ url: String(url), body });
  if (failNextInteractive && body && body.type === "interactive") {
    failNextInteractive = false;
    return { ok: false, status: 400, json: async () => ({ error: { code: 100, message: "simulated failure" } }) };
  }
  if (String(url).endsWith("/media")) return { ok: true, status: 200, json: async () => ({ id: "media-id" }) };
  return { ok: true, status: 200, json: async () => ({ messages: [{ id: "wamid.test" }] }) };
};

// Lets a test make the certificate PDF fail on purpose (the real file is used otherwise).
{
  const certPath = require.resolve(path.resolve(__dirname, "certificate.js"));
  const realCert = require(certPath);
  require.cache[certPath].exports = {
    ...realCert,
    generateCertificatePDF: (...a) =>
      globalThis.__failCert ? Promise.reject(new Error("forced failure")) : realCert.generateCertificatePDF(...a),
  };
}
const bot = require(path.resolve(__dirname, "teacher-bot.js"));
const { getTopic } = require(path.resolve(__dirname, "content-db.js"));
Math.random = () => 0; // pauses always at their minimum (human 500ms, chunk 1200ms)

const ON = process.env.NEXT_BUTTONS === "on";
const FAST = process.env.FAST_PACING === "on";
const COURSE = process.env.NEXT_COURSE_BUTTON === "on";
const MORE = process.env.MORE_BUTTONS === "on";

const to = (id, from = 0) => graphCalls.slice(from).filter((c) => c.body && c.body.to === id);
const lastBody = (id) => {
  const s = to(id).filter((c) => c.body.type === "text" || c.body.type === "interactive");
  const b = s.length && s[s.length - 1].body;
  return !b ? null : b.type === "text" ? b.text.body : b.interactive.body.text;
};
const lastInteractive = (id) => {
  const s = to(id).filter((c) => c.body.type === "interactive");
  return s.length ? s[s.length - 1].body.interactive : null;
};
let seq = 0;
const say = (id, body, rawType = "text") =>
  bot.handleIncomingMessage({ from: id, body, rawType, id: `wamid.${id}.${++seq}` });
(async () => {
  const S = bot.STAGES;
  const kind = "text";
  const u = "555000000008"; // all three ai-tools modules finished with score 2 (below the pass mark of 4)
  const topic = getTopic("ai-tools");
  const lastMod = topic.modules[topic.modules.length - 1];
  Object.assign(bot.getUserState(u), { stage: S.COMPLETED, currentTopic: "ai-tools", currentModule: lastMod });

  await say(u, "done", kind);
  assert.match(lastBody(u), /Quiz Retake Required/);
  const listed = (lastBody(u).match(/•/g) || []).length;
  assert.strictEqual(listed, 3, "all three failed modules are listed");

  const order = [];
  for (let round = 0; round < 3; round++) {
    await say(u, "retake", kind);
    const mod = bot.getUserState(u).currentModule;
    order.push(mod.id);
    assert.strictEqual(bot.getUserState(u).stage, S.QUIZ, "retake starts a quiz");
    for (const q of mod.questions) await say(u, String(q.answer), kind);   // answer every question correctly
    assert.strictEqual(bot.getUserState(u).stage, S.COMPLETED, "quiz finished");
    await say(u, "done", kind);
    if (round < 2) assert.match(lastBody(u), /Quiz Retake Required/);
  }
  console.log("Retake order:", order.join(" -> "));
  assert.deepStrictEqual(order, ["chatgpt", "magicschool", "eduaide"], "retake opens each failed module in turn");
  assert.match(lastBody(u), /Almost done|Certificate Request/, "after all three are retaken the certificate step opens");
  console.log("✅ RETAKE TEST PASSED");
  process.exit(0);
})().catch((e) => { console.error("❌ FAILED:", e.message); process.exit(1); });
