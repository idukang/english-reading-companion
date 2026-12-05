/* =========================================================
   v1.9.0：青鸟 Pro —— 离线激活码 / 每日额度 / 功能分层
   ---------------------------------------------------------
   覆盖：
     · 纯 JS 验签（月卡 / 年卡 / 永久、篡改、格式错、过期、计划与日期矛盾）
     · 本机会员状态（激活、持久化、只升不降、过期、清除）
     · 每日额度（累加、跨天重置、Pro 不限）
     · 界面：会员中心、激活流程、升级提示、备份导出
     · 功能分层：外教对话、分步精读、自定义文章、闯关关卡、记忆本
   注意：测试用自己的临时密钥对签码，再把公钥注入 App 的 Pro 模块，
   这样仓库里不需要、也不应该出现正式私钥。
   ========================================================= */

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const h = require("./harness.js");
const proMod = require("../app/src/main/assets/www/pro.js");

const Pro = proMod.Pro;

/* ------------------------- 测试密钥 ------------------------- */

const KEYS = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const OTHER_KEYS = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });

function publicOf(keyPair) {
  const jwk = keyPair.publicKey.export({ format: "jwk" });
  return {
    x: Buffer.from(jwk.x, "base64url").toString("hex"),
    y: Buffer.from(jwk.y, "base64url").toString("hex")
  };
}

const TEST_PUB = publicOf(KEYS);
const OTHER_PUB = publicOf(OTHER_KEYS);

function signCode(payload, keyPair) {
  const sig = crypto.sign("sha256", Buffer.from(payload, "ascii"), {
    key: (keyPair || KEYS).privateKey,
    dsaEncoding: "ieee-p1363"
  });
  return payload + "." + proMod.b64urlEncode(sig);
}

function codeFor(plan, exp, id) {
  return signCode("QNPRO1-" + plan + "-" + exp + "-" + (id || "A1B2C3"));
}

const DAY = { now: new Date(2026, 11, 4, 10, 0, 0) }; // 2026-12-04 本地时间

async function withApp(fn, opts) {
  const app = await h.boot(opts);
  try {
    await fn(app);
  } finally {
    app.win.close();
  }
}

function activeId(win) {
  return JSON.parse(win.localStorage.getItem("erc.profiles")).active;
}

function dataOf(win, key) {
  const raw = win.localStorage.getItem("erc.p." + activeId(win) + "." + key);
  return raw ? JSON.parse(raw) : null;
}

function usageSeed(patch) {
  const day = Pro.todayKey();
  return { "erc.pro.usage": Object.assign({ day: day, chat: 0, step: 0 }, patch || {}) };
}

/* ========================= 1. 验签 ========================= */

test("合法激活码：月卡 / 年卡 / 永久都能验过", function () {
  const monthly = codeFor("1M", "20270103", "111111");
  const yearly = codeFor("1Y", "20271204", "222222");
  const life = codeFor("LIFE", "00000000", "333333");

  const m = Pro.verifyCode(monthly, { publicKey: TEST_PUB, now: DAY.now });
  assert.equal(m.ok, true);
  assert.equal(m.plan, "1M");
  assert.equal(m.exp, "20270103");
  assert.equal(m.id, "111111");

  const y = Pro.verifyCode(yearly, { publicKey: TEST_PUB, now: DAY.now });
  assert.equal(y.ok, true);
  assert.equal(y.planName, "年卡");

  const l = Pro.verifyCode(life, { publicKey: TEST_PUB, now: DAY.now });
  assert.equal(l.ok, true);
  assert.equal(l.planName, "永久");
});

