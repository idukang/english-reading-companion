/* =========================================================
   青鸟 Pro —— 离线会员与激活码（数据与纯函数）
   -----------------------------------------------------------
   设计：零服务器、零平台抽成。
     · 激活码用 ECDSA P-256 私钥签名，App 里只放公钥；
       私钥在开发者本机（secrets/pro-signing-key.pem，永不进仓库）。
     · 验签、算每日额度、判断会员状态全部在本机完成，
       不联网、不上报、不需要账号。
     · 为什么不用 crypto.subtle：Android WebView 的页面来源
       （file:// 或 appassets.androidplatform.net）在不同 ROM / 旧
       WebView 上不一定是 secure context，jsdom 里也没有实现。
       这里用纯 JS 的 SHA-256 + P-256（BigInt）验签，任何环境一致。
   注意：这是「离线授权」而不是防破解系统——装了 App 的人总有办法
   改自己的本机存储；它挡的是随手转发激活码之外的普通复制。
   本文件不碰 DOM，方便自动化测试。
   ========================================================= */

const PRO_PLANS = {
  "1M": { id: "1M", name: "月卡", days: 30, short: "30 天" },
  "1Y": { id: "1Y", name: "年卡", days: 365, short: "365 天" },
  LIFE: { id: "LIFE", name: "永久", days: 0, short: "永久" }
};

/** 免费版额度：按本地日期，每天零点自动重置 */
const PRO_LIMITS = {
  chat: 5,   // 外教对话：每天 5 轮
  step: 2,   // 分步精读：每天 2 次
  custom: 2  // 导入自定义文章：最多保留 2 篇（总数，不是每天）
};

/** 权益对比（会员中心与升级提示共用同一份文案） */
const PRO_BENEFITS = [
  { name: "分级书库 · 点读复读 · 离线词库与生词本", free: "✓ 全部", pro: "✓ 全部" },
  { name: "AI 外教对话（离线情景 / 自备接口）", free: "每天 5 轮", pro: "不限" },
  { name: "🔎 分步精读与逐词高亮", free: "每天 2 次", pro: "不限" },
  { name: "🧩 句型闯关", free: "第 1 关", pro: "第 1–3 关" },
  { name: "✍️ 导入自定义文章", free: "最多 2 篇", pro: "不限" },
  { name: "📓 外教学习记忆小本本", free: "—", pro: "✓" },
  { name: "💾 学习数据一键导出备份", free: "—", pro: "✓ JSON" },
  { name: "👑 PRO 徽章与会员中心", free: "—", pro: "✓" }
];

/** 本机会员状态（设备级，不随学习档案走） */
const PRO_STORE_KEY = "erc.pro.v1";
/** 每日用量（设备级；换学习档案不能刷新额度） */
const PRO_USAGE_KEY = "erc.pro.usage";

/* ---------------------------------------------------------
   纯 JS SHA-256
   --------------------------------------------------------- */
const SHA256_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
];

