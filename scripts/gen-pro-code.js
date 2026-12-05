#!/usr/bin/env node
/* =========================================================
   青鸟 Pro —— 离线激活码生成器（只在开发者本机运行）
   -----------------------------------------------------------
   用法：
     node scripts/gen-pro-code.js --plan all
     node scripts/gen-pro-code.js --plan 1m --days 30 --out artifacts/v1.9.0/codes.txt
     node scripts/gen-pro-code.js --plan life --id A1B2C3
     node scripts/gen-pro-code.js --check "QNPRO1-…"

   私钥默认读 secrets/pro-signing-key.pem（已 gitignore），
   也可以用 --key 或环境变量 PRO_SIGNING_KEY 指定别的路径。
   本脚本不会打印私钥；输出只有激活码与公钥指纹。
   ========================================================= */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const ROOT = path.join(__dirname, "..");
const PRO = require(path.join(ROOT, "app", "src", "main", "assets", "www", "pro.js"));
const Pro = PRO.Pro;

function usage(code) {
  console.log([
    "青鸟 Pro 激活码生成器",
    "",
    "  node scripts/gen-pro-code.js --plan all",
    "  node scripts/gen-pro-code.js --plan 1m|1y|life [--days N] [--exp YYYY-MM-DD] [--id HEX6] [--out FILE]",
    "  node scripts/gen-pro-code.js --check <激活码>",
    "",
    "  --key PATH   私钥路径（默认 secrets/pro-signing-key.pem，或环境变量 PRO_SIGNING_KEY）",
    "",
    "计划：1m = 30 天 · 1y = 365 天 · life = 永久"
  ].join("\n"));
  process.exit(code == null ? 0 : code);
}

function parseArgs(argv) {
  const out = { plan: "", days: null, exp: "", id: "", out: "", key: "", check: "" };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    const next = function () { return argv[++i]; };
    if (a === "--plan" || a === "-p") out.plan = String(next() || "").toLowerCase();
    else if (a === "--days" || a === "-d") out.days = Number(next());
    else if (a === "--exp") out.exp = String(next() || "");
    else if (a === "--id") out.id = String(next() || "").toUpperCase();
    else if (a === "--out" || a === "-o") out.out = String(next() || "");
    else if (a === "--key" || a === "-k") out.key = String(next() || "");
    else if (a === "--check") out.check = String(next() || "");
    else if (a === "--help" || a === "-h") usage(0);
    else { console.error("不认识的参数：" + a); usage(1); }
  }
  return out;
}

function planOf(text) {
  const t = String(text || "").toUpperCase();
  if (t === "1M" || t === "M" || t === "MONTH" || t === "MONTHLY" || t === "MONTHLY-30D") return "1M";
  if (t === "1Y" || t === "Y" || t === "YEAR" || t === "YEARLY") return "1Y";
  if (t === "LIFE" || t === "LIFETIME" || t === "FOREVER" || t === "永久") return "LIFE";
  return "";
}

function randomId() {
  return crypto.randomBytes(3).toString("hex").toUpperCase();
}

function loadKey(file) {
  if (!fs.existsSync(file)) {
    console.error("找不到私钥：" + file);
    console.error("先在本机生成（只需一次）：");
    console.error("  openssl ecparam -name prime256v1 -genkey -noout | openssl pkcs8 -topk8 -nocrypt -out secrets/pro-signing-key.pem");
    process.exit(2);
  }
  const pem = fs.readFileSync(file);
  const key = crypto.createPrivateKey(pem);
  if (key.asymmetricKeyType !== "ec") {
    console.error("这把私钥不是 EC 密钥（需要 P-256 / prime256v1）");
    process.exit(2);
  }
  const pub = crypto.createPublicKey(key);
  const jwk = pub.export({ format: "jwk" });
  const curve = jwk.crv;
  if (curve !== "P-256") {
    console.error("这把私钥的曲线是 " + curve + "，需要 P-256（prime256v1）");
    process.exit(2);
  }
  const x = Buffer.from(jwk.x, "base64url").toString("hex");
  const y = Buffer.from(jwk.y, "base64url").toString("hex");
  const fp = crypto.createHash("sha256").update(Buffer.from("04" + x + y, "hex")).digest("hex");
  return { key: key, x: x, y: y, fingerprint: fp };
}

/** 生成一个码：载荷文本原样签名，签名取 r||s（ieee-p1363，64 字节） */
function makeCode(keyInfo, plan, exp, id) {
  const payload = Pro.CODE_PREFIX + "-" + plan + "-" + exp + "-" + id;
  const sig = crypto.sign("sha256", Buffer.from(payload, "ascii"), {
    key: keyInfo.key,
    dsaEncoding: "ieee-p1363"
  });
  if (sig.length !== 64) throw new Error("签名长度异常：" + sig.length);
  const code = Pro.buildCode(payload, sig);
  const check = Pro.verifyCode(code, {
    publicKey: { x: keyInfo.x, y: keyInfo.y },
    now: new Date()
  });
  if (!check.ok) throw new Error("自检失败：" + check.reason);
  return code;
}

function main() {
  const args = parseArgs(process.argv);
  const keyFile = args.key || process.env.PRO_SIGNING_KEY || path.join(ROOT, "secrets", "pro-signing-key.pem");
  const keyInfo = loadKey(path.resolve(ROOT, keyFile));

  if (args.check) {
    const res = Pro.verifyCode(args.check, {
      publicKey: { x: keyInfo.x, y: keyInfo.y },
      now: new Date()
    });
    console.log(JSON.stringify(res, null, 2));
    process.exit(res.ok ? 0 : 1);
  }

  if (!args.plan) usage(1);

  const plans = args.plan === "all" ? ["1M", "1Y", "LIFE"] : [planOf(args.plan)];
  if (!plans[0]) {
    console.error("不认识的计划：" + args.plan + "（可用 1m / 1y / life / all）");
    process.exit(1);
  }

  const lines = [];
  const stamp = new Date();
  const rows = [];
  plans.forEach(function (plan) {
    let exp;
    if (plan === "LIFE") exp = "00000000";
    else if (args.exp) {
      exp = Pro.dateToStamp(args.exp);
      if (!exp) { console.error("--exp 要写成 YYYY-MM-DD"); process.exit(1); }
    } else {
      const days = args.days != null && !Number.isNaN(args.days) ? args.days : Pro.PLANS[plan].days;
      exp = Pro.addDaysStamp(days, stamp);
    }
    const id = args.id || randomId();
    const code = makeCode(keyInfo, plan, exp, id);
    rows.push({ plan: plan, exp: exp, id: id, code: code });
  });

  const out = args.out ? path.resolve(ROOT, args.out) : "";
  const header = [
    "青鸟 · 英语陪读 —— Pro 激活码",
    "生成时间：" + stamp.toISOString(),
    "公钥指纹：" + keyInfo.fingerprint,
    ""
  ];
  rows.forEach(function (r) {
    const name = Pro.PLANS[r.plan].name;
    const line = name + "（" + Pro.expText(r.exp) + "，码号 " + r.id + "）";
    console.log(line);
    console.log(r.code);
    console.log("");
    lines.push(line, r.code, "");
  });

  if (out) {
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, header.concat(lines).join("\n"), "utf8");
    console.log("已写入：" + out);
    console.log("（这个文件只留在本机，别提交到仓库）");
  }
}

main();