test("篡改激活码：改计划、改到期日、改码号都过不了", function () {
  const code = codeFor("1Y", "20271204", "AABBCC");
  const parts = code.split(".");
  const tampered = [
    "QNPRO1-1M-20271204-AABBCC." + parts[1],
    "QNPRO1-1Y-20991231-AABBCC." + parts[1],
    "QNPRO1-1Y-20271204-000000." + parts[1],
    "QNPRO1-LIFE-00000000-AABBCC." + parts[1]
  ];
  tampered.forEach(function (t) {
    const res = Pro.verifyCode(t, { publicKey: TEST_PUB, now: DAY.now });
    assert.equal(res.ok, false, t);
    assert.equal(res.reason, "signature", t);
  });

  // 改签名里的一个字符
  const sig = parts[1];
  // 改中间一个字符（最后一个 base64url 字符只带填充位，改了可能解码成同一串字节）
  const changed = sig.slice(0, 10) + (sig[10] === "A" ? "B" : "A") + sig.slice(11);
  const bad = Pro.verifyCode(parts[0] + "." + changed, { publicKey: TEST_PUB, now: DAY.now });
  assert.equal(bad.ok, false);
  assert.equal(bad.reason, "signature");
});

test("别人的私钥签的码：签名格式对，但验不过", function () {
  const forged = signCode("QNPRO1-LIFE-00000000-ABCDEF", OTHER_KEYS);
  const res = Pro.verifyCode(forged, { publicKey: TEST_PUB, now: DAY.now });
  assert.equal(res.ok, false);
  assert.equal(res.reason, "signature");
});

test("格式不对：空码、乱码、缺签名、签名长度不对都说清楚原因", function () {
  const cases = [
    "",
    "hello",
    "QNPRO1-1M-20270103-A1B2C3",
    "QNPRO1-1M-20270103-A1B2C3.short",
    "QNPRO1-2M-20270103-A1B2C3." + "A".repeat(86),
    "QNPRO1-1M-2027-01-03-A1B2C3." + "A".repeat(86)
  ];
  cases.forEach(function (c) {
    const res = Pro.verifyCode(c, { publicKey: TEST_PUB, now: DAY.now });
    assert.equal(res.ok, false, JSON.stringify(c));
    assert.equal(res.reason, "format", JSON.stringify(c));
  });
});

test("过期：到期日前一天、当天可用，第二天起失效", function () {
  const code = codeFor("1M", "20261204", "EE0001");
  const before = Pro.verifyCode(code, { publicKey: TEST_PUB, now: new Date(2026, 11, 3, 23, 0, 0) });
  assert.equal(before.ok, true, "到期前一天应该还能用");
  const same = Pro.verifyCode(code, { publicKey: TEST_PUB, now: new Date(2026, 11, 4, 23, 59, 0) });
  assert.equal(same.ok, true, "到期当天应该还能用");
  const after = Pro.verifyCode(code, { publicKey: TEST_PUB, now: new Date(2026, 11, 5, 0, 0, 1) });
  assert.equal(after.ok, false);
  assert.equal(after.reason, "expired");
});

test("计划与到期日矛盾（永久带日期 / 月卡写 00000000）被当成坏码", function () {
  const a = Pro.verifyCode("QNPRO1-LIFE-20271204-A1B2C3." + "A".repeat(86), { publicKey: TEST_PUB });
  assert.equal(a.reason, "inconsistent");
  const b = Pro.verifyCode("QNPRO1-1M-00000000-A1B2C3." + "A".repeat(86), { publicKey: TEST_PUB });
  assert.equal(b.reason, "inconsistent");
});

test("粘贴容错：空格、换行、引号、句号都不影响识别", function () {
  const code = codeFor("1M", "20270103", "444444");
  const messy = "  “" + code.slice(0, 30) + "\n  " + code.slice(30) + "”。  ";
  const res = Pro.verifyCode(messy, { publicKey: TEST_PUB, now: DAY.now });
  assert.equal(res.ok, true);
  assert.equal(res.id, "444444");
});

test("纯 JS SHA-256 与 Node 的结果一致（固定向量）", function () {
  const vectors = [
    ["", "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"],
    ["abc", "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"],
    ["abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq",
      "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1"]
  ];
  vectors.forEach(function (v) {
    assert.equal(proMod.sha256Hex(v[0]), v[1]);
  });
  assert.equal(proMod.sha256Hex("青鸟"), crypto.createHash("sha256").update("青鸟", "utf8").digest("hex"));
});

test("base64url 编解码可以往返，不出现 + / =", function () {
  const buf = crypto.randomBytes(64);
  const txt = proMod.b64urlEncode(new Uint8Array(buf));
  assert.match(txt, /^[A-Za-z0-9_-]+$/);
  assert.deepEqual(Buffer.from(proMod.b64urlDecode(txt)), buf);
});

