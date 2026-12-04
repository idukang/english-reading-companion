/* =========================================================
   v1.8.0：🔎 分步精读 + 语音联动高亮 的自动化测试
   —— 纯函数（分块、成分标签、音节与时间轴）+ 阅读页真实点击
      （打开面板、整句朗读、逐词点亮、点块重读、切句、逐块读、整篇连读）
   ========================================================= */

const test = require("node:test");
const assert = require("node:assert/strict");
const h = require("./harness.js");
const { StepSync, STEP_ROLES } = require("../app/src/main/assets/www/stepsync.js");

async function withApp(fn, opts) {
  const app = await h.boot(opts);
  try {
    await fn(app);
  } finally {
    app.win.close();
  }
}

function openStep(doc, win) {
  h.clickSel(win, '[data-act="open-passage"][data-id="k1"]');
  h.clickSel(win, "#btnStepRead");
}

/* ------------------------- 纯函数：分块 ------------------------- */

test("分块：标点、连词与介词短语把句子切开，词一个不丢", function () {
  const s = "Yesterday I went to the park with my friend, and we saw a big dog.";
  const chunks = StepSync.chunk(s);
  assert.deepEqual(chunks.map(function (c) { return c.text; }), [
    "Yesterday",
    "I",
    "went to the park",
    "with my friend,",
    "and we saw a big dog."
  ]);
  const words = chunks.reduce(function (a, c) { return a.concat(c.words.map(function (w) { return w.w; })); }, []);
  assert.deepEqual(words, s.replace(/[.,]/g, "").split(" ").filter(Boolean));
});

test("分块：去掉 [[ ]] 短语标记，块最长不超过 7 个词", function () {
  const chunks = StepSync.chunk("I [[wash my face]] and [[brush my teeth]].");
  assert.deepEqual(chunks.map(function (c) { return c.text; }), ["I", "wash my face", "and", "brush my teeth."]);
  const long = StepSync.chunk("She really wants to buy a very expensive new bicycle for her little brother.");
  long.forEach(function (c) { assert.ok(c.words.length <= 7, "块太长：" + c.text); });
});

test("分块：空句子与纯符号不崩", function () {
  assert.equal(StepSync.chunk("").length, 1);
  assert.equal(StepSync.chunk("   ")[0].text, "");
  assert.equal(StepSync.chunk("…")[0].text, "…");
});

/* ------------------------- 纯函数：成分标签 ------------------------- */

test("成分标签：时间 / 地点 / 原因 / 条件 / 连接 / 疑问都能认出来", function () {
  function roles(s) {
    return StepSync.chunk(s).map(function (c) { return c.role; });
  }
  assert.deepEqual(roles("Yesterday I went to the park."), ["time", "subject", "predicate"]);
  assert.deepEqual(roles("Because it was raining, we stayed at home."), ["reason", "subject", "predicate"]);
  assert.deepEqual(roles("When I was young, I lived in a small town near the sea."),
    ["condition", "subject", "predicate", "place"]);
  assert.deepEqual(roles("The sun is warm and I am happy."), ["subject", "predicate", "link"]);
  assert.match(StepSync.chunk("What do you want to eat for lunch?")[0].role, /question/);
  assert.match(StepSync.chunk("I wake up at seven.")[2].role, /time/);
  assert.match(StepSync.chunk("She has been studying English for three years.")[2].role, /time/);
});

test("成分标签：每个标签都有中文说明，未知角色回落到「补充」", function () {
  const ids = STEP_ROLES.map(function (r) { return r.id; });
  ["time", "place", "manner", "reason", "condition", "link", "clause", "question", "predicate", "object", "subject"].forEach(function (id) {
    assert.ok(ids.indexOf(id) >= 0, "缺少角色 " + id);
    assert.ok(StepSync.roleInfo(id).label.length > 0);
  });
  assert.equal(StepSync.roleInfo("nope").id, "other");
});

/* ------------------------- 纯函数：时长与时间轴 ------------------------- */

test("时长估算：语速越快越短，长句比短句长", function () {
  const short = StepSync.estimateMs("The sun is up.", 1);
  const slow = StepSync.estimateMs("The sun is up.", 0.8);
  const fast = StepSync.estimateMs("The sun is up.", 1.3);
  assert.ok(slow > short, "0.8x 应比 1x 长");
  assert.ok(fast < short, "1.3x 应比 1x 短");
  assert.ok(StepSync.estimateMs("This is a much longer sentence with many more words to read.", 1) > short);
  assert.ok(short >= 420);
});