function sha256Bytes(bytes) {
  const len = bytes.length;
  const bitLen = len * 8;
  const padded = new Uint8Array(Math.ceil((len + 9) / 64) * 64);
  padded.set(bytes);
  padded[len] = 0x80;
  const hi = Math.floor(bitLen / 4294967296);
  const lo = bitLen >>> 0;
  const end = padded.length;
  padded[end - 8] = (hi >>> 24) & 0xff;
  padded[end - 7] = (hi >>> 16) & 0xff;
  padded[end - 6] = (hi >>> 8) & 0xff;
  padded[end - 5] = hi & 0xff;
  padded[end - 4] = (lo >>> 24) & 0xff;
  padded[end - 3] = (lo >>> 16) & 0xff;
  padded[end - 2] = (lo >>> 8) & 0xff;
  padded[end - 1] = lo & 0xff;

  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
  const w = new Uint32Array(64);

  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) {
      const j = off + i * 4;
      w[i] = ((padded[j] << 24) | (padded[j + 1] << 16) | (padded[j + 2] << 8) | padded[j + 3]) >>> 0;
    }
    for (let i = 16; i < 64; i++) {
      const a = w[i - 15], b = w[i - 2];
      const s0 = ((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3);
      const s1 = ((b >>> 17) | (b << 15)) ^ ((b >>> 19) | (b << 13)) ^ (b >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0;
      d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const hs = [h0, h1, h2, h3, h4, h5, h6, h7];
  for (let i = 0; i < 8; i++) {
    out[i * 4] = (hs[i] >>> 24) & 0xff;
    out[i * 4 + 1] = (hs[i] >>> 16) & 0xff;
    out[i * 4 + 2] = (hs[i] >>> 8) & 0xff;
    out[i * 4 + 3] = hs[i] & 0xff;
  }
  return out;
}

function utf8Bytes(str) {
  const s = String(str);
  const out = [];
  for (let i = 0; i < s.length; i++) {
    let c = s.charCodeAt(i);
    if (c < 0x80) out.push(c);
    else if (c < 0x800) {
      out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    } else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length &&
               s.charCodeAt(i + 1) >= 0xdc00 && s.charCodeAt(i + 1) <= 0xdfff) {
      const code = 0x10000 + ((c - 0xd800) << 10) + (s.charCodeAt(++i) - 0xdc00);
      out.push(0xf0 | (code >> 18), 0x80 | ((code >> 12) & 63), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63));
    } else {
      out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    }
  }
  return new Uint8Array(out);
}

function sha256Hex(str) {
  const h = sha256Bytes(utf8Bytes(str));
  let s = "";
  for (let i = 0; i < h.length; i++) s += (h[i] < 16 ? "0" : "") + h[i].toString(16);
  return s;
}

/* ---------------------------------------------------------
   base64url（无填充，激活码里不出现 + / = ）
   --------------------------------------------------------- */
const B64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

function b64urlEncode(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
    out += B64_ALPHABET[b0 >> 2];
    out += B64_ALPHABET[((b0 & 3) << 4) | (b1 >> 4)];
    if (i + 1 < bytes.length) out += B64_ALPHABET[((b1 & 15) << 2) | (b2 >> 6)];
    if (i + 2 < bytes.length) out += B64_ALPHABET[b2 & 63];
  }
  return out;
}

function b64urlDecode(text) {
  const s = String(text || "");
  const out = [];
  let buffer = 0, bits = 0;
  for (let i = 0; i < s.length; i++) {
    const v = B64_ALPHABET.indexOf(s[i]);
    if (v < 0) return null;
    buffer = (buffer << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((buffer >> bits) & 0xff);
    }
  }
  return new Uint8Array(out);
}

/* ---------------------------------------------------------
   P-256（secp256r1 / prime256v1）验签
   --------------------------------------------------------- */
const P256 = {
  p: BigInt("0xffffffff00000001000000000000000000000000ffffffffffffffffffffffff"),
  a: BigInt("0xffffffff00000001000000000000000000000000fffffffffffffffffffffffc"),
  b: BigInt("0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604b"),
  n: BigInt("0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551"),
  gx: BigInt("0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296"),
  gy: BigInt("0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5")
};

function mod(v, m) {
  const r = v % m;
  return r >= BigInt(0) ? r : r + m;
}

/** 模逆（扩展欧几里得），m 为素数 */
function modInv(v, m) {
  let a = mod(v, m), b = m;
  let x0 = BigInt(1), x1 = BigInt(0);
  while (b > BigInt(0)) {
    const q = a / b;
    const t = a - q * b;
    a = b; b = t;
    const tx = x0 - q * x1;
    x0 = x1; x1 = tx;
  }
  if (a !== BigInt(1)) return null; // 不可逆
  return mod(x0, m);
}

function pointDouble(P) {
  if (!P) return null;
  const p = P256.p;
  if (P.y === BigInt(0)) return null;
  const l = mod((BigInt(3) * P.x * P.x + P256.a) * modInv(BigInt(2) * P.y, p), p);
  const x3 = mod(l * l - BigInt(2) * P.x, p);
  const y3 = mod(l * (P.x - x3) - P.y, p);
  return { x: x3, y: y3 };
}

