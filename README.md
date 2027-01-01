# 萤窗 · 人教版单元讲解（Cloudflare Workers 版）

网站正式名称：**萤窗**。界面为 12 列栅格分页版（原样保留，未改动任何 HTML / CSS 视觉层），功能层由 `public/app.js` 接管，教材数据来自 `public/shared.js`。

> `wrangler.toml` 里的 `name = zhiya-learning` 是 **Cloudflare 部署标识**，不是网站名称；CF 控制台的 Worker 名称必须与它一致，改名会导致构建失败。网站显示名、标题、品牌字、答疑称呼全部已是「萤窗」。

## 目录

```
wrangler.toml                  Worker 配置（assets / ai / durable_objects / migrations / vars / observability）
package.json                   Wrangler 版本与部署命令
src/index.js                   Worker：Durable Object 数据库 + 中性账户入口 + /ask + 额度守门
public/index.html              萤窗界面（原文件 + 两行脚本引用，其余字节未改）
public/shared.js               最新版人教版 / 统编 540 个教材单元讲解 + 辨析规则
public/app.js                  功能层：下钻、真实账户、会员订单、答疑、分区、暂未开放
.github/workflows/deploy.yml    手动触发的备用部署路径（不配 secrets 也不会红）
test/                          本地 CF 等价环境（含 SQLite）与浏览器级自测
```

## 一键上传（Windows）

解压后**双击仓库根目录的 `Update.bat`** 即可自动完成：锁定脚本所在目录 → 检测 Git → 初始化/统一 `main` 分支 → 设置远程 `https://github.com/Linyutian742/Study.git` → 将脚本自身排除出版本库 → 提交变更 → 二次确认后强制推送到 `main`。推送成功后 CF 的 Workers Builds 会自动触发部署。

> 脚本会执行 `git push --force`，用本地历史覆盖远程 `main`，需要连续输入 `Y` 和 `YES` 两次确认；远程多出的提交会被删除且不可撤销。HTTPS 推送需已配置 GitHub 凭据或有效的 PAT。脚本本身由 `.gitignore` 排除，不会上传。

## 部署（GitHub → Cloudflare）

1. 新建**空** GitHub 仓库（不勾 README / license），把本目录**全部文件**放到仓库根（含隐藏的 `.gitignore`、`.github`）。推荐命令行，隐藏文件不会漏：
   ```bash
   git clone https://github.com/<你>/<仓库>.git
   cd <仓库>
   # 把解压出来的全部内容复制进来
   git add -A && git commit -m "init: yingchuang cloudflare worker" && git push
   ```
2. CF 控制台 → **Workers 和 Pages** → **创建应用程序** → **导入存储库**（或先建同名空 Worker，再到 **设置 → 构建 → 连接**）：

   | 设置项 | 填法 |
   |---|---|
   | **项目名称 / Worker 名称** | **`zhiya-learning`** —— 必须与 `wrangler.toml` 的 `name` 完全一致，否则构建失败 |
   | 根目录 | 留空（默认 `/`） |
   | 构建命令 | `npm install`，或留空 |
   | 部署命令 | `npx wrangler deploy`（默认） |
   | 构建变量和密钥 / 变量和机密 | **全部留空** |

   点 **保存并部署**。构建完成后访问 `https://zhiya-learning.<你的子域>.workers.dev/`，页面本身就是响应式的，手机直接可用；点右下角答疑按钮问一句即可。

**零密钥、零控制台建库**：Workers AI 凭证由 `[ai]` 绑定注入；账户与订单用的 Durable Objects SQLite 由 `[[migrations]]` 在部署时自动创建，**不需要先去控制台创建数据库、不需要填任何 database_id**。仓库里没有任何密钥文件、令牌或账户 ID，前端也看不到任何接口信息。

变量和机密保持留空即可正常使用。将来接真实收款通道时，才在 CF 控制台的「变量和机密」里添加 `PAY_MERCHANT_ID` 与 `PAY_SIGN_SECRET` 两个**加密类型的机密**（不写进仓库、不写进 `wrangler.toml`）；配上后下单会返回带 HMAC 签名的支付参数，`/pay/notify` 回调验签代码已写全。未配置时订单走「账号内确认」。