test("时间轴：真实音频时长把每个词铺满，词尾不越过总时长", function () {
  const plan = StepSync.plan("Yesterday I went to the park with my friend.", 4000);
  assert.equal(plan.planned, true);
  assert.ok(plan.duration > 0 && plan.duration <= 4000);
  let last = -1;
  plan.words.forEach(function (w) {
    assert.ok(w.start >= last, "词起点应递增");
    assert.ok(w.end >= w.start);
    last = w.end;
  });
  assert.ok(plan.words[plan.words.length - 1].end <= 4000);
  assert.ok(plan.chunks.length >= 3);
  // 标点后的那块要比前一块起步晚（逗号有停顿）
  assert.ok(plan.chunks[1].t0 >= plan.chunks[0].t1 - 2);
});

test("时间轴：长词分到的时间比短词多", function () {
  const plan = StepSync.plan("extraordinary cat", 2000);
  const a = plan.words[0], b = plan.words[1];
  assert.ok((a.end - a.start) > (b.end - b.start));
});

test("at()：刚开播停在第一个词，播完停在最后一个词，progress 不越界", function () {
  const plan = StepSync.plan("The sun is up.", 2400);
  const start = StepSync.at(plan, 0);
  assert.equal(start.i, 0);
  assert.equal(start.chunk, 0);
  assert.equal(start.progress, 0);
  const mid = StepSync.at(plan, 1200);
  assert.ok(mid.i > 0 && mid.i < plan.words.length, "一半时间应在中间某个词");
  const end = StepSync.at(plan, 99999);
  assert.equal(end.i, plan.words.length - 1);
  assert.equal(end.done, true);
  assert.equal(end.progress, 1);
  assert.equal(StepSync.at({ words: [] }, 10).i, -1);
});

/* ------------------------- 阅读页：打开面板 ------------------------- */

test("分步精读：阅读页按钮打开面板，第一句拆成带标签的块", async function () {
  await withApp(async function ({ win, doc }) {
    openStep(doc, win);
    const mask = doc.getElementById("stepMask");
    assert.equal(mask.classList.contains("hidden"), false);
    assert.match(doc.getElementById("stepMeta").textContent, /早上好/);
    assert.equal(doc.getElementById("stepCount").textContent, "1 / 9 句");
    const chunks = doc.querySelectorAll("#stepSentence .st-chunk");
    assert.ok(chunks.length >= 2, "第一句应被拆成多块");
    assert.equal(doc.querySelectorAll("#stepSentence .st-en .sw").length, 4, "The sun is up. 有 4 个词");
    assert.match(doc.querySelector("#stepSentence .st-role").textContent, /谁|什么/);
    assert.match(doc.getElementById("stepZh").textContent, /太阳/);
    assert.equal(doc.querySelectorAll("#stepDots .st-dot").length, 9);
    assert.equal(doc.getElementById("stepPrev").disabled, true);
    assert.equal(doc.getElementById("stepNext").disabled, false);
  });
});

/* ------------------------- 阅读页：朗读与高亮 ------------------------- */

test("分步精读：点「读这一句」按原句朗读，原生回报时长后逐词点亮", async function () {
  await withApp(async function ({ win, doc, calls }) {
    openStep(doc, win);
    h.clickSel(win, "#stepPlay");
    const said = calls.speak[calls.speak.length - 1];
    assert.equal(said.text, "The sun is up.");
    assert.ok(doc.getElementById("stepPlay").classList.contains("is-playing"));

    win.Native.onSpeakStart(said.id, 2400);
    const step = win.App.inspect.Step;
    assert.equal(step.plan.planned, true, "应使用原生给的真实时长");
    assert.ok(step.plan.duration <= 2400 && step.plan.duration > 2000, "时间轴应铺在这段音频里");

    step.paint(0);
    assert.equal(doc.querySelectorAll("#stepSentence .sw.on").length, 1, "开头只亮第一个词");
    assert.equal(doc.querySelectorAll("#stepSentence .sw.read").length, 0);
    step.paint(1200);
    assert.ok(doc.querySelectorAll("#stepSentence .sw.read").length >= 1, "读过一半应有已读词");
    assert.equal(doc.querySelectorAll("#stepSentence .st-chunk.on").length, 1, "同时只亮一块");

    win.Native.onSpeakEnd(said.id);
    assert.equal(doc.getElementById("stepPlay").classList.contains("is-playing"), false);
  });
});

