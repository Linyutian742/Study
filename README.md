# 知芽 · 人教版单元讲解（Cloudflare Workers 版）

一个 Worker 同时承担静态站点、问答服务与额度守门人。**不需要服务器，不需要 Python，不需要任何 API Key、令牌、密钥文件或配置步骤**：凭证由 Cloudflare 通过 `[ai]` 绑定在平台侧注入。

## 仓库里有什么

解压后**看到的就是要上传到 GitHub 的全部文件**（根目录即仓库根，没有外层文件夹）：

```
.gitignore                     ← 隐藏文件，上传时别漏
.github/workflows/deploy.yml   ← 可选 GitHub Actions 路径，手动触发
README.md                      ← 本文件
wrangler.toml                  ← Worker + Static Assets + Workers AI 官方配置
package.json                   ← dev / dry-run / deploy
src/index.js                   ← 唯一 Worker 入口：export default { fetch(request, env, ctx) }
public/                        ← 唯一会被静态直出的目录
  index.html                   ← UA 分发入口（?desktop=1 强制电脑版）
  ai-learning-design.html      ← 电脑版
  mobile.html                  ← 手机版
  shared.js                    ← 540 个单元讲解数据 + 辨析规则（两页共用）
  bridge.js                    ← 前端中性消息桥接层
test/
  server.mjs                   ← 本地 CF 等价环境，部署前自测，不参与部署
  browser-test.py              ← 浏览器级验证，不参与部署
```

**没有 config 目录，没有密钥模板，没有密封文件，没有演练脚本，没有任何凭证字面量。** `wrangler.toml` 的 `[vars]` 只有两个非密钥运行参数（`CF_MODEL`、`CACHE_TTL`）。

## 一、上传到 GitHub

1. 新建**空仓库**（不要勾 Add README / .gitignore / license），分支名 `main`。
2. 解压本压缩包，把**里面所有文件**上传到仓库根目录，包括隐藏的 `.gitignore` 和 `.github` 文件夹（Windows 打开"显示隐藏的项目"；macOS 用 `⇧⌘.`）。推荐命令行，隐藏文件不会漏：
   ```bash
   git clone https://github.com/<你>/<仓库>.git
   cd <仓库>
   # 复制解压出来的全部内容（含 .gitignore、.github）
   git add -A && git commit -m "init: zhiya cloudflare worker" && git push
   ```
3. 确认仓库根有 `wrangler.toml`，且 `public/`、`src/` 是同级目录。

## 二、连接 Cloudflare（Workers Builds，一次成功）

控制台 → **Workers & Pages** → **Create application** → **Import a repository** → 选 GitHub 账号与仓库：

| 设置项 | 填法 |
|---|---|
| **Worker name / 项目名称** | **`zhiya-learning`** —— 必须与 `wrangler.toml` 的 `name` 完全一致，否则构建失败 |
| Root directory / Path | 留空（默认 `/`） |
| Build command | `npm install`，或留空（本项目无编译步骤） |
| Deploy command | `npx wrangler deploy`（默认即可） |
| Preview command | `npx wrangler preview`（默认即可） |
| API token | 默认由 Cloudflare 自动生成 |
| Variables and Secrets | **不用加任何东西** |

点 **Save and Deploy**。Workers Builds 克隆仓库、按 `package.json` 的 Wrangler 版本装依赖、执行默认部署命令，并应用 `wrangler.toml` 的 `assets`、`ai`、`vars`、`observability`。构建完成后访问 `https://zhiya-learning.<你的子域>.workers.dev/`，手机 UA 自动进手机版，直接在小芽里问一句即可。

自检：`https://<你的域名>/api/status` 返回 `{"ok":true,"ready":true}` 即成功（这是给部署者手动查验的，前端不会调用）。

`.github/workflows/deploy.yml` 是**手动触发**的备用路径，不配 secrets 也不会有失败构建；用它需在仓库 Actions secrets 里加 `CLOUDFLARE_API_TOKEN`（可选 `CLOUDFLARE_ACCOUNT_ID`）。

## 三、前端为什么看不到任何接口

