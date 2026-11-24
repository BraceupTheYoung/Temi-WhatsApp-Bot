// Tests for the four Témí changes. Mocked WhatsApp (no network, no real token).
// Run ONE of these (each line turns the switches on or off for that run):
//   node test-new-changes.js                                   (switches OFF: proves nothing changed)
//   NEXT_BUTTONS=on FAST_PACING=on NEXT_COURSE_BUTTON=on node test-new-changes.js   (switches ON)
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
fs.writeFileSync(path.join(sandbox, "users_db.json"), JSON.stringify({
  "555000000001": mkUser("Next Tester"),
  "555000000002": mkUser("Course Tester"),
  "555000000003": { ...mkUser("All Done"), certificateRequests: [
    { name: "All Done", topicId: "ai-tools" }, { name: "All Done", topicId: "lesson-planning" } ] },
  "555000000004": mkUser("Cert Tester"),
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

const bot = require(path.resolve(__dirname, "teacher-bot.js"));
Math.random = () => 0; // pauses always at their minimum (human 500ms, chunk 1200ms)

const ON = process.env.NEXT_BUTTONS === "on";
const FAST = process.env.FAST_PACING === "on";
const COURSE = process.env.NEXT_COURSE_BUTTON === "on";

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
    assert.match(lastBody(u), /Tap \*Next\* when you are ready\./);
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
    assert.strictEqual(lastInteractive(d).type, "cta_url");
    assert.strictEqual(lastInteractive(d).action.parameters.url, "https://example.org/courses");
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

  console.log(`✅ ALL PASSED  (FAST_PACING=${FAST ? "on" : "off"}, NEXT_BUTTONS=${ON ? "on" : "off"}, NEXT_COURSE_BUTTON=${COURSE ? "on" : "off"})`);
  process.exit(0);
})().catch((e) => { console.error("❌ FAILED:", e); process.exit(1); });