/* ========================= 2. 本机会员状态 ========================= */

test("激活：验签通过后写进本机，状态显示套餐与到期日", function () {
  Pro._reset();
  const code = codeFor("1Y", "20271204", "ABC123");
  const res = Pro.activate(code, { publicKey: TEST_PUB, now: DAY.now });
  assert.equal(res.ok, true);
  assert.equal(res.plan, "1Y");
  assert.equal(Pro.isPro({ now: DAY.now }), true);

  const st = Pro.state({ now: DAY.now });
  assert.equal(st.pro, true);
  assert.equal(st.planName, "年卡");
  assert.equal(st.expText, "2027-12-04");
  assert.equal(st.id, "ABC123");

  const raw = JSON.parse(localStorageSafe());
  assert.equal(raw.plan, "1Y");
  Pro._reset();
});

function localStorageSafe() {
  // Node 环境没有 localStorage；Pro 的内存存储没有导出读取口，
  // 这里通过 rawStored 读同一份记录
  return JSON.stringify(Pro.rawStored());
}

test("只升不降：已有永久会员时再贴月卡，保留永久", function () {
  Pro._reset();
  Pro.activate(codeFor("LIFE", "00000000", "11FE01"), { publicKey: TEST_PUB, now: DAY.now });
  const res = Pro.activate(codeFor("1M", "20270103", "0A0001"), { publicKey: TEST_PUB, now: DAY.now });
  assert.equal(res.ok, true);
  assert.equal(res.reason, "kept");
  assert.equal(Pro.state({ now: DAY.now }).plan, "LIFE");
  assert.equal(Pro.state({ now: DAY.now }).id, "11FE01");
  Pro._reset();
});

test("月卡会员再贴年卡：升级成功", function () {
  Pro._reset();
  Pro.activate(codeFor("1M", "20270103", "0A0001"), { publicKey: TEST_PUB, now: DAY.now });
  const res = Pro.activate(codeFor("1Y", "20271204", "1EA001"), { publicKey: TEST_PUB, now: DAY.now });
  assert.equal(res.ok, true);
  assert.equal(res.reason, "ok");
  assert.equal(Pro.state({ now: DAY.now }).plan, "1Y");
  Pro._reset();
});

test("过期的本机记录：不再算 Pro，但状态里告诉用户已过期", function () {
  Pro._reset();
  Pro.save({ code: "x", plan: "1M", exp: "20200101", id: "OLD001", activatedAt: 1 });
  assert.equal(Pro.isPro({ now: DAY.now }), false);
  const st = Pro.state({ now: DAY.now });
  assert.equal(st.pro, false);
  assert.equal(st.expired, true);
  assert.equal(st.expiredText, "2020-01-01");
  Pro._reset();
});

test("清除会员：回到免费版", function () {
  Pro._reset();
  Pro.activate(codeFor("LIFE", "00000000", "11FE01"), { publicKey: TEST_PUB, now: DAY.now });
  assert.equal(Pro.isPro({ now: DAY.now }), true);
  Pro.clear();
  assert.equal(Pro.isPro({ now: DAY.now }), false);
});

test("坏码不写入：验签失败时本机保持免费", function () {
  Pro._reset();
  const res = Pro.activate("QNPRO1-1M-20270103-A1B2C3." + "A".repeat(86), { publicKey: TEST_PUB, now: DAY.now });
  assert.equal(res.ok, false);
  assert.equal(Pro.isPro({ now: DAY.now }), false);
});

/* ========================= 3. 每日额度 ========================= */

test("每日额度：5 轮对话用完后拦下第 6 轮", function () {
  Pro._reset();
  for (let i = 0; i < 5; i++) {
    const r = Pro.gate("chat", { now: DAY.now });
    assert.equal(r.ok, true, "第 " + (i + 1) + " 轮应该放行");
    assert.equal(r.left, 4 - i);
  }
  const sixth = Pro.gate("chat", { now: DAY.now });
  assert.equal(sixth.ok, false);
  assert.equal(sixth.used, 5);
  assert.equal(sixth.limit, 5);
  assert.equal(Pro.left("chat", { now: DAY.now }), 0);
  Pro._reset();
});

