/* =========================================================
   分步精读 + 语音联动高亮（纯函数）
   -----------------------------------------------------------
   参考 wy51ai/edulab（Apache-2.0）的两个设计：
     · edu-math-book/template/scene.js 的「一步一步」讲解：把一段内容
       切成若干步，用进度点、上一步 / 下一步推进，一步只看一件事；
     · edu-math-video/lesson/engine/player.js 的「时间轴 → 卡拉 OK 高亮」：
       每个词带起止时间，播到哪儿亮到哪儿。

   这里把这两点重写成英语阅读用的版本（句子切块、成分提示、按音节
   估算时长全部自研，没有搬运上游代码）：
     · 一句话按标点 / 连词 / 介词短语切成 1–6 个「块」，每块标一个
       “这块在说什么”（谁 / 做什么 / 什么时候 / 在哪里 / 为什么 ……）；
     · 朗读时按真实音频时长把每个词排到时间轴上，播放中逐词点亮，
       点任意一块或任意一个词就从那里重读。
   本文件不碰 DOM、不联网、不读存储，方便自动化测试。
   ========================================================= */

const STEP_ROLES = [
  { id: "time", label: "什么时候", short: "时间", emoji: "🕒" },
  { id: "place", label: "在哪里", short: "地点", emoji: "📍" },
  { id: "manner", label: "怎么做", short: "方式", emoji: "🛠️" },
  { id: "reason", label: "为什么", short: "原因", emoji: "💡" },
  { id: "condition", label: "什么情况下", short: "条件", emoji: "🔀" },
  { id: "link", label: "把两句连起来", short: "连接", emoji: "🔗" },
  { id: "clause", label: "补充说明", short: "从句", emoji: "🧩" },
  { id: "question", label: "在问什么", short: "疑问", emoji: "❓" },
  { id: "predicate", label: "做什么 / 怎么样", short: "动作", emoji: "🏃" },
  { id: "object", label: "对谁 / 什么", short: "对象", emoji: "🎯" },
  { id: "subject", label: "谁 / 什么", short: "主角", emoji: "🙋" },
  { id: "other", label: "接着说", short: "补充", emoji: "➕" }
];