## 功能对照

| 功能 | 落点 |
|---|---|
| 分区 → 年级 → 科目 | 「修改教材」弹层 / 注册流程依次选分区、年级、册次；教材内容顶部按年级列出实际开设科目 |
| 人教版九科开课口径 | 1–2 年级 3 科、3–6 年级 4 科、7 年级 7 科、8 年级 8 科、9 年级 9 科；英语三起，物理八上起，化学九上起，地生九年级为结业回顾 |
| 540 个教材单元 | 左侧本册目录（含每单元讲什么）、中间讲解与五类标签、易错辨析、前后衔接、内容速览、换个说法 |
| 课外知识 / 古诗 | 收进每个学段的「语文」里，作为两个附加标签，样式预览，点击提示暂未开放 |
| 兴趣分区 | 设置弹层可切换，工作台显示样式预览，暂未开放 |
| 拍照上传批改作业 | 复习闭环第一格可点，弹出上传样式面板，明确「暂未开放」，不保存任何图片 |
| AI 答疑 | 右下角对话接同源中性 `/ask`，携带年级、学科、册别、当前单元讲解与人教版约束；引导模式先给思路 |
| 注册 / 登录（真实可用） | 账户名 + 密码，PBKDF2-SHA256 十万次迭代 + 随机盐，只存不可逆哈希；会话是数据库里的随机令牌，Cookie 为 HttpOnly / SameSite=Lax / Secure；换设备登录沿用账号里的教材设置 |
| 会员购买与权益（真实可用） | 下单 → 订单落库 → 账号内确认 → 会员到期时间落库；完整家长周报、导出、打印复习卷、多孩权益按会员状态真实解锁；免费版每月 3 次导出额度由数据库计数 |
| 支付通道（代码已写全） | 商户下单签名与 `/pay/notify` 回调 HMAC 验签完整实现；未配置商户凭证时走账号内确认，配置后自动切换 |
| 个人中心 | 显示真实账号名、会员状态与到期日；教材设置写入账号；导出为文本文件；可清除本机设置、退出登录；不写任何学习行为数据 |

**额度守门**：静态资源与 540 单元数据由 assets 直出（0 次 Worker，仅 1 次会话校验）；相同问题命中后端缓存（0 次推理）；并发合并；容量繁忙最多换 1 个备用模型并 60s 熔断；前端同问题 60s 内不重复发请求。账户、订单、权益读写不消耗任何 Workers AI 推理额度。唯一消耗推理的路径是真实的 `/ask` 问答。

## 「忽然变成很旧的界面 → 刷新后纯白屏」的诊断

**先给结论**：这是 **CF 部署版本 / 缓存层**的现象，不是前端代码逻辑 bug。本地三套回归、`wrangler deploy --dry-run` 均通过，交付包里的 HTML/CSS/JS 是完整的。

### 一条硬证据能分流

`body` 背景色写在 HTML 内联 `<style>` 里（`rgb(245,241,232)` 米色）。我实测过**把 `shared.js` 和 `app.js` 全部删掉**（等价于版本错配时脚本 404 的最坏情况）：页面仍是米色、0 运行时错误。所以：

> **纯白屏 = HTML 响应本身没到或为空**，属于资源层 / 网络层，不是渲染层或 JS 层问题。

### 最可能的机制（按可能性排序）