test("跨天重置：第二天额度回到满格", function () {
  Pro._reset();
  for (let i = 0; i < 5; i++) Pro.gate("chat", { now: DAY.now });
  assert.equal(Pro.left("chat", { now: DAY.now }), 0);
  const nextDay = new Date(2026, 11, 5, 0, 5, 0);
  assert.equal(Pro.left("chat", { now: nextDay }), 5);
  assert.equal(Pro.gate("chat", { now: nextDay }).ok, true);
  Pro._reset();
});

test("分步精读每天 2 次；Pro 会员不限且不记次数", function () {
  Pro._reset();
  assert.equal(Pro.gate("step", { now: DAY.now }).ok, true);
  assert.equal(Pro.gate("step", { now: DAY.now }).ok, true);
  assert.equal(Pro.gate("step", { now: DAY.now }).ok, false);

  Pro.activate(codeFor("LIFE", "00000000", "11FE01"), { publicKey: TEST_PUB, now: DAY.now });
  for (let i = 0; i < 10; i++) {
    const r = Pro.gate("step", { now: DAY.now });
    assert.equal(r.ok, true);
    assert.equal(r.pro, true);
  }
  assert.equal(Pro.left("step", { now: DAY.now }), Infinity);
  Pro._reset();
});

/* ========================= 4. 界面：会员中心与激活 ========================= */

test("会员中心：免费版显示额度、权益对比和激活入口", async function () {
  await withApp(async function ({ win, doc }) {
    h.clickSel(win, "#btnPro");
    assert.ok(doc.getElementById("view-pro").classList.contains("active"));
    assert.ok(doc.getElementById("btnBack").classList.contains("hidden") === false, "会员中心应有返回键");
    const body = doc.getElementById("proBody").textContent;
    assert.match(body, /免费版/);
    assert.match(body, /权益对比/);
    assert.match(body, /兑换激活码/);
    assert.match(body, /怎么获得激活码/);
    assert.match(body, /每天 5 轮/);
    assert.ok(doc.getElementById("proCodeInput"), "应有激活码输入框");
    assert.equal(doc.getElementById("btnPro").textContent, "PRO");
  });
});

test("输入坏码：给出人能看懂的失败原因，不写入会员", async function () {
  await withApp(async function ({ win, doc }) {
    h.clickSel(win, "#btnPro");
    h.type(win, "#proCodeInput", "QNPRO1-1M-20270103-A1B2C3." + "A".repeat(86));
    h.clickSel(win, "#proActivateBtn");
    assert.match(doc.getElementById("proActivateMsg").textContent, /没有通过校验|格式不对/);
    assert.equal(win.localStorage.getItem("erc.pro.v1"), null);
  });
});

test("输入有效码：立刻变成 Pro，徽章、状态卡和本机记录都跟上", async function () {
  await withApp(async function ({ win, doc }) {
    win.Pro.publicKey = TEST_PUB;
    const code = codeFor("1Y", "20271204", "000001");
    h.clickSel(win, "#btnPro");
    h.type(win, "#proCodeInput", code);
    h.clickSel(win, "#proActivateBtn");

    assert.match(doc.getElementById("proBody").textContent, /已激活/);
    assert.match(doc.getElementById("proBody").textContent, /2027-12-04/);
    assert.equal(doc.getElementById("btnPro").textContent, "👑 PRO");
    assert.ok(doc.getElementById("btnPro").classList.contains("on"));

    const saved = JSON.parse(win.localStorage.getItem("erc.pro.v1"));
    assert.equal(saved.plan, "1Y");
    assert.equal(saved.exp, "20271204");
    assert.equal(saved.id, "000001");
  });
});

test("会员状态持久化：重启 App 仍是 Pro", async function () {
  let saved;
  await withApp(async function ({ win }) {
    win.Pro.publicKey = TEST_PUB;
    h.clickSel(win, "#btnPro");
    h.type(win, "#proCodeInput", codeFor("LIFE", "00000000", "5A0E01"));
    h.clickSel(win, "#proActivateBtn");
    saved = win.localStorage.getItem("erc.pro.v1");
    assert.ok(saved);
  });

  await withApp(async function ({ win, doc }) {
    assert.equal(win.Pro.isPro(), true);
    assert.match(doc.getElementById("proCardHint").textContent, /已激活/);
    h.clickSel(win, "#btnPro");
    assert.match(doc.getElementById("proBody").textContent, /永久有效/);
  }, { storage: { "erc.pro.v1": saved } });
});