/* 会开启一个新块的小词 */
const STEP_LINK_WORDS = {
  and: 1, but: 1, or: 1, so: 1, then: 1, yet: 1, nor: 1, plus: 1,
  however: 1, also: 1, besides: 1, instead: 1, anyway: 1, finally: 1,
  although: 1, though: 1, while: 1, whereas: 1
};
const STEP_REASON_WORDS = { because: 1, since: 1 };
const STEP_CONDITION_WORDS = { if: 1, unless: 1, when: 1, whenever: 1, whether: 1, once: 1, until: 1, before: 1, after: 1 };
const STEP_RELATIVE_WORDS = { who: 1, whom: 1, whose: 1, which: 1, that: 1, where: 1 };
const STEP_PLACE_PREPS = {
  in: 1, on: 1, at: 1, near: 1, behind: 1, beside: 1, between: 1, among: 1,
  under: 1, over: 1, above: 1, below: 1, inside: 1, outside: 1, around: 1,
  through: 1, across: 1, along: 1, past: 1, toward: 1, towards: 1, upon: 1,
  against: 1, next: 1, down: 1, up: 1, off: 1, out: 1, into: 1
};
const STEP_MANNER_PREPS = { by: 1, with: 1, without: 1, like: 1 };
const STEP_PREPS = {
  of: 1, to: 1, from: 1, about: 1, after: 1, before: 1, during: 1, for: 1, as: 1, than: 1
};
const STEP_TIME_WORDS = {
  now: 1, today: 1, tonight: 1, tomorrow: 1, yesterday: 1, soon: 1, later: 1,
  morning: 1, afternoon: 1, evening: 1, night: 1, noon: 1, midnight: 1,
  monday: 1, tuesday: 1, wednesday: 1, thursday: 1, friday: 1, saturday: 1, sunday: 1,
  week: 1, weekend: 1, month: 1, year: 1, day: 1, spring: 1, summer: 1, autumn: 1, fall: 1, winter: 1,
  always: 1, usually: 1, often: 1, sometimes: 1, never: 1, again: 1, already: 1, still: 1,
  early: 1, late: 1
};
const STEP_TIME_LEADS = { last: 1, next: 1, this: 1, every: 1, each: 1, one: 1, some: 1 };
const STEP_TIME_TAILS = { morning: 1, afternoon: 1, evening: 1, night: 1 };
const STEP_QUESTION_WORDS = { what: 1, why: 1, how: 1, when: 1, where: 1, who: 1, whom: 1, whose: 1, which: 1 };
const STEP_SUBJECT_HEADS = {
  the: 1, a: 1, an: 1, this: 1, that: 1, these: 1, those: 1,
  my: 1, your: 1, his: 1, her: 1, its: 1, our: 1, their: 1,
  i: 1, you: 1, he: 1, she: 1, it: 1, we: 1, they: 1, there: 1,
  somebody: 1, someone: 1, everybody: 1, everyone: 1, nobody: 1, nothing: 1, something: 1, everything: 1
};
const STEP_NEXT_WORDS = { i: 1, you: 1, he: 1, she: 1, it: 1, we: 1, they: 1, me: 1, him: 1, her: 1, us: 1, them: 1, there: 1, this: 1, that: 1, these: 1, those: 1 };
/* 长得像 -ing 但其实是名词的词，别当成动作 */
const STEP_ING_NOUNS = {
  morning: 1, evening: 1, ceiling: 1, building: 1, thing: 1, something: 1, nothing: 1,
  everything: 1, anything: 1, wedding: 1, king: 1, ring: 1, string: 1, spring: 1,
  darling: 1, pudding: 1, clothing: 1, painting: 1, drawing: 1, ending: 1, meaning: 1,
  feeling: 1, meeting: 1, evening: 1
};
const STEP_NUMBER_WORDS = { one: 1, two: 1, three: 1, four: 1, five: 1, six: 1, seven: 1, eight: 1, nine: 1, ten: 1, eleven: 1, twelve: 1, twenty: 1, thirty: 1, forty: 1, fifty: 1, hundred: 1 };
const STEP_MEAL_WORDS = { dinner: 1, lunch: 1, breakfast: 1, school: 1, work: 1, class: 1, bed: 1 };

/** 看起来是动作词吗（动词表 + -ed / -ing 词尾，排掉 morning 这类名词） */
function looksVerb(word) {
  const w = String(word || "").toLowerCase();
  if (!w) return false;
  if (STEP_VERBS[w]) return true;
  if (STEP_ING_NOUNS[w]) return false;
  if (/^[a-z]{3,}ing$/.test(w)) return true;
  if (/^[a-z]{3,}ed$/.test(w) && !/^(bed|red|shed|need|feed|seed|speed|hundred)$/.test(w)) return true;
  return false;
}