1. **Version skew（版本倾斜）**：CF 官方明确说明，每个 Worker 版本各有自己的静态资源清单，浏览器拿 HTML 和拿 JS 是**两次独立请求，可能落到不同版本**；部署变更传播到全球各节点需要时间，即使 100% 流量也一样。上传文件不会补进其他版本的清单。这正好解释「忽然变成很久之前第一版界面」——某个边缘节点仍在用早期版本的清单。
2. **平台侧 manifest 卡顿**：Cloudflare 官方 issue 与社区都有「`wrangler deploy` 报成功、新版本 100% 生效，但边缘仍服务旧 asset manifest，新文件 404、`CF-Cache-Status: HIT`，purge / `?v=2` / 无痕窗口都无效」的案例，部分会自行恢复。你之前还经历过 10021 部署失败与多次重试，版本列表较杂，更容易踩到。
3. **自定义域名额外缓存层**：`linyutian742.kdns.fr` 是第三方动态 DNS 域名，CF 前面若有额外代理 / Cache Rules，可能覆盖 CF Static Assets 默认的 `Cache-Control: public, max-age=0, must-revalidate`（默认带 ETag，每次重新校验）。

### 立刻可做的排查（按顺序）

1. **CF → 部署 → 查看构建历史**：确认最后一条是 `Deployed zhiya-learning`，而不是 10021 或其他报错。部署失败时静态资源可能已上传但版本不接流量，线上继续跑旧版。
2. **访问 `/version.txt`**：本包新增的版本自检标记，列出 4 个文件的 sha256 前 16 位与字节数。把它和本地 `public/version.txt` 比对——**一致**说明边缘在正确版本；**不一致或 404** 说明服务的是旧版本清单，直接印证第 1/2 条，不用再猜前端。
3. **用 `workers.dev` 原始域名对比**：`https://zhiya-learning.<子域>.workers.dev/`。原始域名正常、自定义域名异常 → 问题在域名/缓存层；两个都异常 → 问题在 Worker 部署版本。
4. **Purge Everything**（CF → 缓存 → 配置 → 清除所有内容）+ Safari 设置里清除网站数据，再强制刷新。
5. 仍卡旧版：**Deployments → Rollback** 到上一个正常版本，或本机 `npx wrangler deploy` 重新推一次，等几分钟让部署传播完成。

### 本包新增的两处低风险加固（不动界面、不增 Worker 调用）

| 文件 | 作用 |
|---|---|
| `public/_headers` | 显式声明 `/`、`/*.html`、`/*.js`、`/version.txt` 都是 `max-age=0, must-revalidate`，对抗域名侧可能存在的长缓存覆盖。CF 原生支持，由边缘静态直出，**0 次 Worker 调用、0 次推理** |
| `public/version.txt` | 版本自检标记，静态直出，随时可查线上到底是哪一版 |

`_headers` 本身不会被当作静态资源对外提供；本地等价环境已按 CF 默认头行为对齐（`max-age=0` + ETag + `_headers` 返回 404），并加入了对应回归断言。

## iOS Safari 白屏排查与兼容加固

**结论**：不是「对苹果浏览器整体不兼容」。用 iPhone 视口 + iPhone Safari UA 实测，页面正常渲染、0 运行时错误；前端也没有使用 Safari 不支持的新 JS 语法。

但原 CSS 有三处 iOS 专属脆弱点，已加固（对现代浏览器**零像素差异**，桌面与手机视口加固前后逐像素比对一致）：

| 位置 | 问题 | 加固 |
|---|---|---|
| `.app{height:100dvh}` | 这是 `.app` **唯一**高度来源；iOS Safari 15.4 才支持 `dvh`，不识别时整条声明被丢弃，容器高度塌陷，配合 `overflow:hidden` 会把所有 `absolute` 子元素裁光 | `height:100vh;height:100dvh;` 回退链 |
| `.slide{inset:0}` | iOS Safari 14.1 才支持 `inset` | 补 `top/right/bottom/left:0` 回退 |
| `backdrop-filter` | iOS Safari 需要 `-webkit-` 前缀才生效 | 4 处加 `-webkit-backdrop-filter` |

模拟「浏览器不识别 dvh」的回归测试已加入 `test/verify.py`（`dvh 不被识别时 100vh 回退生效`）。

**纯白屏（连米色底色都没有）通常不是 CSS 问题**：`body` 背景写在内联 `<style>` 里，HTML 只要返回就该是米色。纯白更可能是 HTML 根本没到、或资源 404、或部署尚未成功。按此顺序排查：