test("从书库进会员中心，返回回到书库", async function () {
  await withApp(async function ({ win, doc }) {
    h.clickSel(win, "#btnPro");
    assert.ok(doc.getElementById("view-pro").classList.contains("active"));
    h.clickSel(win, "#btnBack");
    assert.ok(doc.getElementById("view-library").classList.contains("active"));
  });
});

/* ========================= 5. 功能分层 ========================= */

test("外教对话：免费版每天 5 轮，第 6 轮弹出 Pro 提示且不发出", async function () {
  await withApp(async function ({ win, doc }) {
    h.clickSel(win, '[data-tab="conv"]');
    h.click(win, doc.querySelector('#scenarioList [data-act="open-scenario"]'));
    assert.match(doc.getElementById("chatQuota").textContent, /剩 5 轮/);

    const bubbles = function () { return doc.querySelectorAll("#chatStream .bubble.me").length; };
    for (let i = 0; i < 5; i++) {
      h.type(win, "#chatText", "um");
      h.clickSel(win, "#btnSend");
    }
    assert.equal(bubbles(), 5, "前 5 轮都应发出");
    assert.match(doc.getElementById("chatQuota").textContent, /已用完/);

    h.type(win, "#chatText", "one more");
    h.clickSel(win, "#btnSend");
    assert.equal(bubbles(), 5, "第 6 轮不应发出");
    assert.ok(!doc.getElementById("proMask").classList.contains("hidden"), "应弹出升级提示");
    assert.match(doc.getElementById("proWhyTitle").textContent, /5 轮/);
    assert.equal(doc.getElementById("chatText").value, "one more", "输入内容要保留，别让人白打");
  });
});

test("外教对话：Pro 会员连发 8 轮也不拦", async function () {
  await withApp(async function ({ win, doc }) {
    h.clickSel(win, '[data-tab="conv"]');
    h.click(win, doc.querySelector('#scenarioList [data-act="open-scenario"]'));
    for (let i = 0; i < 8; i++) {
      h.type(win, "#chatText", "um");
      h.clickSel(win, "#btnSend");
    }
    assert.equal(doc.querySelectorAll("#chatStream .bubble.me").length, 8);
    assert.ok(doc.getElementById("proMask").classList.contains("hidden"));
  }, { storage: h.proStorage() });
});

test("分步精读：免费版第 3 次被拦，Pro 不受限", async function () {
  await withApp(async function ({ win, doc }) {
    h.clickSel(win, '[data-act="open-passage"][data-id="k1"]');
    for (let i = 0; i < 2; i++) {
      h.clickSel(win, "#btnStepRead");
      assert.ok(!doc.getElementById("stepMask").classList.contains("hidden"));
      h.clickSel(win, "#stepClose");
    }
    h.clickSel(win, "#btnStepRead");
    assert.ok(doc.getElementById("stepMask").classList.contains("hidden"), "第 3 次不应打开精读");
    assert.ok(!doc.getElementById("proMask").classList.contains("hidden"));
    assert.match(doc.getElementById("proWhyTitle").textContent, /分步精读/);
  });
});

test("分步精读：Pro 会员连开 5 次都正常", async function () {
  await withApp(async function ({ win, doc }) {
    h.clickSel(win, '[data-act="open-passage"][data-id="k1"]');
    for (let i = 0; i < 5; i++) {
      h.clickSel(win, "#btnStepRead");
      assert.ok(!doc.getElementById("stepMask").classList.contains("hidden"));
      h.clickSel(win, "#stepClose");
    }
  }, { storage: h.proStorage() });
});