/* 判断「这块里有没有动作」用的小动词表：只求够用，不求全 */
const STEP_VERBS = {
  is: 1, am: 1, are: 1, was: 1, were: 1, be: 1, been: 1, being: 1,
  has: 1, have: 1, had: 1, do: 1, does: 1, did: 1,
  can: 1, could: 1, will: 1, would: 1, shall: 1, should: 1, may: 1, might: 1, must: 1,
  go: 1, goes: 1, went: 1, going: 1, come: 1, comes: 1, came: 1, coming: 1,
  get: 1, gets: 1, got: 1, getting: 1, make: 1, makes: 1, made: 1, making: 1,
  take: 1, takes: 1, took: 1, taking: 1, give: 1, gives: 1, gave: 1, giving: 1,
  see: 1, sees: 1, saw: 1, seeing: 1, look: 1, looks: 1, looked: 1, looking: 1,
  eat: 1, eats: 1, ate: 1, eating: 1, drink: 1, drinks: 1, drank: 1, drinking: 1,
  read: 1, reads: 1, reading: 1, write: 1, writes: 1, wrote: 1, writing: 1,
  say: 1, says: 1, said: 1, tell: 1, tells: 1, told: 1, speak: 1, speaks: 1, spoke: 1,
  ask: 1, asks: 1, asked: 1, answer: 1, answers: 1, answered: 1,
  want: 1, wants: 1, wanted: 1, need: 1, needs: 1, needed: 1, like: 1, likes: 1, liked: 1,
  love: 1, loves: 1, loved: 1, know: 1, knows: 1, knew: 1, known: 1,
  think: 1, thinks: 1, thought: 1, feel: 1, feels: 1, felt: 1,
  find: 1, finds: 1, found: 1, keep: 1, keeps: 1, kept: 1, put: 1, puts: 1,
  sit: 1, sits: 1, sat: 1, stand: 1, stands: 1, stood: 1, run: 1, runs: 1, ran: 1,
  walk: 1, walks: 1, walked: 1, work: 1, works: 1, worked: 1, play: 1, plays: 1, played: 1,
  live: 1, lives: 1, lived: 1, learn: 1, learns: 1, learned: 1, study: 1, studies: 1, studied: 1,
  help: 1, helps: 1, helped: 1, start: 1, starts: 1, started: 1, stop: 1, stops: 1, stopped: 1,
  try: 1, tries: 1, tried: 1, use: 1, uses: 1, used: 1, open: 1, opens: 1, opened: 1,
  close: 1, closes: 1, closed: 1, wash: 1, washes: 1, washed: 1, brush: 1, brushes: 1, brushed: 1,
  wake: 1, wakes: 1, woke: 1, sleep: 1, sleeps: 1, slept: 1, buy: 1, buys: 1, bought: 1,
  bring: 1, brings: 1, brought: 1, carry: 1, carries: 1, carried: 1, call: 1, calls: 1, called: 1,
  wait: 1, waits: 1, waited: 1, meet: 1, meets: 1, met: 1, visit: 1, visits: 1, visited: 1,
  watch: 1, watches: 1, watched: 1, listen: 1, listens: 1, listened: 1,
  smile: 1, smiles: 1, smiled: 1, laugh: 1, laughs: 1, laughed: 1, cry: 1, cries: 1, cried: 1,
  jump: 1, jumps: 1, jumped: 1, climb: 1, climbs: 1, climbed: 1, swim: 1, swims: 1, swam: 1,
  fly: 1, flies: 1, flew: 1, ride: 1, rides: 1, rode: 1, drive: 1, drives: 1, drove: 1,
  sing: 1, sings: 1, sang: 1, dance: 1, dances: 1, danced: 1, draw: 1, draws: 1, drew: 1,
  clean: 1, cleans: 1, cleaned: 1, cook: 1, cooks: 1, cooked: 1, grow: 1, grows: 1, grew: 1,
  cost: 1, costs: 1, pay: 1, pays: 1, paid: 1, sell: 1, sells: 1, sold: 1,
  become: 1, becomes: 1, became: 1, begin: 1, begins: 1, began: 1,
  remember: 1, remembers: 1, remembered: 1, forget: 1, forgets: 1, forgot: 1,
  understand: 1, understands: 1, understood: 1, believe: 1, believes: 1, believed: 1
};

const STEP_PUNCT_PAUSE = { ",": 1.2, "，": 1.2, ";": 1.7, "；": 1.7, ":": 1.4, "：": 1.4, "—": 0.9, "–": 0.9, ".": 2.4, "!": 2.4, "?": 2.4, "！": 2.4, "？": 2.4, "…": 1.6 };

/** 稳定的音节估算：够用来排时间轴，不需要词典 */
function syllableCount(word) {
  let w = String(word || "").toLowerCase().replace(/[^a-z]/g, "");
  if (!w) return 1;
  // walked / helped 这类 -ed 一般不再多一个音节（-ted / -ded 除外）
  if (w.length > 3 && /ed$/.test(w) && !/[td]ed$/.test(w)) w = w.slice(0, -2);
  if (w.length > 3 && /es$/.test(w) && !/(ch|sh|ss|x|z)es$/.test(w)) w = w.slice(0, -2);
  const groups = w.match(/[aeiouy]+/g);
  let n = groups ? groups.length : 1;
  if (n > 1 && /e$/.test(w)) n -= 1;             // 不发音的词尾 e
  return Math.max(1, n);
}

