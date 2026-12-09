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
  const topic = getTopic("ai-tools");
  const ids = (ix) => (ix ? ix.action.buttons.map((b) => b.reply.id) : null);
  const answerAll = async (u, mod) => { for (const q of mod.questions) await say(u, String(q.answer), "text"); };
  const results = [];
  const check = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); results.push(ok); console.log((ok ? "ok:   " : "FAIL: ") + name + "  got=" + JSON.stringify(got) + " want=" + JSON.stringify(want)); };

  // S1: all three modules were finished (and failed). Retake module 1 and pass it.
  const u1 = "555000000008";
  Object.assign(bot.getUserState(u1), { stage: S.COMPLETED, currentTopic: "ai-tools", currentModule: topic.modules[2] });
  await say(u1, "retake");
  const m1 = bot.getUserState(u1).currentModule;
  await answerAll(u1, m1);
  if (MORE) check("S1 retake of module 1 (all modules already done): buttons", ids(lastInteractive(u1)), ["done", "menu"]);
  else assert.ok(/Reply \*DONE\*/.test(lastBody(u1)) && !/NEXT TOOL/.test(lastBody(u1)), "S1 typed: DONE prompt, no NEXT TOOL");

  // S2: a first time learner finishes module 1. Module 2 is not done, so Next Module is right.
  const u2 = "555000000010";
  Object.assign(bot.getUserState(u2), { stage: S.QUIZ, currentTopic: "ai-tools", currentModule: topic.modules[0], currentQuizQuestion: 0, quizAnswers: [] });
  await answerAll(u2, topic.modules[0]);
  if (MORE) check("S2 first time, module 1: buttons", ids(lastInteractive(u2)), ["next_tool", "menu"]);
  else assert.ok(/NEXT TOOL/.test(lastBody(u2)), "S2 typed: NEXT TOOL prompt");

  // S3: first time on the final module with the other two finished.
  const u3 = "555000000007";
  Object.assign(bot.getUserState(u3), { stage: S.QUIZ, currentTopic: "ai-tools", currentModule: topic.modules[2], currentQuizQuestion: 0, quizAnswers: [] });
  await answerAll(u3, topic.modules[2]);
  if (MORE) check("S3 final module: buttons", ids(lastInteractive(u3)), ["done", "menu"]);
  else assert.ok(/Reply \*DONE\*/.test(lastBody(u3)), "S3 typed: DONE prompt");

  // S4: only module 1 is finished, and the teacher redoes its quiz. Modules 2 and 3 still to learn: Next Module is right.
  const u4 = "555000000020";
  Object.assign(bot.getUserState(u4), { stage: S.COMPLETED, currentTopic: "ai-tools", currentModule: topic.modules[0] });
  await say(u4, "retake");
  await answerAll(u4, bot.getUserState(u4).currentModule);
  if (MORE) check("S4 module 1 redone, modules 2 and 3 not started: buttons", ids(lastInteractive(u4)), ["next_tool", "menu"]);
  else assert.ok(/NEXT TOOL/.test(lastBody(u4)), "S4 typed: NEXT TOOL prompt");

  // S5: stale saved marks. Every module already shows as completed from earlier testing,
  // but the teacher is on a NORMAL pass through module 1. They must get Next Module.
  const u5 = "555000000021";
  Object.assign(bot.getUserState(u5), { stage: S.LEARNING, currentTopic: "ai-tools", currentModule: topic.modules[0], currentSlide: 0, quizAnswers: [] });
  await say(u5, "quiz");
  await answerAll(u5, topic.modules[0]);
  if (MORE) check("S5 normal pass with stale completed marks: buttons", ids(lastInteractive(u5)), ["next_tool", "menu"]);
  else assert.ok(/NEXT TOOL/.test(lastBody(u5)), "S5 typed: NEXT TOOL prompt");

  // S6: a retake was started and abandoned. A later normal quiz must not inherit it.
  const u6 = "555000000008";
  Object.assign(bot.getUserState(u6), { stage: S.COMPLETED, currentTopic: "ai-tools", currentModule: topic.modules[2] });
  await say(u6, "retake");
  Object.assign(bot.getUserState(u6), { stage: S.LEARNING, currentModule: topic.modules[0], currentSlide: 0, quizAnswers: [] });
  await say(u6, "quiz");
  await answerAll(u6, topic.modules[0]);
  if (MORE) check("S6 normal quiz after an abandoned retake: buttons", ids(lastInteractive(u6)), ["next_tool", "menu"]);
  else assert.ok(/NEXT TOOL/.test(lastBody(u6)), "S6 typed: NEXT TOOL prompt");

  if (results.includes(false)) { console.log("❌ FAILED"); process.exit(1); }
  console.log("✅ RESULT SCREEN TEST PASSED (MORE_BUTTONS=" + (MORE ? "on" : "off") + ")");
  process.exit(0);
})().catch((e) => { console.error("❌ FAILED:", e.message); process.exit(1); });