test("自定义文章：免费版最多 2 篇，第 3 篇被拦；Pro 可以继续加", async function () {
  await withApp(async function ({ win, doc }) {
    const add = function (title) {
      h.clickSel(win, '[data-tab="library"]');
      h.clickSel(win, "#btnCustomOpen");
      h.type(win, "#cTitle", title);
      h.type(win, "#cText", "This is my first sentence. And here is the second one! Is it three now?");
      h.clickSel(win, "#cSave");
    };
    add("One");
    add("Two");
    assert.equal(dataOf(win, "custom").length, 2);
    assert.match(doc.getElementById("customQuota").textContent, /2 \/ 2|当前 2 篇/);

    add("Three");
    assert.equal(dataOf(win, "custom").length, 2, "第 3 篇不应写入");
    assert.ok(!doc.getElementById("proMask").classList.contains("hidden"));
    assert.match(doc.getElementById("proWhyTitle").textContent, /2 篇/);
  });
});

test("自定义文章：Pro 会员加第 3、第 4 篇都行", async function () {
  await withApp(async function ({ win, doc }) {
    const add = function (title) {
      h.clickSel(win, '[data-tab="library"]');
      h.clickSel(win, "#btnCustomOpen");
      h.type(win, "#cTitle", title);
      h.type(win, "#cText", "This is my first sentence. And here is the second one!");
      h.clickSel(win, "#cSave");
    };
    add("One");
    add("Two");
    add("Three");
    add("Four");
    assert.equal(dataOf(win, "custom").length, 4);
    assert.match(doc.getElementById("customQuota").textContent, /不限/);
  }, { storage: h.proStorage() });
});

test("句型闯关：免费版第 2、3 关显示 Pro 专享，点了不开局", async function () {
  await withApp(async function ({ win, doc }) {
    h.clickSel(win, '[data-tab="pattern"]');
    const cards = Array.from(doc.querySelectorAll("#pzLevels .pz-level"));
    assert.equal(cards[0].classList.contains("is-locked"), false, "第 1 关免费");
    assert.equal(cards[1].classList.contains("is-pro"), true, "第 2 关应是 Pro 关");
    assert.match(cards[1].textContent, /Pro 专享/);
    assert.match(cards[2].textContent, /Pro 专享/);

    h.click(win, cards[1]);
    assert.equal(doc.getElementById("pzPlay").classList.contains("hidden"), true);
    assert.ok(!doc.getElementById("proMask").classList.contains("hidden"));

    // 第 1 关照常能玩
    h.click(win, cards[0]);
    assert.equal(doc.getElementById("pzPlay").classList.contains("hidden"), false);
  });
});

test("句型闯关：Pro 会员看到的是原来的「先完成上一关」", async function () {
  await withApp(async function ({ win, doc }) {
    h.clickSel(win, '[data-tab="pattern"]');
    const cards = Array.from(doc.querySelectorAll("#pzLevels .pz-level"));
    assert.equal(cards[1].classList.contains("is-pro"), false);
    assert.match(cards[1].textContent, /先完成上一关/);
  }, { storage: h.proStorage() });
});

test("记忆本：免费版显示 Pro 锁定卡，输入行收起", async function () {
  await withApp(async function ({ win, doc }) {
    h.clickSel(win, '[data-tab="settings"]');
    assert.ok(!doc.getElementById("memoryLock").classList.contains("hidden"));
    assert.ok(doc.getElementById("memTypeSeg").classList.contains("hidden"));
    assert.ok(doc.getElementById("btnMemClear").classList.contains("hidden"));
    assert.equal(doc.querySelector(".mem-add-row").classList.contains("hidden"), true);

    h.click(win, doc.querySelector('[data-act="upsell-memory"]'));
    assert.ok(!doc.getElementById("proMask").classList.contains("hidden"));
    assert.match(doc.getElementById("proWhyTitle").textContent, /记忆小本本/);
  });
});

test("记忆本：Pro 会员能看到并管理记忆", async function () {
  const seed = h.proStorage({
    "erc.p.pM.memory": [{ id: "m1", type: "weak", text: "第三人称单数", src: "auto", ts: 1 }]
  });
  seed["erc.profiles"] = { active: "pM", list: [{ id: "pM", name: "M", emoji: "🧸", tier: "kids", speed: 1, voice: "neural", created: 1 }] };
  await withApp(async function ({ win, doc }) {
    h.clickSel(win, '[data-tab="settings"]');
    assert.ok(doc.getElementById("memoryLock").classList.contains("hidden"));
    assert.match(doc.getElementById("memoryList").textContent, /第三人称单数/);
    h.type(win, "#memInput", "篮球");
    h.clickSel(win, "#btnMemAdd");
    assert.match(doc.getElementById("memoryList").textContent, /篮球/);
  }, { storage: seed });
});