function pointAdd(P, Q) {
  if (!P) return Q;
  if (!Q) return P;
  const p = P256.p;
  if (P.x === Q.x) {
    if (mod(P.y + Q.y, p) === BigInt(0)) return null;
    return pointDouble(P);
  }
  const l = mod((Q.y - P.y) * modInv(Q.x - P.x, p), p);
  const x3 = mod(l * l - P.x - Q.x, p);
  const y3 = mod(l * (P.x - x3) - P.y, p);
  return { x: x3, y: y3 };
}

function pointMul(k, P) {
  let n = mod(k, P256.n);
  let R = null;
  let Q = P;
  while (n > BigInt(0)) {
    if (n & BigInt(1)) R = pointAdd(R, Q);
    Q = pointDouble(Q);
    n >>= BigInt(1);
  }
  return R;
}

function bytesToBigInt(bytes) {
  let v = BigInt(0);
  for (let i = 0; i < bytes.length; i++) v = (v << BigInt(8)) + BigInt(bytes[i]);
  return v;
}

function hexToBigInt(hex) {
  return BigInt("0x" + String(hex).replace(/^0x/i, ""));
}

/** hash: 32 字节；sig: r||s 各 32 字节；pub: {x, y}（BigInt 或 hex 字符串） */
function ecdsaVerify(hashBytes, sigBytes, pub) {
  if (!sigBytes || sigBytes.length !== 64) return false;
  if (!hashBytes || hashBytes.length !== 32) return false;
  if (!pub) return false;
  const n = P256.n;
  const r = bytesToBigInt(sigBytes.subarray(0, 32));
  const s = bytesToBigInt(sigBytes.subarray(32, 64));
  if (r <= BigInt(0) || r >= n || s <= BigInt(0) || s >= n) return false;
  const Q = {
    x: typeof pub.x === "string" ? hexToBigInt(pub.x) : pub.x,
    y: typeof pub.y === "string" ? hexToBigInt(pub.y) : pub.y
  };
  const e = mod(bytesToBigInt(hashBytes), n);
  const w = modInv(s, n);
  if (w === null) return false;
  const u1 = mod(e * w, n);
  const u2 = mod(r * w, n);
  const G = { x: P256.gx, y: P256.gy };
  const X = pointAdd(pointMul(u1, G), pointMul(u2, Q));
  if (!X) return false;
  return mod(X.x, n) === r;
}

function pubFromUncompressedHex(hex) {
  const h = String(hex || "").replace(/\s+/g, "");
  if (!/^04[0-9a-fA-F]{128}$/.test(h)) return null;
  return { x: h.slice(2, 66), y: h.slice(66) };
}

/* ---------------------------------------------------------
   激活码
   ---------------------------------------------------------
   码 = 载荷 . 签名
     载荷：QNPRO1-<1M|1Y|LIFE>-<YYYYMMDD 到期日，永久为 00000000>-<6 位码号>
     签名：ECDSA P-256 / SHA-256，r||s 共 64 字节，base64url（86 字符）
   整个载荷文本原样参与签名，所以计划、到期日、码号都改不了。
   --------------------------------------------------------- */

const PRO_CODE_PREFIX = "QNPRO1";
const PRO_CODE_RE = /^(QNPRO1-(1M|1Y|LIFE)-(\d{8})-([0-9A-F]{6}))\.([A-Za-z0-9_-]{86})$/;
const PRO_ID_CHARS = "0123456789ABCDEF";

/** 只去掉粘贴时带的空白、引号与句末标点，不动签名本身的大小写 */
function normalizeCode(raw) {
  let s = String(raw == null ? "" : raw);
  s = s.replace(/[\s\u00a0\u200b\u2028\u2029\ufeff]+/g, "");
  s = s.replace(/^[`'"“”‘’《》<>()（）\[\]]+/, "").replace(/[`'"“”‘’《》<>()()[\]（）,，。;；:：]+$/, "");
  return s;
}

/** 本地日期 → YYYYMMDD 数字（按手机本地时区，跟每日额度同一套日历） */
function todayStamp(date) {
  const d = date || new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return y + m + day;
}

function todayKey(date) {
  const stamp = String(todayStamp(date));
  return stamp.slice(0, 4) + "-" + stamp.slice(4, 6) + "-" + stamp.slice(6, 8);
}

function expText(exp) {
  const s = String(exp || "");
  if (s === "00000000") return "永久有效";
  return s.slice(0, 4) + "-" + s.slice(4, 6) + "-" + s.slice(6, 8);
}

/** 把 2027-01-03 这样的日期变成 20270103 */
function dateToStamp(dateStr) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || ""));
  if (!m) return "";
  return m[1] + m[2] + m[3];
}

