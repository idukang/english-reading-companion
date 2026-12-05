## 青鸟 v1.9.0

> 青鸟 · 英语陪读 · English Reading Companion

这一版加入 **青鸟 Pro**：用**离线签名激活码**解锁“不限量”的进阶功能，零服务器、零平台抽成、不用账号、不联网校验。核心阅读（书库、点读、查词、生词本、读后问答）仍然永久免费，没买 Pro 也能正常读、正常听。覆盖安装即可，学习记录、生词本、档案设置与签名都不变。

### 👑 青鸟 Pro

- **免费版（开箱即用）**：分级书库、点读复读、离线词库与生词本；外教对话每天 5 轮；🔎 分步精读每天 2 次；句型闯关第 1 关；自定义导入文章最多保留 2 篇。
- **Pro（激活后）**：外教对话不限轮数；外教学习记忆小本本；分步精读不限次数与逐词高亮；句型闯关第 1–3 关全解锁；导入自定义文章不限篇数；学习记录 / 生词本 / 记忆本一键导出 JSON 备份；专属「PRO」徽章与会员中心。
- **会员中心**（顶部「PRO」徽章或「设置 → 青鸟 Pro」）：当前状态（免费 / 月卡 / 年卡 / 永久、到期日或永久标识）、今日额度、权益对比表、激活码输入框、获取方式说明、学习数据备份与常见问题。
- **碰到额度不会打断正在做的事**：达到免费上限时弹出轻量说明面板（为什么、Pro 多了什么、去会员中心），输入框里已经打好的字会保留；阅读、点读、朗读、查词完全不受影响。
- **额度规则**：外教对话与分步精读按手机本地日期每天 0 点重置；额度是设备级的，换学习档案不会刷新。自定义文章按总篇数算，免费版已有的文章不会被删。

### 🔐 离线激活码怎么工作

- **非对称签名**：激活码用 ECDSA P-256 / SHA-256 私钥签名，App 里只放**公钥**；私钥留在开发者本机（`secrets/pro-signing-key.pem`，已 gitignore，永不进仓库、不进 APK）。
- **码格式**：`QNPRO1-<1M|1Y|LIFE>-<YYYYMMDD 到期日，永久为 00000000>-<6 位码号>.<签名>`。整段载荷原样参与签名，改计划、改到期日、改码号都会验签失败。
- **纯 JS 实现**：SHA-256 与 P-256 验签都是自研纯 JS（`assets/www/pro.js`），不依赖 `crypto.subtle`、不引入第三方加密库；在 Android WebView（`file://` / `appassets.androidplatform.net` 两种来源）、旧 WebView 和 jsdom 测试环境里行为一致。每次激活只需几毫秒。
- **只升不降**：已有永久会员时再贴月卡，保留永久；月卡换年卡正常升级。码不绑定设备，换手机用同一个码重新激活即可。
- **生成器**：`scripts/gen-pro-code.js`（只在开发者本机跑），支持 `--plan all|1m|1y|life`、`--days`、`--exp`、`--id`、`--out`、`--check`；生成的码会先自检一遍再输出。
- **老实说**：这是离线授权，不是防破解系统；它挡的是随手转发激活码，挡不住有人改自己的本机存储。所以没有加联网校验、没有绑定硬件、也没有收集任何设备信息。

### 🐞 顺手修掉的问题

- **v1.8.0 的分步精读在真机上会报错**：`index.html` 当时漏了 `<script src="stepsync.js">`，文件虽然打进了 APK，页面却没有加载，点「🔎 分步精读」会抛 `StepSync is not defined`。v1.9.0 已补上脚本引用，并加了对应的加载检查。

### 工程与边界

- 新增 `app/src/main/assets/www/pro.js`（纯函数：SHA-256、P-256 验签、激活码解析与规范化、会员状态、每日额度、权益文案），不碰 DOM、不联网。
- 新增 `scripts/gen-pro-code.js`（Node 脚本，用本机私钥签码并自检）；`.gitignore` 增加 `secrets/`。
- 界面：顶栏 PRO 徽章、设置页 Pro 卡片、会员中心页、升级提示面板、备份导出面板、对话页免费额度小标签、记忆本锁定卡、闯关「Pro 专享」标记、自定义文章篇数提示。
- **测试**：新增 `tests/pro.test.js` 38 项，总计 **167 项** jsdom 测试全部通过。覆盖合法 / 篡改 / 格式错 / 过期 / 计划矛盾、SHA-256 固定向量、粘贴容错、激活与只升不降、过期记录、清除、每日额度与跨天重置、Pro 不限量，以及对话 / 分步精读 / 自定义文章 / 闯关关卡 / 记忆本 / 备份导出 / 会员中心激活流程 / 持久化 / 返回导航。
- 版本：`versionCode = 15`、`versionName = 1.9.0`（`app/build.gradle.kts`、`package.json`）。
- 未修改 `.github/workflows/*.yml`；仍由 `scripts/ci-build.sh` 编译正式签名 Release 并发布 `EnglishReadingCompanion-v1.9.0.apk` 与 `SHA256SUMS.txt`。

### 合规与致谢

- 无新网络请求、新权限、新依赖、新埋点：激活码只在本机验签，会员状态与额度只写本机 `localStorage`。仍然只在「联网查词」和你自己配置的 AI 接口时联网。
- 以往各版的致谢继续有效：**[wy51ai/edulab](https://github.com/wy51ai/edulab)**（Apache-2.0，分步精读的交互设计）、**[byoungd/up](https://github.com/byoungd/up)**（CC BY-NC 4.0 / MIT，四项训练的方法论）、**[pretzelai/openlingo](https://github.com/pretzelai/openlingo)**（MIT，CEFR 词库与记忆本灵感）、**[Lucian UX/UI Prompt](https://github.com/Seokwoooo/lucian-uxui-prompt)**（MIT，交互风格）、**[Sherpa-ONNX](https://github.com/k2-fsa/sherpa-onnx)** 与 SenseVoiceSmall / Silero VAD / Supertonic 模型、**AndroidX**（Apache-2.0，FileProvider）。本版没有引入任何新的上游代码；P-256 / SHA-256 按 FIPS 186-4 / FIPS 180-4 公开标准自行实现。

**保持不变的**：SenseVoiceSmall + Silero VAD 离线识别与打断、Supertonic 离线神经音色、分级书库与点读、SRS 生词本、CEFR 分级词库与三种闯关玩法、梯子模式、主动回忆、外教卡壳修复、应用内更新、三套主题与三档字号。

> 说明：容器里没有安卓真机。会员中心的布局、激活码粘贴与长按复制、备份 JSON 的复制与保存、免费额度提示在不同字号 / 主题下的手感，都要你在手机上验收；逻辑与 DOM 行为已由 167 项 jsdom 测试覆盖。