/* ========================= 6. 备份导出 ========================= */

test("备份导出：免费版点了只会看到 Pro 提示", async function () {
  await withApp(async function ({ win, doc }) {
    h.clickSel(win, "#btnPro");
    assert.match(doc.getElementById("proExportBtn").textContent, /Pro 专享/);
    h.clickSel(win, "#proExportBtn");
    assert.ok(!doc.getElementById("proMask").classList.contains("hidden"));
    assert.ok(doc.getElementById("backupMask").classList.contains("hidden"));
  });
});

test("备份导出：Pro 会员拿到含学习档案的 JSON", async function () {
  await withApp(async function ({ win, doc }) {
    // 先读一篇、收一个生词，让备份里有内容
    h.clickSel(win, '[data-act="open-passage"][data-id="k1"]');
    h.click(win, doc.querySelector('#sentences .sent[data-idx="0"] .w'));
    h.clickSel(win, "#wAdd");
    h.clickSel(win, "#wClose");

    h.clickSel(win, "#btnPro");
    assert.match(doc.getElementById("proExportBtn").textContent, /导出/);
    h.clickSel(win, "#proExportBtn");
    assert.ok(!doc.getElementById("backupMask").classList.contains("hidden"));

    const json = JSON.parse(doc.getElementById("backupText").value);
    assert.equal(json.app, "青鸟 · 英语陪读");
    assert.equal(json.kind, "qingniao-backup");
    assert.ok(json.keys["erc.profiles"], "应包含学习档案");
    const pdata = json.keys["erc.p." + activeId(win) + ".read"];
    assert.deepEqual(pdata, ["k1"]);
    assert.equal(json.keys["erc.pro.v1"], undefined, "备份里不放激活码");
    assert.match(doc.getElementById("backupMeta").textContent, /学习档案/);
  }, { storage: h.proStorage() });
});

test("会员中心里的额度数字跟着实际使用变", async function () {
  await withApp(async function ({ win, doc }) {
    h.clickSel(win, '[data-tab="conv"]');
    h.click(win, doc.querySelector('#scenarioList [data-act="open-scenario"]'));
    h.type(win, "#chatText", "um");
    h.clickSel(win, "#btnSend");
    h.clickSel(win, "#btnPro");
    assert.match(doc.getElementById("proBody").textContent, /今天剩 4 \/ 5 轮/);
  }, { storage: usageSeed() });
});

test("额度是设备级的：换学习档案不会刷新次数", async function () {
  const seed = usageSeed({ chat: 5 });
  seed["erc.profiles"] = {
    active: "pA",
    list: [
      { id: "pA", name: "A", emoji: "🧸", tier: "kids", speed: 1, voice: "neural", created: 1 },
      { id: "pB", name: "B", emoji: "🎒", tier: "teen", speed: 1, voice: "neural", created: 2 }
    ]
  };
  await withApp(async function ({ win, doc }) {
    assert.equal(win.Pro.left("chat"), 0);
    h.clickSel(win, '[data-tab="library"]');
    h.clickSel(win, '[data-act="profile-switch"][data-id="pB"]');
    assert.equal(win.Pro.left("chat"), 0, "换档案不应重置额度");
  }, { storage: seed });
});

test("免费版的核心阅读不受影响：打开文章、点句子照常", async function () {
  await withApp(async function ({ win, doc, calls }) {
    h.clickSel(win, '[data-act="open-passage"][data-id="k1"]');
    assert.ok(doc.getElementById("view-reader").classList.contains("active"));
    h.clickSel(win, '#sentences .sent[data-idx="1"] .en');
    assert.equal(calls.speak.length, 1);
    assert.ok(doc.getElementById("stepMask").classList.contains("hidden"));
    assert.ok(doc.getElementById("proMask").classList.contains("hidden"));
  });
});
