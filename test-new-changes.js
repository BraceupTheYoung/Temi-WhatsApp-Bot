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

  // ---------- Change 1: Next button (uses a made-up lesson, so real content does not matter)
  const lesson = {
    id: "demo-lesson", title: "Demo",
    slides: [
      { text: "Step one. One idea." },
      { text: ["Step two.", "Reply *NEXT* to continue."] },
      { text: "Step three. Ready for your quiz? Quiz, Teacher! Reply *QUIZ* to start." },
    ],
    questions: [{ q: "Q?", options: ["a", "b", "c"], answer: 1 }],
  };
  const u = "555000000001";
  const st = bot.getUserState(u);
  Object.assign(st, { stage: S.LEARNING, currentTopic: "ai-tools", currentModule: lesson, currentSlide: 0 });

  let mark = graphCalls.length;
  await bot.sendSlide({ from: u }, st, lesson.slides[0]);
  let sent = to(u, mark);
  assert.strictEqual(sent.length, 1, "a slide is still ONE message");
  if (!ON) {
    assert.strictEqual(sent[0].body.type, "text", "switch off: plain text, exactly like before");
  } else {
    const ix = sent[0].body.interactive;
    assert.deepStrictEqual(ix.action.buttons.map((b) => [b.reply.id, b.reply.title]),
      [["next|demo-lesson|0", "Next"], ["menu", "Main Menu"]]);

    await say(u, "next|demo-lesson|0", "interactive");           // tap Next
    assert.strictEqual(bot.getUserState(u).currentSlide, 1);
    assert.ok(!/Reply \*NEXT\*/.test(lastBody(u)), "typed NEXT line is removed when the button shows");

    mark = graphCalls.length;
    await say(u, "next|demo-lesson|0", "interactive");           // quick double tap
    assert.strictEqual(to(u, mark).length, 0, "double tap stays silent");
    assert.strictEqual(bot.getUserState(u).currentSlide, 1);

    await say(u, "next|demo-lesson|1", "interactive");           // move to slide 3 (quiz intro)
    assert.strictEqual(bot.getUserState(u).currentSlide, 2);
    await say(u, "next|demo-lesson|0", "interactive");           // very old button
    assert.match(lastBody(u), /earlier step/);
    assert.strictEqual(bot.getUserState(u).currentSlide, 2);
    await say(u, "next|other-lesson|2", "interactive");          // other lesson's button
    assert.match(lastBody(u), /earlier step/);

    st.stage = S.MAIN_MENU;                                      // wrong place
    await say(u, "next|demo-lesson|2", "interactive");
    assert.strictEqual(lastBody(u), "That option has expired, please choose from the latest menu.");
    st.stage = S.LEARNING;

    st.currentSlide = 0;                                         // buttons fail -> typed fallback
    failNextInteractive = true;
    await bot.sendSlide({ from: u }, st, lesson.slides[0]);
    assert.match(lastBody(u), /Reply \*NEXT\* to continue/);

    await say(u, "next");                                        // typing NEXT still works
    assert.strictEqual(bot.getUserState(u).currentSlide, 1);

    const withAudio = { text: "Listen.", audio: "x.mp3" };       // audio follows -> own short message
    const lesson2 = { id: "demo2", slides: [withAudio], questions: [] };
    Object.assign(st, { currentModule: lesson2, currentSlide: 0 });
    mark = graphCalls.length;
    await bot.sendSlide({ from: u }, st, withAudio);
    assert.strictEqual(to(u, mark)[0].body.type, "text");
    assert.match(lastBody(u), /Tap \*Next\* when you are ready, or type NEXT/);
  }
  console.log("  ok: Next button");

  // ---------- Change 2: speed
  const users = ["555000000011", "555000000012", "555000000013"];
  const t0 = Date.now();
  await Promise.all(users.map((x) => bot.sendButtonsTo(x, { body: "hi", buttons: [{ id: "menu", title: "Menu" }] })));
  const took = Date.now() - t0;
  console.log(`  speed: 3 teachers at once took ${took}ms (FAST_PACING ${FAST ? "on" : "off"})`);
  if (FAST) assert.ok(took < 1100, "pauses must not stack when FAST_PACING is on");
  else assert.ok(took >= 1400, "old behaviour: pauses stack");
  mark = graphCalls.length;
  await bot.sendButtonsTo(users[0], { body: "one", buttons: [{ id: "menu", title: "Menu" }] });
  await bot.sendButtonsTo(users[0], { body: "two", buttons: [{ id: "menu", title: "Menu" }] });
  assert.deepStrictEqual(to(users[0], mark).map((c) => c.body.interactive.body.text), ["one", "two"], "order kept");
  console.log("  ok: speed and order");

  // ---------- Change 4: another course
  const c = "555000000002";
  const cs = bot.getUserState(c);
  Object.assign(cs, { stage: S.AWAITING_FEEDBACK, currentTopic: "ai-tools" });
  await say(c, "skip");
  const b = lastInteractive(c);
  if (!COURSE) {
    assert.deepStrictEqual(b.action.buttons.map((x) => x.reply.id), ["ai-tools", "lesson-planning", "continue"]);
  } else {
    assert.deepStrictEqual(b.action.buttons.map((x) => x.reply.id), ["lesson-planning", "menu"]);
    assert.match(b.body.text, /thank you for completing the course/);
    await say(c, "lesson-planning", "interactive");
    assert.strictEqual(bot.getUserState(c).currentTopic, "lesson-planning");
    assert.strictEqual(bot.getUserState(c).stage, S.TOPIC_INTRO);
    Object.assign(cs, { stage: S.AWAITING_FEEDBACK, currentTopic: "ai-tools" });
    await say(c, "Loved it");
    assert.deepStrictEqual(lastInteractive(c).action.buttons.map((x) => x.reply.id), ["lesson-planning", "menu"]);
    assert.match(lastInteractive(c).body.text, /Thank you so much for your feedback/);
    const d = "555000000003";
    Object.assign(bot.getUserState(d), { stage: S.AWAITING_FEEDBACK, currentTopic: "lesson-planning" });
    await say(d, "skip");
    const ixs = to(d).filter((x) => x.body.type === "interactive").map((x) => x.body.interactive);
    const link = ixs.find((x) => x.type === "cta_url");
    assert.ok(link, "finished every course: website link is sent");
    assert.strictEqual(link.action.parameters.url, "https://example.org/courses");
    assert.ok(ixs.indexOf(link) < ixs.length - 1 && ixs[ixs.length - 1].type !== "cta_url", "...and the main menu follows it");
  }
  console.log("  ok: next course button");

  // ---------- Change 3: certificate wording
  const cd = require(path.resolve(__dirname, "content-db.js"));
  assert.ok(!/email|manually/i.test(cd.getQuickResponse("certificate")), "quick answer is clean");
  assert.match(cd.getQuickResponse("certificate"), /right here in this chat/);
  const comp = cd.getCompletion();
  for (const k of Object.keys(comp)) {
    assert.ok(!/manually|via email|EMAIL ADDRESS|sent to you by email/i.test(String(comp[k])), `completion.${k} is clean`);
  }
  const k4 = "555000000004";
  const ks = bot.getUserState(k4);
  Object.assign(ks, { stage: S.COMPLETED, currentTopic: "ai-tools", awaitingCertConfirm: true });
  mark = graphCalls.length;
  await say(k4, "Ada Teacher");
  assert.ok(to(k4, mark).some((x) => x.body.type === "document"), "certificate PDF goes out in the chat");
  console.log("  ok: certificate wording");


  // ---------- Quiz slides: the last step of every module offers the quiz, never "Next"
  const idsOf = (ix) => (ix && ix.action && ix.action.buttons ? ix.action.buttons.map((b) => b.reply.id) : []);
  // Everything a teacher can read: text, button bodies, and the captions under images, videos and documents.
  const allText = (id, from) => to(id, from).map((x) => x.body.type === "text" ? x.body.text.body
    : x.body.type === "interactive" ? x.body.interactive.body.text
    : (x.body[x.body.type] && x.body[x.body.type].caption) || "").join("\n");
  const q1 = "555000000005";
  const q1s = bot.getUserState(q1);
  const lp1 = getTopic("lesson-planning").modules[0];
  Object.assign(q1s, { stage: S.LEARNING, currentTopic: "lesson-planning", currentModule: lp1, currentSlide: lp1.slides.length - 1 });
  mark = graphCalls.length;
  await bot.sendSlide({ from: q1 }, q1s, lp1.slides[lp1.slides.length - 1]);
  if (ON) {
    assert.deepStrictEqual(idsOf(lastInteractive(q1)), ["quiz", "menu"], "last Lesson Planning step offers the quiz");
    assert.ok(!/Reply QUIZ|Reply MENU/.test(allText(q1, mark)), "no typed QUIZ or MENU lines beside the buttons");
    await say(q1, "quiz", "interactive");
    assert.strictEqual(bot.getUserState(q1).stage, S.QUIZ, "tapping Take The Quiz starts the quiz");
  } else {
    assert.ok(/Reply QUIZ/.test(allText(q1, mark)), "switch off: typed text exactly as before");
  }
  const cg = getTopic("ai-tools").modules[0];
  Object.assign(q1s, { stage: S.LEARNING, currentTopic: "ai-tools", currentModule: cg, currentSlide: 6 });
  mark = graphCalls.length;
  await bot.sendSlide({ from: q1 }, q1s, cg.slides[6]);
  if (ON) {
    assert.deepStrictEqual(idsOf(lastInteractive(q1)), ["next|chatgpt|6", "menu"], "step before the quiz intro is a plain Next");
    assert.ok(!/Reply \*QUIZ\*|Reply \*MENU\*/.test(allText(q1, mark)), "no typed QUIZ line left beside the Next button");
  }
  mark = graphCalls.length;
  await bot.sendSlide({ from: q1 }, q1s, cg.slides[7]);
  assert.deepStrictEqual(idsOf(lastInteractive(q1)), ["quiz", "menu"], "quiz intro slide keeps its buttons");
  console.log("  ok: quiz slides");

  // ---------- Change 5: buttons on the remaining typed screens (MORE_BUTTONS)
  const kind = MORE ? "interactive" : "text";
  const finishQuiz = async (id, mod, topicId) => {
    const stq = bot.getUserState(id);
    Object.assign(stq, { stage: S.QUIZ, currentTopic: topicId, currentModule: mod,
      currentQuizQuestion: mod.questions.length - 1, quizAnswers: mod.questions.slice(1).map(() => true) });
    const m = graphCalls.length;
    await say(id, "1");
    return m;
  };
  let m0 = await finishQuiz(q1, cg, "ai-tools");                   // first module quiz result
  if (MORE) {
    assert.deepStrictEqual(idsOf(lastInteractive(q1)), ["next_tool", "menu"]);
    assert.ok(!/Reply \*NEXT TOOL\*|Reply \*MENU\*/.test(allText(q1, m0)), "typed lines are gone from the result card");
    await say(q1, "next_tool", "interactive");
    assert.strictEqual(bot.getUserState(q1).currentModule.id, "magicschool", "Next Module button moves to module 2");
    assert.strictEqual(bot.getUserState(q1).stage, S.LEARNING);
  } else {
    assert.ok(/Reply \*NEXT TOOL\*/.test(allText(q1, m0)), "switch off: typed prompt as before");
  }
  const q2 = "555000000006";                                       // last module quiz result
  m0 = await finishQuiz(q2, getTopic("ai-tools").modules[2], "ai-tools");
  if (MORE) assert.deepStrictEqual(idsOf(lastInteractive(q2)), ["done", "menu"]);
  else assert.ok(/Reply \*DONE\*/.test(allText(q2, m0)));

  const dn = "555000000007";                                       // DONE -> name check -> certificate -> feedback -> skip
  Object.assign(bot.getUserState(dn), { stage: S.COMPLETED, currentTopic: "ai-tools", currentModule: getTopic("ai-tools").modules[2] });
  await say(dn, "done", kind);
  if (MORE) assert.deepStrictEqual(idsOf(lastInteractive(dn)), ["yes", "menu"]);
  else assert.match(lastBody(dn), /Reply \*YES\*/);
  mark = graphCalls.length;
  await say(dn, "yes", kind);
  assert.ok(to(dn, mark).some((x) => x.body.type === "document"), "certificate PDF is sent");
  assert.strictEqual(bot.getUserState(dn).stage, S.AWAITING_FEEDBACK);
  const cta = to(dn, mark).find((x) => x.body.type === "interactive" && x.body.interactive.type === "cta_url");
  assert.ok(cta, "feedback link button is still sent");
  if (MORE) {
    assert.ok(!/SKIP|SHARE/.test(cta.body.interactive.body.text), "no typed SKIP or SHARE next to the link");
    assert.deepStrictEqual(idsOf(lastInteractive(dn)), ["skip", "share", "menu"]);
  } else {
    assert.match(cta.body.interactive.body.text, /type \*SKIP\* to skip/i);
  }
  await say(dn, "skip", kind);
  if (COURSE) assert.deepStrictEqual(idsOf(lastInteractive(dn)), ["lesson-planning", "menu"]);
  const sh = "555000000006";                                       // Share button after the certificate
  Object.assign(bot.getUserState(sh), { stage: S.AWAITING_FEEDBACK, currentTopic: "ai-tools" });
  await say(sh, "share", kind);
  assert.strictEqual(bot.getUserState(sh).stage, S.COMPLETED);
  if (MORE) assert.deepStrictEqual(idsOf(lastInteractive(sh)), ["menu"], "after Share there is still a way back to the menu");

  const lo = "555000000008";                                       // below the pass mark
  Object.assign(bot.getUserState(lo), { stage: S.COMPLETED, currentTopic: "ai-tools" });
  await say(lo, "done", kind);
  if (MORE) assert.deepStrictEqual(idsOf(lastInteractive(lo)), ["retake", "menu"]);
  else assert.match(lastBody(lo), /Reply \*RETAKE\*/);

  const pt = "555000000009";                                       // not every module finished
  Object.assign(bot.getUserState(pt), { stage: S.COMPLETED, currentTopic: "ai-tools" });
  await say(pt, "done", kind);
  if (MORE) assert.deepStrictEqual(idsOf(lastInteractive(pt)), ["next_tool", "menu"]);
  else assert.match(lastBody(pt), /Reply \*NEXT TOOL\*/);

  const fc = "555000000021";                                       // certificate fails, then retry works
  Object.assign(bot.getUserState(fc), { stage: S.COMPLETED, currentTopic: "ai-tools", awaitingCertConfirm: true });
  globalThis.__failCert = true;
  await say(fc, "yes", kind);
  globalThis.__failCert = false;
  assert.strictEqual(bot.getUserState(fc).stage, S.COMPLETED, "stays on the certificate step after a failure");
  if (MORE) assert.deepStrictEqual(idsOf(lastInteractive(fc)), ["done", "menu"]);
  else assert.match(lastBody(fc), /reply \*DONE\* to try again/i);
  await say(fc, "done", kind);
  if (MORE) assert.deepStrictEqual(idsOf(lastInteractive(fc)), ["yes", "menu"], "Try Again gets back to the name check");

  const tp = "555000000010";                                       // topic intro: Start Course / Main Menu
  Object.assign(bot.getUserState(tp), { stage: S.MAIN_MENU });
  mark = graphCalls.length;
  await say(tp, "lesson-planning", "interactive");
  if (MORE) {
    assert.deepStrictEqual(idsOf(lastInteractive(tp)), ["start", "menu"]);
    assert.ok(!/Reply with \*1\* to start/.test(allText(tp, mark)), "typed 1 or 2 line is gone");
    await say(tp, "start", "interactive");
    assert.strictEqual(bot.getUserState(tp).stage, S.LEARNING, "Start Course begins the first lesson");
  } else {
    assert.match(lastBody(tp), /Reply with \*1\* to start/);
  }

  const rt = "555000000020";                                       // welcome-back card: Continue / Main Menu
  mark = graphCalls.length;
  await say(rt, "hello temi");
  if (MORE) {
    assert.deepStrictEqual(idsOf(lastInteractive(rt)), ["continue", "menu"]);
    assert.ok(!/Reply CONTINUE/.test(allText(rt, mark)));
    mark = graphCalls.length;
    await say(rt, "continue", "interactive");
    assert.ok(!/expired|recognise/.test(allText(rt, mark)), "Continue button is accepted on the welcome-back card");
    assert.notStrictEqual(bot.getUserState(rt).stage, S.WELCOME);
  } else {
    assert.match(lastBody(rt), /Reply CONTINUE/);
  }

  Object.assign(bot.getUserState(tp), { stage: S.MAIN_MENU });    // old buttons are refused politely
  for (const id of ["skip", "yes", "done", "start", "retake", "share", "next_tool"]) {
    await say(tp, id, "interactive");
    assert.strictEqual(lastBody(tp), "That option has expired, please choose from the latest menu.", `old "${id}" button is refused`);
  }
  console.log(`  ok: more buttons (${MORE ? "on" : "off: typed prompts unchanged"})`);

  console.log(`✅ ALL PASSED  (FAST_PACING=${FAST ? "on" : "off"}, NEXT_BUTTONS=${ON ? "on" : "off"}, NEXT_COURSE_BUTTON=${COURSE ? "on" : "off"}, MORE_BUTTONS=${MORE ? "on" : "off"})`);
  process.exit(0);
})().catch((e) => { console.error("❌ FAILED:", e); process.exit(1); });