function addDaysStamp(days, from) {
  const d = from ? new Date(from.getTime()) : new Date();
  d.setDate(d.getDate() + Number(days));
  return todayStamp(d);
}

/* ---------------------------------------------------------
   存储（设备级；没有 localStorage 时用内存，供纯函数测试）
   --------------------------------------------------------- */
const PRO_MEMORY_STORE = {};

function proStorageGet(key) {
  try {
    if (typeof localStorage !== "undefined" && localStorage) {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    }
  } catch (e) {}
  return Object.prototype.hasOwnProperty.call(PRO_MEMORY_STORE, key) ? PRO_MEMORY_STORE[key] : null;
}

function proStorageSet(key, val) {
  try {
    if (typeof localStorage !== "undefined" && localStorage) {
      localStorage.setItem(key, JSON.stringify(val));
      return true;
    }
  } catch (e) {}
  PRO_MEMORY_STORE[key] = val;
  return true;
}

function proStorageRemove(key) {
  try {
    if (typeof localStorage !== "undefined" && localStorage) localStorage.removeItem(key);
  } catch (e) {}
  delete PRO_MEMORY_STORE[key];
}

const Pro = {
  PLANS: PRO_PLANS,
  LIMITS: PRO_LIMITS,
  BENEFITS: PRO_BENEFITS,
  STORE_KEY: PRO_STORE_KEY,
  USAGE_KEY: PRO_USAGE_KEY,
  CODE_PREFIX: PRO_CODE_PREFIX,

  /* 公钥：只用于验签，公钥泄露不影响安全；私钥在开发者本机
     （secrets/pro-signing-key.pem，已 gitignore）。
     换密钥时同时改这里与 scripts/gen-pro-code.js 的默认私钥路径。 */
  publicKey: {
    x: "bf4fa033f82d2be18e4d08f226dac12c370f6bf75e99cd0a5efb10631c93269f",
    y: "f101fadbf28f7ab8b7e68dbe21825c1d86ec68c877eb8f5d730cc2a5b7c5059a"
  },

  /* ---------- 编码 / 校验 ---------- */

  normalizeCode: normalizeCode,
  expText: expText,
  todayKey: todayKey,
  todayStamp: todayStamp,
  addDaysStamp: addDaysStamp,
  dateToStamp: dateToStamp,
  sha256Hex: sha256Hex,
  b64urlEncode: b64urlEncode,
  b64urlDecode: b64urlDecode,

  /** 由载荷与签名拼出激活码（生成脚本也用它） */
  buildCode: function (payloadText, sigBytes) {
    return String(payloadText) + "." + b64urlEncode(sigBytes);
  },

  /** 解析载荷：不验签，只拆字段 */
  parseCode: function (raw) {
    const code = normalizeCode(raw);
    const m = PRO_CODE_RE.exec(code);
    if (!m) return { ok: false, reason: "format", code: code };
    const plan = m[2];
    const exp = m[3];
    const id = m[4];
    if (plan === "LIFE" && exp !== "00000000") return { ok: false, reason: "inconsistent", code: code };
    if (plan !== "LIFE" && exp === "00000000") return { ok: false, reason: "inconsistent", code: code };
    return { ok: true, payload: m[1], plan: plan, exp: exp, id: id, sigText: m[5], code: code };
  },

  /**
   * 验签 + 校验到期日。
   * @param raw 用户粘贴的码
   * @param opts {publicKey, now}（publicKey 供测试替换，now 供测试注入时间）
   * 返回 { ok, reason, plan, planName, exp, id, code }
   */
  verifyCode: function (raw, opts) {
    const options = opts || {};
    const parsed = this.parseCode(raw);
    if (!parsed.ok) return parsed;
    const sig = b64urlDecode(parsed.sigText);
    if (!sig || sig.length !== 64) return { ok: false, reason: "format", code: parsed.code };
    const pub = options.publicKey || this.publicKey;
    if (!pub) return { ok: false, reason: "no_key", code: parsed.code };
    const hash = sha256Bytes(utf8Bytes(parsed.payload));
    if (!ecdsaVerify(hash, sig, pub)) return { ok: false, reason: "signature", code: parsed.code };
    const today = todayStamp(options.now);
    if (parsed.exp !== "00000000" && Number(parsed.exp) < Number(today)) {
      return { ok: false, reason: "expired", plan: parsed.plan, exp: parsed.exp, id: parsed.id, code: parsed.code };
    }
    return {
      ok: true,
      reason: "ok",
      plan: parsed.plan,
      planName: PRO_PLANS[parsed.plan].name,
      exp: parsed.exp,
      id: parsed.id,
      code: parsed.code
    };
  },

  /** 把验签失败的原因说成人话（会员中心与提示共用） */
  reasonText: function (reason) {
    const map = {
      format: "这个码的格式不对，检查一下是不是复制完整了（中间不要加空格）。",
      inconsistent: "这个码的套餐和有效期对不上，可能是复制时少了字符。",
      signature: "这个码没有通过校验，可能是复制错了，或者不是本 App 的激活码。",
      expired: "这个激活码已经过期了。",
      no_key: "App 里没有内置验签公钥，请更新到最新版本。"
    };
    return map[reason] || "这个激活码暂时用不了，请稍后再试。";
  },

  /* ---------- 本机会员状态 ---------- */

  /** 读本机会员记录；形状不对或已过期都当没有 */
  load: function (opts) {
    const raw = proStorageGet(PRO_STORE_KEY);
    if (!raw || typeof raw !== "object") return null;
    const plan = PRO_PLANS[raw.plan] ? raw.plan : "";
    if (!plan) return null;
    const exp = String(raw.exp || "");
    if (!/^\d{8}$/.test(exp)) return null;
    if (plan === "LIFE" && exp !== "00000000") return null;
    if (exp !== "00000000" && Number(exp) < Number(todayStamp((opts || {}).now))) return null;
    return {
      code: String(raw.code || ""),
      plan: plan,
      exp: exp,
      id: String(raw.id || ""),
      activatedAt: Number(raw.activatedAt) || 0
    };
  },

  /** 连过期的记录也读出来（会员中心显示“已过期”） */
  rawStored: function () {
    const raw = proStorageGet(PRO_STORE_KEY);
    return raw && typeof raw === "object" ? raw : null;
  },

  save: function (member) {
    proStorageSet(PRO_STORE_KEY, member);
  },

  clear: function () {
    proStorageRemove(PRO_STORE_KEY);
  },

  isPro: function (opts) {
    return !!this.load(opts);
  },

  /** 给界面用的完整状态 */
  state: function (opts) {
    const m = this.load(opts);
    if (m) {
      return {
        pro: true,
        plan: m.plan,
        planName: PRO_PLANS[m.plan].name,
        short: PRO_PLANS[m.plan].short,
        exp: m.exp,
        expText: expText(m.exp),
        life: m.plan === "LIFE",
        id: m.id,
        left: this.leftAll(opts)
      };
    }
    const raw = this.rawStored();
    const expired = !!(raw && raw.exp && raw.exp !== "00000000" && Number(raw.exp) < Number(todayStamp((opts || {}).now)));
    return {
      pro: false,
      plan: "",
      planName: "免费版",
      short: "",
      exp: "",
      expText: "",
      life: false,
      id: "",
      expired: expired,
      expiredText: expired ? expText(String(raw.exp)) : "",
      left: this.leftAll(opts)
    };
  },

  /**
   * 激活：验签通过才写入本机。
   * 已激活时只接受“更长”的会员（永久 > 更晚的到期日），避免误操作降级。
   */
  activate: function (raw, opts) {
    const res = this.verifyCode(raw, opts);
    if (!res.ok) return res;
    const options = opts || {};
    const cur = this.load(options);
    if (cur) {
      const curRank = cur.plan === "LIFE" ? Number.MAX_SAFE_INTEGER : Number(cur.exp);
      const newRank = res.plan === "LIFE" ? Number.MAX_SAFE_INTEGER : Number(res.exp);
      if (newRank <= curRank) {
        return {
          ok: true,
          reason: "kept",
          plan: cur.plan,
          planName: PRO_PLANS[cur.plan].name,
          exp: cur.exp,
          id: cur.id,
          membership: cur
        };
      }
    }
    const member = {
      code: res.code,
      plan: res.plan,
      exp: res.exp,
      id: res.id,
      activatedAt: (options.now ? options.now.getTime() : Date.now())
    };
    this.save(member);
    return {
      ok: true,
      reason: "ok",
      plan: res.plan,
      planName: res.planName,
      exp: res.exp,
      id: res.id,
      membership: member
    };
  },

  /* ---------- 每日额度 ---------- */

  /** 读今天的用量；跨天自动归零（换了日期就当作新的 0） */
  usage: function (opts) {
    const today = todayKey((opts || {}).now);
    const raw = proStorageGet(PRO_USAGE_KEY);
    if (!raw || typeof raw !== "object" || raw.day !== today) {
      return { day: today, chat: 0, step: 0 };
    }
    return {
      day: today,
      chat: Math.max(0, Number(raw.chat) || 0),
      step: Math.max(0, Number(raw.step) || 0)
    };
  },

  saveUsage: function (usage) {
    proStorageSet(PRO_USAGE_KEY, usage);
  },

  /** 某个功能今天还剩多少（Pro 或不限量的功能返回 Infinity） */
  left: function (feature, opts) {
    if (this.isPro(opts)) return Infinity;
    const limit = PRO_LIMITS[feature];
    if (limit == null) return Infinity;
    const usage = this.usage(opts);
    return Math.max(0, limit - (Number(usage[feature]) || 0));
  },

  leftAll: function (opts) {
    return {
      chat: this.left("chat", opts),
      step: this.left("step", opts),
      custom: this.customLeft(opts)
    };
  },

  customLeft: function (opts) {
    if (this.isPro(opts)) return Infinity;
    const n = Number((opts || {}).customCount) || 0;
    return Math.max(0, PRO_LIMITS.custom - n);
  },

  /**
   * 过闸：Pro 直接放行；免费版额度够就记一次并放行。
   * @param feature chat / step
   * 返回 { ok, pro, used, limit, left }
   */
  gate: function (feature, opts) {
    const options = opts || {};
    if (this.isPro(options)) {
      return { ok: true, pro: true, used: null, limit: null, left: Infinity };
    }
    const limit = PRO_LIMITS[feature];
    if (limit == null) return { ok: true, pro: false, used: null, limit: null, left: Infinity };
    const usage = this.usage(options);
    const used = Number(usage[feature]) || 0;
    if (used >= limit) {
      return { ok: false, pro: false, used: used, limit: limit, left: 0 };
    }
    usage[feature] = used + 1;
    this.saveUsage(usage);
    return { ok: true, pro: false, used: used + 1, limit: limit, left: Math.max(0, limit - used - 1) };
  },

  /* ---------- 测试辅助（不参与界面） ---------- */
  _p256: P256,
  _sha256Bytes: sha256Bytes,
  _ecdsaVerify: ecdsaVerify,
  _pubFromUncompressedHex: pubFromUncompressedHex,
  _reset: function () {
    proStorageRemove(PRO_STORE_KEY);
    proStorageRemove(PRO_USAGE_KEY);
  }
};

if (typeof window !== "undefined") {
  window.PRO_PLANS = PRO_PLANS;
  window.PRO_LIMITS = PRO_LIMITS;
  window.PRO_BENEFITS = PRO_BENEFITS;
  window.Pro = Pro;
}
if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    PRO_PLANS: PRO_PLANS,
    PRO_LIMITS: PRO_LIMITS,
    PRO_BENEFITS: PRO_BENEFITS,
    Pro: Pro,
    sha256Hex: sha256Hex,
    b64urlEncode: b64urlEncode,
    b64urlDecode: b64urlDecode,
    ecdsaVerify: ecdsaVerify
  };
}