- 页面、教材数据、桥接层里**没有** API Key、令牌、Account ID、网关地址、模型名、服务商名、端点列表、`/chat/completions`、`/models`、`/cf/v1`、`/openapi/v1`，也没有"连接 AI / 检测端点 / 服务端体检 / 切换服务商 / 填写令牌"这类设置界面。
- 前端只剩一条同源中性消息路径 **`/ask`**：发 `{q, history, ctx}`，收 `{reply}`，`ctx` 是当前年级/学科/册别/单元/教材内容/学段。系统提示词、模型选择、缓存、重试、熔断全部在 Worker 内完成。
- 失败只回一个中性信号，前端提示"小芽暂时没能回答，请稍等几秒再问一次"，不带 HTTP 状态、上游错误或配置字样。
- 电脑版与手机版共用一个 `public/bridge.js`；原设置面板、端点状态卡、体检/检测按钮已从两页移除。
- 运维自检 `/api/status` 与 `/api/probe` 只给部署者手动查验，前端**不会调用**（浏览器级测试已断言请求列表里没有它们）。

## 四、额度账本：每次调用都算数

唯一消耗模型推理的路径只有**真实问答**：

| 场景 | 消耗 |
|---|---|
| 页面 / 540 单元讲解 / 辨析卡 / 目录 / 全景 / 桥接层 | assets 边缘直出，**0 次 Worker、0 次推理** |
| 打开设置、切换服务商、检测端点、服务端体检 | 前端已无这些入口；运维体检结果缓存 24h，最多 1 次极短探针 |
| 同一问题重复提问 | **0 次**：SHA-256(模型 + 系统提示词 + 当前问题) 命中 Cache API 24h |
| 并发相同问题 | **1 次**：in-flight Promise 合并 |
| 容量不足 / 503 | **最多 2 次**（换 1 个备用模型），随后 60s 熔断跨 isolate 零推理 |
| 每次推理 system prompt / 输出上限 | 约 200 字 / 420 tokens（页面要求 300 字内） |

Cache API 存成功结果 24h、失败结果 60s、体检结果 24h、熔断标记 60s；`/api/status` 带 300s 边缘缓存；`ctx.waitUntil` 后台写缓存不拖慢响应。缓存键归一到「模型 + 系统提示词(含当前单元上下文) + 最后一条问题」——多轮历史仍完整发给模型，但重复提问不重复烧额度，换单元/换问题自然成为新键。

## 五、功能对照

| 功能 | 状态 |
|---|---|
| 柔光玻璃拟态三栏 / 手机单列排版 / UA 自动分发 / `?desktop=1` | 保留 |
| 1–9 年级、九科、540 个教材单元、每单元「讲什么」 | 保留（`public/shared.js` 两页共用） |
| 左栏目录含概要；中间选中单元讲解 + 三张易错辨析卡 + 内容要点 + 教材版本说明 + 前后衔接 + 册别概览 | 保留 |
| 手机目录 chips、折叠单元目录、四格 tab | 保留 |
| 小芽问答（引导模式、多轮上下文、进度提示、中性失败兜底） | 保留，由 `/ask` + Worker 完成 |
| 503 自动重试 + 备用模型切换 + 容量熔断 | 保留，收进 Worker，前端零感知 |
| 搜索、知识全景、AI 能力设计、设计规范、0 条学习数据口径 | 保留 |

代码层面：两页各约 100KB 的重复数据/规则抽成 `shared.js` 紧凑化，接入逻辑抽成 `bridge.js`；页面合计从 352KB 降到约 100KB，加 CF 自动 Brotli 后实际传输更小；后端是单文件标准 Worker。

## 六、部署前自测记录

```bash
npm install
PORT=8899 node test/server.mjs          # 本地 CF 等价环境
TEST_BASE=http://127.0.0.1:8899 python3 test/browser-test.py
```

`test/server.mjs` 用 Node 模拟 assets 直出、AI binding 与 Cache API；`browser-test.py` 是 Playwright 验证。已通过：前端零接口痕迹与凭证字面量扫描、静态零调用、体检缓存、540 单元与辨析卡、首次/重复/并发/换单元问答的额度行为、容量 ≤2 次与熔断、中性失败兜底、响应无凭证泄露、搜索与全景、手机 UA 分发与聊天，两端 0 运行时错误。