1. CF → 部署 → 查看构建历史，确认最后是 `Deployed zhiya-learning` 而不是 10021/其他报错；
2. 手机浏览器直接访问 `/api/status`，应返回 `{"ok":true,...}`；再访问 `/shared.js`、`/app.js` 应返回 JS 源码（不是 403/404/JSON 错误）；
3. 强制刷新（Safari：长按刷新 → 请求桌面网站开关切一次，或设置里清网站数据），排除 CDN / 浏览器缓存的旧版本。

## 部署失败 10021：`DurableObject is not defined`

**症状**：`npx wrangler deploy` 上传静态资源、列出全部绑定后，最后一步 Cloudflare API 校验报 `Uncaught ReferenceError: DurableObject is not defined [code: 10021]`，部署失败，线上继续跑旧版本。

**根因**：`src/index.js` 顶层写了 `export class YingchuangDB extends DurableObject`。在 `compatibility_date = 2026-12-25` 的新 runtime 中，`DurableObject` 基类**不是全局对象**，必须从 `cloudflare:workers` 显式导入：

```js
import { DurableObject } from "cloudflare:workers";
```

`class ... extends X` 的 X 在模块顶层求值时就会立即解析，所以 CF 部署前的脚本校验直接抛 ReferenceError。本地等价环境此前用 `globalThis.DurableObject = ...` 注入了同名全局，**掩盖了 runtime 差异**，才出现「本地正常、部署失败」。`wrangler deploy --dry-run` 只打包不执行顶层，也拦不住这类错误。

**修复**：源码加显式导入；等价环境改用 `node:module` 的 `register()` + `test/cf-loader.mjs` 把 `cloudflare:workers` 映射到 `test/do-shim.mjs`，加载的 Worker 源码与线上完全一致，且不再注入任何全局对象——今后漏 import 会本地启动即报错。

`wrangler deploy --dry-run` 产物 `dist/index.js` 第 5 行为 `import { DurableObject } from "cloudflare:workers";`，第 174 行为 `var YingchuangDB = class extends DurableObject`，与线上日志报的 `bundle/index.js:173` 正好对应。

## Workers 与 Pages 怎么选

本项目**必须用 Workers**：需要 Durable Objects（账户/会话/订单）、Workers AI 绑定、单一 `fetch` 入口分派 `/u` 与 `/ask`。官方已明确「新的静态站与全栈应用从 Workers 起步」，Pages 仍受支持但不再是新功能投入方向；Workers 相比 Pages 多出 Durable Objects、Cron Triggers、更完整的可观测性等能力。

| | Cloudflare Workers（本项目） | Cloudflare Pages |
|---|---|---|
| 本质 | 一个 Worker 脚本 + 可选的 `[assets]` 静态资源，同一次部署 | Git 驱动的静态站托管，产物由 `pages_build_output_dir` 指定 |
| 动态逻辑 | `export default { fetch(request, env, ctx) }` 单入口自己分派 | `functions/` 文件路由（`onRequestGet` 等）或 `_worker.js` 高级模式 |
| 绑定 | 一等公民：AI / Durable Objects / KV / R2 / D1 / Queues，`wrangler.toml` 里声明 | 可在控制台绑定，但**不能在 Pages 项目内创建和部署 Durable Object**，得先有独立 DO Worker |
| 静态请求 | 命中 assets 直接由边缘返回，**不执行 Worker、免费且不限量** | 静态请求同样免费不限量 |
| 状态/实时 | DO 强一致 SQLite、原生 WebSocket、Cron、Queue | 受限，WebSocket 需 Advanced Mode |
| 部署 | `npx wrangler deploy`（Workers Builds 连 Git 后自动跑） | Git push 自动构建，内置预览部署与一键回滚 |
| 适合 | 全栈应用、API、有账户/订单/状态、要精细控制路由 | 纯静态站、博客文档、Jamstack、几乎零配置 |