/** 一个词的“朗读重量”：按音节算，长词再补一点 */
function wordWeight(word) {
  const n = syllableCount(word);
  const extra = String(word || "").replace(/[^A-Za-z]/g, "").length > 8 ? 0.5 : 0;
  return n + extra;
}

function punctPause(punct) {
  let w = 0;
  String(punct || "").split("").forEach(function (ch) {
    if (STEP_PUNCT_PAUSE[ch] != null) w += STEP_PUNCT_PAUSE[ch];
  });
  return w;
}

function endsClause(punct) {
  return /[.,;:!?…，；：！？。]/.test(String(punct || ""));
}

function tokenize(text) {
  const out = [];
  const re = /([A-Za-z0-9]+(?:['’][A-Za-z0-9]+)*)|([^A-Za-z0-9\s]+)|(\s+)/g;
  let m;
  while ((m = re.exec(String(text || ""))) !== null) {
    if (m[1]) out.push({ type: "word", v: m[1] });
    else if (m[2]) out.push({ type: "punct", v: m[2] });
  }
  return out;
}

/** 这一块里已经出现动作词了吗（用来判断主语块该在哪里断开） */
function curHasVerb(cur) {
  for (let i = 0; i < cur.words.length; i++) {
    if (looksVerb(cur.words[i].lower)) return true;
  }
  return false;
}

/** 把一句话切成 1–6 个可点读的块；返回 [{ text, words, punct, role, index }] */
function chunkSentence(raw) {
  const text = String(raw == null ? "" : raw).replace(/\[\[|\]\]/g, "").trim();
  const tokens = tokenize(text);
  const chunks = [];
  let cur = { words: [], punct: "" };
  let prevPunct = "";

  function flush() {
    if (!cur.words.length) { cur = { words: [], punct: "" }; return; }
    const t = cur.words.map(function (w) { return w.w; }).join(" ") + cur.punct;
    chunks.push({ text: t, words: cur.words.slice(), punct: cur.punct, role: "other", index: chunks.length });
    cur = { words: [], punct: "" };
  }

  // 找下一个单词（用来判断 and 后面是不是另起一句）
  function nextWordFrom(i) {
    for (let k = i + 1; k < tokens.length; k++) if (tokens[k].type === "word") return tokens[k].v.toLowerCase();
    return "";
  }

  tokens.forEach(function (tok, ti) {
    if (tok.type === "punct") {
      cur.punct += tok.v;
      if (endsClause(tok.v)) prevPunct = tok.v;
      return;
    }
    const lower = tok.v.toLowerCase();
    const first = cur.words.length === 0;
    if (!first) {
      const n = cur.words.length;
      const prevWord = cur.words[n - 1].w.toLowerCase();
      const head = cur.words[0].lower;
      const nextLower = nextWordFrom(ti);
      let brk = false;
      if (endsClause(prevPunct)) brk = true;
      // 时间开头：“Yesterday / I went …”“Yesterday morning / I went …”
      else if (STEP_TIME_WORDS[head] || STEP_TIME_LEADS[head]) {
        let need = 1;
        if (n === 1 && STEP_TIME_WORDS[head] && STEP_TIME_TAILS[lower]) need = 2;
        if (n === 1 && STEP_TIME_LEADS[head] && (STEP_TIME_WORDS[lower] || /^\d/.test(tok.v))) need = 2;
        if (n >= need) brk = true;
      }
      else if (STEP_LINK_WORDS[lower] && (n >= 3 || STEP_NEXT_WORDS[nextLower])) brk = true;
      else if ((STEP_REASON_WORDS[lower] || STEP_CONDITION_WORDS[lower]) && n >= 2) brk = true;
      else if (STEP_RELATIVE_WORDS[lower] && n >= 2) brk = true;
      else if (STEP_PLACE_PREPS[lower] && n >= 2 && lower !== "to") brk = true;
      else if (STEP_MANNER_PREPS[lower] && n >= 2) brk = true;
      else if (STEP_PREPS[lower] && n >= 3) brk = true;
      // 主语和动作分开：“The sun / is up.”“My cat / sits on the red mat.”“Mom / gives me a smile.”
      else if ((n === 1 && !STEP_QUESTION_WORDS[head] && !curHasVerb(cur)) ||
               (n >= 2 && STEP_SUBJECT_HEADS[head] && !curHasVerb(cur))) {
        if (looksVerb(lower)) brk = true;
      }
      // 已经 7 个词了，别让一块读起来喘不过气
      if (!brk && n >= 7) brk = true;
      // 介词短语后面接了动词：“with a red hat / is my cousin”
      if (!brk && looksVerb(lower) && n >= 3 && (STEP_PREPS[head] || STEP_PLACE_PREPS[head] || STEP_MANNER_PREPS[head])) brk = true;
      // “to + 动词”常常是不定式，跟着前面的动词走更自然
      if (brk && lower === "to" && looksVerb(prevWord)) brk = false;
      if (brk) { flush(); prevPunct = ""; }
    }
    cur.words.push({ w: tok.v, lower: lower });
  });
  flush();

  if (!chunks.length) {
    chunks.push({ text: text, words: text ? [{ w: text, lower: text.toLowerCase() }] : [], punct: "", role: "other", index: 0 });
  }
  chunks.forEach(function (c, i) { c.index = i; c.role = roleOf(c, i); });
  // 时间 / 地点 / 原因这类状语后面的第一块主干，标成「谁 / 什么」
  const ADV = { time: 1, place: 1, manner: 1, reason: 1, condition: 1, link: 1, clause: 1 };
  let coreSeen = false;
  chunks.forEach(function (c) {
    if (ADV[c.role]) return;
    if (!coreSeen) {
      coreSeen = true;
      if (c.role === "object" || c.role === "other") c.role = "subject";
    }
  });
  return chunks;
}

function hasVerb(chunk) {
  for (let i = 0; i < chunk.words.length; i++) {
    if (looksVerb(chunk.words[i].lower)) return true;
  }
  return false;
}

function looksTime(chunk) {
  const ws = chunk.words;
  if (!ws.length) return false;
  const a = ws[0].lower;
  if (STEP_TIME_WORDS[a]) return true;
  if (STEP_TIME_LEADS[a] && ws[1] && (STEP_TIME_WORDS[ws[1].lower] || STEP_NUMBER_WORDS[ws[1].lower] || /^\d/.test(ws[1].w))) return true;
  if (/^\d/.test(ws[0].w) || STEP_NUMBER_WORDS[a]) return true;
  // for three years / after dinner
  if (a === "for" && ws[1] && (STEP_NUMBER_WORDS[ws[1].lower] || /^\d/.test(ws[1].w) || STEP_TIME_WORDS[ws[1].lower])) return true;
  if ((a === "after" || a === "before" || a === "until") && ws[1] && (STEP_MEAL_WORDS[ws[1].lower] || STEP_TIME_WORDS[ws[1].lower])) return true;
  if (/^o'?clock$/i.test(ws[1] ? ws[1].lower : "")) return true;
  // at seven / in the morning / on Monday
  if ((a === "at" || a === "in" || a === "on" || a === "by") && ws.length > 1) {
    for (let i = 1; i < ws.length; i++) {
      if (STEP_TIME_WORDS[ws[i].lower] || STEP_NUMBER_WORDS[ws[i].lower] || /^\d/.test(ws[i].w)) return true;
    }
  }
  return false;
}

function roleOf(chunk, i) {
  const ws = chunk.words;
  if (!ws.length) return "other";
  const first = ws[0].lower;
  if (looksTime(chunk)) return "time";
  if (STEP_REASON_WORDS[first]) return "reason";
  if (STEP_CONDITION_WORDS[first]) return "condition";
  if (STEP_LINK_WORDS[first]) return "link";
  if (STEP_RELATIVE_WORDS[first] && i > 0) return "clause";
  if (STEP_PLACE_PREPS[first]) return "place";
  if (STEP_MANNER_PREPS[first]) return "manner";
  if (STEP_QUESTION_WORDS[first]) return "question";
  if (STEP_PREPS[first] && i > 0) return "other";
  if (hasVerb(chunk)) return "predicate";
  if (i === 0) return "subject";
  return "object";
}

function roleInfo(id) {
  for (let i = 0; i < STEP_ROLES.length; i++) {
    if (STEP_ROLES[i].id === id) return STEP_ROLES[i];
  }
  return STEP_ROLES[STEP_ROLES.length - 1];
}

/** 没有真实音频时长时的估算：按音节 + 标点停顿，再按语速缩放 */
function estimateMs(text, rate) {
  const chunks = chunkSentence(text);
  let weight = 0, pauses = 0;
  chunks.forEach(function (c) {
    c.words.forEach(function (w) { weight += wordWeight(w.w); });
    pauses += punctPause(c.punct);
  });
  const r = Number(rate) > 0 ? Number(rate) : 1;
  const ms = 160 + weight * 235 + pauses * 170;
  return Math.max(420, Math.round(ms / r));
}

/**
 * 排时间轴：把每个词放到 [start, end] 上。
 * durationMs > 0 时用真实音频时长（原生神经音色会给），否则按音节估算。
 * rate 只影响估算，真实音频已经按语速合成过。
 */
function plan(raw, durationMs, rate) {
  const text = String(raw == null ? "" : raw).replace(/\[\[|\]\]/g, "").trim();
  const chunks = chunkSentence(text);
  const ms = Number(durationMs) > 0 ? Number(durationMs) : estimateMs(text, rate);
  const lead = Math.min(120, Math.round(ms * 0.04));
  const tail = Math.min(180, Math.round(ms * 0.06));
  let total = 0;
  chunks.forEach(function (c) {
    c.words.forEach(function (w) { total += wordWeight(w.w); });
    total += punctPause(c.punct);
  });
  if (!total) total = 1;
  const usable = Math.max(120, ms - lead - tail);
  const scale = usable / total;
  let t = lead;
  let idx = 0;
  chunks.forEach(function (c) {
    c.t0 = Math.round(t);
    c.words.forEach(function (w) {
      const len = wordWeight(w.w) * scale;
      w.start = Math.round(t);
      w.end = Math.round(t + len);
      w.i = idx++;
      t += len;
    });
    t += punctPause(c.punct) * scale;
    c.t1 = Math.round(t);
    c.startIndex = c.words.length ? c.words[0].i : -1;
    c.endIndex = c.words.length ? c.words[c.words.length - 1].i : -1;
  });
  return {
    text: text,
    chunks: chunks,
    duration: Math.round(t),
    planned: Number(durationMs) > 0,
    lead: lead,
    tail: tail,
    words: chunks.reduce(function (a, c) { return a.concat(c.words); }, [])
  };
}

/** 当前播到哪个词 / 哪一块（越界时停在第一个或最后一个） */
function at(p, ms) {
  const planObj = p && p.words ? p : { words: [], chunks: [] };
  const rows = planObj.words || [];
  if (!rows.length) return { i: -1, chunk: -1, word: null, progress: 0, done: true };
  const t = Math.max(0, Number(ms) || 0);
  let i = 0;
  for (let k = 0; k < rows.length; k++) {
    if (t >= rows[k].start) i = k; else break;
  }
  const w = rows[i];
  const inWord = w.end > w.start ? Math.min(1, Math.max(0, (t - w.start) / (w.end - w.start))) : 1;
  let chunk = -1;
  for (let c = 0; c < planObj.chunks.length; c++) {
    if (w.i >= planObj.chunks[c].startIndex && w.i <= planObj.chunks[c].endIndex) { chunk = c; break; }
  }
  return {
    i: i,
    chunk: chunk,
    word: w,
    progress: Math.min(1, Math.max(0, t / (planObj.duration || 1))),
    done: t >= (planObj.duration || 0)
  };
}

const StepSync = {
  roles: STEP_ROLES,
  roleInfo: roleInfo,
  chunk: chunkSentence,
  syllable: syllableCount,
  weight: wordWeight,
  estimateMs: estimateMs,
  plan: plan,
  at: at
};

if (typeof window !== "undefined") {
  window.STEP_ROLES = STEP_ROLES;
  window.StepSync = StepSync;
}
if (typeof module !== "undefined" && module.exports) {
  module.exports = { STEP_ROLES: STEP_ROLES, StepSync: StepSync };
}