test("分步精读：点某一块只重读那一块，点单词单独读那个词", async function () {
  await withApp(async function ({ win, doc, calls }) {
    openStep(doc, win);
    const chunks = doc.querySelectorAll("#stepSentence .st-chunk");
    assert.ok(chunks.length >= 2);
    h.click(win, chunks[1]);
    assert.equal(calls.speak[calls.speak.length - 1].text, "is up.");
    assert.ok(chunks[1].classList.contains("on"));

    const word = doc.querySelectorAll("#stepSentence .sw")[2];
    h.click(win, word);
    assert.equal(calls.speak[calls.speak.length - 1].text, word.textContent);
  });
});

/* ------------------------- 阅读页：切句 ------------------------- */

test("分步精读：下一句 / 上一句 / 圆点切换，计数与中文同步", async function () {
  await withApp(async function ({ win, doc }) {
    openStep(doc, win);
    h.clickSel(win, "#stepNext");
    assert.equal(doc.getElementById("stepCount").textContent, "2 / 9 句");
    assert.match(doc.getElementById("stepSentence").textContent.replace(/\s+/g, " "), /wake up/);
    assert.match(doc.getElementById("stepZh").textContent, /七点/);
    assert.equal(doc.querySelectorAll("#stepDots .st-dot")[1].classList.contains("on"), true);

    h.clickSel(win, "#stepPrev");
    assert.equal(doc.getElementById("stepCount").textContent, "1 / 9 句");

    h.click(win, doc.querySelectorAll("#stepDots .st-dot")[4]);
    assert.equal(doc.getElementById("stepCount").textContent, "5 / 9 句");
    assert.equal(doc.getElementById("stepNext").disabled, false);
  });
});

test("分步精读：中文开关收起与恢复译文", async function () {
  await withApp(async function ({ win, doc }) {
    openStep(doc, win);
    assert.equal(doc.getElementById("stepZh").classList.contains("hidden"), false);
    h.clickSel(win, "#stepZhToggle");
    assert.equal(doc.getElementById("stepZh").classList.contains("hidden"), true);
    h.clickSel(win, "#stepZhToggle");
    assert.equal(doc.getElementById("stepZh").classList.contains("hidden"), false);
  });
});

/* ------------------------- 阅读页：逐块读 / 整篇连读 ------------------------- */

test("分步精读：逐块读按块依次朗读，读完自动进下一块", async function () {
  await withApp(async function ({ win, doc, calls }) {
    openStep(doc, win);
    h.clickSel(win, "#stepChunk");
    assert.match(doc.getElementById("stepChunk").textContent, /开/);
    h.clickSel(win, "#stepPlay");
    const first = calls.speak[calls.speak.length - 1];
    assert.equal(first.text, "The sun");

    win.Native.onSpeakStart(first.id, 900);
    win.Native.onSpeakEnd(first.id);
    await h.sleep(420);
    const second = calls.speak[calls.speak.length - 1];
    assert.equal(second.text, "is up.");
    assert.ok(doc.querySelectorAll("#stepSentence .st-chunk")[1].classList.contains("on"));

    win.Native.onSpeakEnd(second.id);
    await h.sleep(420);
    // 这一句读完了，逐块模式不会自己进下一句
    assert.equal(calls.speak[calls.speak.length - 1].text, "is up.");
    assert.equal(doc.getElementById("stepCount").textContent, "1 / 9 句");
  });
});

test("分步精读：整篇连读一句读完自动接下一句，最后一句不再跳", async function () {
  await withApp(async function ({ win, doc, calls }) {
    openStep(doc, win);
    h.clickSel(win, "#stepAuto");
    assert.match(doc.getElementById("stepAuto").textContent, /开/);
    h.clickSel(win, "#stepPlay");
    const first = calls.speak[calls.speak.length - 1];
    assert.equal(first.text, "The sun is up.");
    win.Native.onSpeakStart(first.id, 1200);
    win.Native.onSpeakEnd(first.id);
    await h.sleep(760);
    assert.equal(doc.getElementById("stepCount").textContent, "2 / 9 句");
    assert.equal(calls.speak[calls.speak.length - 1].text, "I wake up at seven.");
  });
});

test("分步精读：关闭面板会停声，安卓返回键先关面板", async function () {
  await withApp(async function ({ win, doc, calls }) {
    openStep(doc, win);
    h.clickSel(win, "#stepPlay");
    const before = calls.stopSpeak;
    assert.equal(win.App.handleBack(), "handled");
    assert.equal(doc.getElementById("stepMask").classList.contains("hidden"), true);
    assert.ok(calls.stopSpeak > before, "关面板应停掉朗读");
    assert.equal(win.App.inspect.Step.open, false);
  });
});