**为什么之前会"部署成功但小芽答不了"**：日志里出现 `pages_build_output_dir ... Skipping file`、`No functions dir at /functions found`、`Assets published!`，说明那次走的是 Pages 分支，`wrangler.toml` 的 `assets`/`ai`/`durable_objects` 全被跳过，只上传了静态文件。判断口诀：日志有 `Total Upload` + `Your Worker has access to the following bindings` → Worker 路径；有 `Assets published!` → Pages 路径。

## 后端重写（v2.1-core）

`src/index.js` 全量重写，**前端三个文件逐字节未动**，对外契约（`/u` 全部动作、`/ask`、`/pay/notify`、`/api/status`、`/api/probe`）与返回结构一致。

| 优化 | 重写前 | 重写后 |
|---|---|---|
| `/u` 的 `me` 总览 | 5 次 DO 往返 | **1 次** |
| 订单确认 `pay` | 7 次 DO 往返 | **1 次** |
| 免费额度 `use` | 4 次 DO 往返 | **1 次**（单条 UPSERT 原子计数） |
| 登录 `login` | 4 次 DO 往返 | **2 次**（PBKDF2 校验必须留在 Worker 侧） |
| 其余 `/u` 动作 | 2 次 | **1 次** |
| 会话校验 | Worker 侧单独往返 | 下沉到 DO 内，随动作一次完成 |
| `/ask` 缓存键 | 复制并倒查消息数组 | 直接用当前问题，省去数组遍历 |
| 后端主文件 | 437 行 / 21.69 KiB | 362 行 / 19.17 KiB |

DO 层改为声明式动作表，订单激活、用量计数在单次往返内原子完成；支付回调的 HMAC 验签 subject 按订单方案生成，与下单签名一致。额度守门一律保留：静态直出、相同问题 0 推理、并发合并、容量最多 2 次推理并 60s 熔断、体检 24h 缓存。

专项自测：`python3 test/verify_backend.py`（30 项，含往返次数、契约、熔断、验签、免费额度上限）。

## 空状态口径

原界面里写死的演示学习数据（错题 12 / 复测 9 / 待复习 3、示例家长周报、三条演示复习记录）**不属于任何账户**，是静态文案。现由功能层统一置为空状态：统计全为 0、周报显示「暂无数据」、记录列表显示「暂无记录」。**未登录与刚注册的新号都不会出现虚构的学习行为数据**；教材单元讲解属于静态教材内容，无需登录即可阅读，两者不要混为一谈。会员订单、导出次数和权益状态是真实功能数据，由 Durable Objects 按账户存储。

## 已修复的界面问题

右侧分页索引原本是 9 个 8px 圆点，但按钮内的中文标签没有隐藏，被压成逐字竖排、互相叠成一列。

**两层修复**：① CSS 把圆点内 `<span>` 设为仅屏幕阅读器可见；② 结构层直接移除 9 个按钮内的文字节点，改用 `aria-label` 保留可访问名称。第二层是根治——即使 CDN 仍缓存旧 CSS，页面里也**没有文字可以渲染**，不可能再出现竖排挤字。圆点位置、大小、激活态、点击换页交互与移动端隐藏规则一律不变。

如果线上仍看到旧版那一列文字，说明浏览器/CDN 缓存了修复前的 HTML：推完新包后强制刷新（Ctrl+F5）或等缓存过期即可。

## 预览版

`yingchuang-preview.html` 是单文件预览：界面、功能、下钻与正式版一致，但数据库与 AI 推理改成本地虚拟过程（注册会出现「虚拟账户」提示、答疑有分阶段气泡），**双击即可打开、不发任何网络请求**。

## 本地预览与自测

直接双击 `public/index.html` 也能看界面和数据下钻（AI 答疑需要同源后端，失败会给出中性提示）。完整自测：

```bash
npm install
PORT=8899 node test/server.mjs          # 模拟 CF assets / AI binding / Cache API
python3 test/verify.py                   # 浏览器级 13 组验证（含账户/订单/权益）
python3 test/verify_preview.py           # 预览版等价验证
python3 test/verify_backend.py           # 后端重写专项验证（30 项）
npm run dry-run                          # 建议部署前跑一次，不上传
```
