# 依赖升级与供应链安全收尾（CodiMD 2.6.0）

范围：`package.json` / `package-lock.json` / `lib/**` / `app.js` / `webpack.*.js` / `babel.config.js` / `.nvmrc` / `bin/**`。
未触碰 `public/**`（含 `public/build`）；未提交 git。

registry 一律用 `https://registry.npmjs.org/`：当前 `package-lock.json` 里 `npmmirror` 出现 0 次，`resolved` 全部指向 `registry.npmjs.org`。

## 1. audit 数字对比

命令：`npm audit --json --registry=https://registry.npmjs.org/`（基线为改动前同一命令的输出）

| 口径 | 指标 | 基线 | 最终 | 变化 |
| --- | --- | --- | --- | --- |
| 生产依赖（`--omit=dev`） | critical | 14 | **2** | -12 |
| | high | 43 | **18** | -25 |
| | moderate | 21 | 14 | -7 |
| | low | 10 | 6 | -4 |
| | total | 88 | **40** | -48 |
| 全部依赖（含 dev） | critical | 25 | **12** | -13 |
| | high | 98 | **79** | -19 |
| | moderate | 73 | 67 | -6 |
| | low | 18 | 14 | -4 |
| | total | 214 | **172** | -42 |

生产口径剩下 2 个 critical：`sequelize`（5.x 全系无修复版本）和 `xmldom`（经 passport-twitter，该包已停止维护）。两个都不是"再升一版就能清零"的问题，理由见第 5 节。

## 2. 直接依赖升级表

版本均以 `npm view` 核实过，不是照抄任务清单。未列出者表示保持原版本。

| 包 | 旧 → 新 | 原因 | 改动文件 |
| --- | --- | --- | --- |
| express | 4.18.2 → 4.22.3 | XSS/开放重定向公告；仍是 4.x | `package.json` |
| body-parser | 1.20.2 → 1.20.9 | DoS 公告 | `package.json` |
| cookie | 0.4.x → 0.7.2 | cookie 解析加固 | `package.json` |
| cookie-parser | 1.4.4 → 1.4.7 | 跟随 cookie | `package.json` |
| morgan | 1.9.1 → 1.12.1 | 传递依赖更新 | `package.json` |
| ws | 7.1.1 → 8.23.1 | ReDoS/内存耗尽公告 | `app.js`（`new (require('ws').Server)({noServer:true})` 用法在 8.x 不变） |
| ejs | 2.6.2 → 3.1.10 | critical：模板注入与原型污染 | 无代码改动（`app.engine('ejs', ejs.renderFile)` 与 `include()` 语法在 3.x 兼容，25 个模板全部编译通过） |
| helmet | 3.20.0 → 7.2.0 | 旧版无维护 | `app.js`、`lib/csp.js` |
| markdown-it | 10.0.0 → 14.3.3 | DoS 公告（`<=14.3.2` 受影响） | `package.json`（服务端只 `md.render()`，12 条语料输出与 10.x 逐字节一致） |
| validator | 11.1.0 → 13.15.35 | ReDoS + URL 校验绕过 | `package.json` |
| moment | 2.29.4 → 2.31.0 | 常规加固 | `package.json` |
| sequelize | 5.21.13 → 5.22.5 | 5.x 最后一个版本（5.x 仍被审计标记，见残留风险） | `package.json` |
| mysql2 | 2.0.1 → 3.24.6 | critical：RCE/原型污染/认证降级；2.3.3 仍在受影响区间，必须到 3.24.6 | `package.json`（Sequelize 5 的 mysql 方言实测可加载，连接失败是真实的 ECONNREFUSED） |
| sequelize-cli | 5.5.1（不变） | 5.x 最高就是 5.5.1 | — |
| prom-client | 11.5.3 → 15.1.3 | 11.x 与 prometheus-api-metrics 4 的 peer 对齐 | `package.json` |
| prometheus-api-metrics | 2.2.5 → 4.0.0 | 2.x 的 peer 是 prom-client 11.x，与 15 冲突；4.x 默认导出仍是同一中间件工厂 | `app.js` 未改（`apiMetrics({metricsPath, excludeRoutes})` 签名不变） |
| i18n | 0.15.1 → 0.15.4 | 常规加固 | `package.json` |
| winston | 3.8.2 → 3.19.0 | 常规加固 | `package.json` |
| cheerio | 0.22.0 → 1.2.0 | 传递的 css-select/nth-check/lodash.pick 高危 | `lib/models/note.js`（只 `cheerio.load` + `$('h1')` + `.text()`，行为一致） |
| formidable | 2.1.1 → 3.5.4 | 2.x 不再维护 | `lib/imageRouter/index.js`（`files.image` 在 3.x 可能是单个 File 或数组，已兼容） |
| lodash | 4.17.21 → 4.18.1 | 代码注入/原型污染公告 | `package.json` |
| async | 3.2.4 → 3.2.6 | 常规加固 | `package.json` |
| core-js | 3.36 → 3.51 | 常规加固 | `package.json` |
| express-session | 1.16.2 → 1.19.0 | 会话中间件加固 | `package.json` |
| https-proxy-agent | 3.0.1 → 7.0.6 | 旧版依赖链 | `lib/auth/gitlab/index.js`（7.x 只导出命名导出 `{ HttpsProxyAgent }`，构造参数仍接受字符串 URL） |
| isomorphic-fetch | 2.2.1 → 3.0.0 | 传递的 node-fetch 高危 | `lib/auth/mattermost/index.js`（顺带删掉未声明的 `require('babel-polyfill')`，Node 22 不需要且该包根本不在依赖里，启用 Mattermost 登录时原本会直接抛错） |
| passport | 0.6 → 0.7.0 | 会话处理加固 | — |
| passport-facebook | 2.1.1 → 3.0.0 | 旧版依赖链 | — |
| passport-gitlab2 | 4.0.0 → 5.0.0 | 旧版依赖链 | 选项 `baseURL/clientID/callbackURL` 不变 |
| passport-google-oauth20 | 1.0.0 → 2.0.0 | 旧版依赖链 | — |
| passport-ldapauth | 2.1.3 → 3.0.1 | 旧版依赖链（3.x 是当前最高） | — |
| passport-oauth2 | 1.6.1 → 1.8.0 | 旧版依赖链 | — |
| passport-github | 1.1.0（不变） | npm 上最高就是 1.1.0，没有 2.x | — |
| socket.io | 2.2.0 → 2.5.1 | CORS 配置与未捕获 error 公告；2.x 内升级 | — |
| socket.io-client | 2.2.0 → 2.5.0 | 与 socket.io 2.5.1 对齐（2.x 最高 2.5.0） | — |
| minio | 7.1.1 → 7.1.4 | 仅跟随 lock（7.1.4 有上游 API 变更警告，实测回调式 `putObject` 仍可用） | — |

### 替换掉的包（不是升级）

| 旧包 | 新方案 | 原因 | 改动文件 |
| --- | --- | --- | --- |
| `request` | `axios@1` | request 已废弃，critical：SSRF，无修复版 | `lib/response.js`、`lib/web/middleware/checkVersion.js`、`lib/auth/github/index.js` |
| `scrypt-kdf` | `lib/scrypt.js`（`node:crypto`） | 去掉第三方 KDF，保持已有口令哈希可校验 | `lib/scrypt.js`（新增）、`lib/models/user.js` |
| `shortid` | `lib/shortid.js`（`nanoid@3`） | shortid 已停止维护，内含旧 nanoid（high） | `lib/shortid.js`（新增）、`lib/models/note.js`、`lib/models/revision.js`、`lib/note/noteActions.js` |
| `read-chunk` + `image-type` | `lib/imageRouter/index.js` 内按 magic number 判定 | image-type 5+ 只出 ESM，read-chunk 无维护 | `lib/imageRouter/index.js` |
| `azure-storage` | `@azure/storage-blob@12` | azure-storage 已废弃，critical | `lib/imageRouter/azure.js` |
| `@aws-sdk/client-s3-node@0.1.0-preview.2` | `@aws-sdk/client-s3@3` | 旧 preview 包已不存在 | `lib/imageRouter/s3.js` |
| `passport-saml@1.0.0` | `@node-saml/passport-saml@5` | passport-saml 全系 critical（签名绕过），维护已迁到 node-saml | `lib/auth/saml/index.js` |
| `uuid@3` | `node:crypto.randomUUID()` | 只用于 CSP nonce | `lib/csp.js` |
| `mysql@2` | 删除 | 代码里没有任何 require，Sequelize 5 的 mysql 方言走 mysql2 | `package.json` |
| `jsdom-nogyp` | 删除 | 全仓库 grep 无引用 | `package.json` |

### 代码改动要点

- `app.js`：`helmet.hsts` 的 `includeSubdomains` 改成 helmet 4+ 的 `includeSubDomains`（旧键仍能用但会打 warning）。
- `lib/csp.js`：
  - `uuid.v4()` → `crypto.randomUUID()`；
  - `directives.upgradeInsecureRequests = true` → `[]`。helmet 4+ 只把空数组渲染成"无值指令"，`true` 会在拼接 header 时抛 `TypeError: true is not iterable`；
  - 指令名继续用 camelCase：helmet 内部做 `dashify`，实测生成的 header 正确。
- `lib/auth/saml/index.js`：`cert` → `idpCert`；不再用私有 API `passport._strategy('saml')`，改为持有 strategy 实例调用 `generateServiceProviderMetadata()`。
- `lib/imageRouter/index.js`：`formidable.IncomingForm` 在 3.x 下 `files.image` 可能是数组，已归一化；magic number 只认 `jpeg/png/gif/bmp/tiff/webp`，与 `config.allowedUploadMimeTypes` 求交，行为与旧的 `image-type` 判定一致（SVG 依旧因为无 magic number 而通不过内容校验，这是原有行为，没有放宽）。
- `lib/response.js`：GitLab 项目列表改用 `Authorization: Bearer` 而不是 `access_token` 查询串（token 不再进 URL/日志）；GitHub gist 流程改成 axios 的 promise 链，失败分支仍返回 403。
- `package.json`：`build`/`dev` 脚本加 `NODE_OPTIONS=--openssl-legacy-provider`（webpack 4 在 Node 22+ 的 md4 问题）；`engines` 改为 `>=22.0.0`（`@azure/storage-blob@12.34` 要求 >=22，cheerio 1.2 要求 >=20.18）；`.nvmrc` 改为 `v22`。这些是依赖本身的最低要求，不是我的偏好。

## 3. 需要你在 `public/js` 补的改动

1. **js-yaml 停在 3.13.1，没升 4.x**：`public/js/extra.js` 用 `window.jsyaml.safeLoad`，js-yaml 4 删掉了 `safeLoad`。要清掉 `js-yaml` 的 high（原型污染/DoS），需要把该调用改成 `window.jsyaml.load`，并把 `package.json` 里 `js-yaml` 改到 `^4.1.0`。我没有动 `public/js`，也没有升级该包。
2. **markdown-it 客户端从 10 升到 14**：`public/js/lib/editor/markdown-lint/index.js` 等通过 webpack 打包 `markdown-it`，包里已是 14.3.3。服务端渲染我做了 12 条语料对比（输出逐字节一致），12 个 `markdown-it-*` 插件也逐个 `md.use()` + 渲染通过，但浏览器里的实际编辑/预览需要你回归一次。
3. 画像无关但相关：`lib/status/index.js` 的 `/metrics/codimd` 走 `realtime.getStatus()`，`prometheus-api-metrics` 4.0 的默认导出签名未变，`/metrics/router` 由它提供，前端如果读过这些路径的字段，变化点只在 `prom-client` 15 的默认指标名。

## 4. 已做的验证与结果

| 项目 | 命令 | 结果 |
| --- | --- | --- |
| 单元/集成测试（基线） | `node ./node_modules/mocha/bin/_mocha --require intelli-espower-loader --exit ./test --recursive` | 129 passing / 0 failing |
| 单元/集成测试（改完） | 同上 | **129 passing / 0 failing** |
| 代码规范（基线/改完） | `node ./node_modules/standard/bin/cmd.js` | 均 exit 0 |
| 生产构建（基线，改动前） | `NODE_ENV=production NODE_OPTIONS=--openssl-legacy-provider npx webpack --config webpack.prod.js --display=errors-only` | exit 0 |
| 生产构建（改完后） | **未执行** | 按 lead 要求由 lead 统一跑，避免和前端验证抢 `public/build` |
| webpack 配置加载 | `NODE_ENV=production node -e "require('./webpack.prod.js')"` | 2 个 config 正常加载（app：17 entry / 18 rule；save-as-html：1/1） |
| 应用 require 冒烟 | `CMD_DB_URL=postgres://… CMD_SESSION_SECRET=x node -e "require('./app')"` | `APP_REQUIRE_OK`；随后按设计因数据库连不上 `process.exit(1)`（未连 DB 属预期） |
| models require | `CMD_DB_URL=… node -e "require('./lib/models')"` | `MODELS_OK` |
| scrypt 兼容性 | 临时脚本 + 临时安装 `scrypt-kdf@2.0.1` 交叉验证 | 12 组（4 种口令 × 3 组参数）双向通过：旧实现产出的 hex 能被新实现校验，新实现的能被旧实现校验，错误口令被拒；`viewParams` 结果一致；临时目录已删除 |
| shortid 行为 | `lib/shortid.js` | 20000 次生成全部匹配 `^[0-9A-Za-z_-]{10}$` 且无重复；`isValid` 对 7–14 位合法 id 返回 true、6/15 位与非法字符返回 false；沿用旧 id 长度区间，历史 note 仍可解析 |
| markdown-it 10 vs 14 | 临时脚本 + 临时安装 `markdown-it@10.0.0` | 12 条语料（标题/表格/代码块/front-matter/HTML/中文）渲染结果**逐字节相同**，配合 cheerio 的标题提取结果相同；12 个插件全部可用；临时目录已删除 |
| EJS 3 模板 | 临时脚本 | 25 个 `.ejs` 全部通过 `ejs.compile`；`error.ejs`/`index.ejs`/`pretty.ejs` 用真实 config 作 locals 渲染成功（含 `include`）；临时脚本已删除 |
| SAML 策略 | 临时 express + 自签证书 | SP metadata 生成成功（652 bytes）、`/auth/saml` 返回 302 到 IdP 且带 `SAMLRequest`、metadata 路由 200；临时脚本与临时证书已删除 |
| 图片上传路由 | 临时 express + 真实 multipart 请求（provider 用 mock 替换，未写入 `public/uploads`） | 合法 PNG → 200 且返回链接；文本冒充 png → 403；png 但扩展名 txt → 403 |
| mysql2 3 + Sequelize 5 | `CMD_DB_URL=mysql://…` + `sequelize.authenticate()` | 方言加载成功，错误为 `SequelizeConnectionRefusedError`（底层 `ECONNREFUSED`），不是驱动 API 错误 |
| FXP 4 → 5 | 临时脚本，用 minio 的解析选项解析 CopyObject/ListBucket/Error 三段 S3 XML | 与 4.2.7 输出**完全相同** |
| tar 5 → 7 | 临时脚本，按 `@hackmd/pandoc.js` 的调用形状 `tar.extract({file, cwd})` | 解包成功 |
| minio 回调 API | 本地不可达 endpoint 触发回调 | 回调被调用（错误经回调返回），未被改成 promise-only |
| lockfile registry | `grep -c npmmirror package-lock.json` | 0 |

`npx mocha` / `npx standard` 在这台 MSYS 环境里会返回 exit 126（`npx` 找不到可执行 shim），所以我用 `node ./node_modules/<pkg>/bin/...` 直接调用；这与依赖改动无关，`npx webpack` 当时是正常的。

## 5. 残留风险（含为什么不处理）

### 生产依赖

1. **sequelize 5.22.5（critical，audit 判定影响 `*`）**
   5.x 最后一个版本就是 5.22.5，审计库对 5.x 全系标 critical（replacements 注入、Oracle 方言注入、raw attributes 等）。修复版本是 6.37.8，也就是必须做 Sequelize 5 → 6 迁移（`Model.scope`、`upsert` 返回值、`sequelize.import` 移除、`Op` 行为、连接池参数等），会牵动 `lib/models/**` 与全部迁移脚本，属于独立任务，不适合和依赖收口一起做。当前代码里 `where`/`replacements` 的用法我抽查过没有直接拼接用户输入，但审计结论确实成立。

2. **xmldom（critical，通过 passport-twitter → xtraverse）**
   `xmldom` 全系被标记，官方已弃用并迁到 `@xmldom/xmldom`，没有"升一版就好"的路径。上游是 `passport-twitter@1.0.4`（2016 年后无更新）。可选做法只有：换 Twitter 认证实现，或 `overrides` 把 `xmldom` 指向 `npm:@xmldom/xmldom@^0.8`。后者改的是模块语义（同名包不同实现），而且没有真实 Twitter 登录可测，所以没做。**如果 Twitter 登录不在你的使用范围，最干净的做法是把 `passport-twitter` 从依赖里删掉**，这样这条 critical 直接消失。

3. **minio 7.1.4（high，audit 声称 `>=7.0.30` 受影响）**
   审计给出的"修复"是降到 7.0.26（低于受影响区间），属于降级；上游 7.1.4 的弃用提示又说 7.1.4 破坏了 API 契约、建议改 8.0.0。我们的调用是 `putObject(bucket, key, buffer, size, mime, cb)`，实测 7.1.4 仍支持回调。8.x 需要改 SDK 调用方式，且没有 MinIO 服务可验证，所以保留 7.1.4 并记录。

4. **`@hackmd/meta-marked`（high）+ 它依赖的 `marked@0.8.2`（high）**
   `marked` 的 ReDoS 公告要 `>4.0.9`，但 `@hackmd/meta-marked@0.5.0` 锁死 0.8.x；强行 override 到 4.x 会改动 front-matter 解析行为（`marked.lexer` 的 token 结构变了）。这是笔记前置元数据解析，风险高于收益，保留。

5. **`@hackmd/pandoc.js`（high）+ `extract-zip`（high）**
   只在 pandoc 导出时下载/解包二进制。`extract-zip` 全系被标记，无修复版；`@hackmd/pandoc.js` 无新版。保留。

6. **`markdown-pdf@9` + `phantomjs-prebuilt` + `tmp` + `lodash.template`（high）**
   PDF 导出链路。`phantomjs-prebuilt` 在 Node 22+ 已经跑不起来（本轮没改它，`/pdf` 导出在这台机器上本来就是坏的：`--ignore-scripts` 也没下载 PhantomJS 二进制）。替换成 `md-to-pdf`/`playwright` 属于功能改造，不在依赖收口范围。**建议单独立项**，顺带能清掉 `phantomjs-prebuilt`、`extract-zip`、`tmp`、`lodash.template` 四条 high。

7. **js-yaml 3.13.1（high）**：见第 3 节第 1 条，卡在 `public/js`。

8. **构建/工具链链条的 high：`ansi-regex`、`brace-expansion`、`glob`、`minimatch`、`semver`、`editorconfig`**
   全部来自 webpack 4 / eslint 6 / `js-beautify` / archiver 的旧依赖。这些包的公告覆盖了几乎所有历史版本（例如 `minimatch` 受影响区间横跨 3.1.3、5.1.7、7–11），要清零只能把 webpack 4 生态整体升级，属于本次明确排除的范围。它们不进生产运行时。

9. **`csurf@1.11.0`（弃用，无公告）**：换成 `csrf-csrf` 会改所有表单/`_csrf` 的契约，牵动 EJS 模板（`public/views`，不在我的写入范围）。保留，建议单独评估。

10. **停止维护的 passport 生态：`passport-bitbucket-oauth2`、`passport-dropbox-oauth2`、`passport-twitter`、`passport.socketio`、`@passport-next/passport-openid`**
    这些包没有可直接替换的现代实现，强行替换等于重写各登录流程。保留；其中 `passport-twitter` 是第 2 条 critical 的唯一来源。

### 未验证的部分（明确说明）

- 改完之后的 **webpack 生产构建**：按 lead 要求没有执行，需要 lead 统一跑。
- **浏览器内**编辑/预览行为（markdown-it 14、mermaid、code-mirror 等客户端包）。
- 真实 **MySQL / PostgreSQL / SQLite** 数据库上的迁移与查询回归（只验证了方言能加载、连接错误是网络层的，不是 API 层的）。
- 真实 **S3 / Azure Blob / MinIO / Imgur / Lutim** 上传（S3/Azure/MinIO 只验证了模块加载与 SDK 调用形状；GitHub gist / GitLab 项目列表只做了 axios 迁移，没有真实 OAuth token）。
- **SAML 真实 IdP** 登录（只验证了 SP metadata 与 SSO 重定向的生成）。
- Docker / CI 流水线（`engines` 从 `>=14 <17` 提到 `>=22`，如果有 CI 用 Node 16 会失败；`.github/workflows` 不在我的写入范围，需要你决定是否同步）。

## 6. 一个需要知会的副作用：`locales/*.json`

`node app.js` / `require('./app')` 这类启动或冒烟测试会触发 `i18n.configure({ updateFiles: config.updateI18nFiles })`，非 production 环境下 i18n 会把视图里新出现、但语言文件里还没有的字符串自动写回 `locales/*.json`。当前工作区里 `locales/en.json`(+25)、`locales/zh-CN.json`(+4)、`locales/zh-TW.json`(+4) 的改动就是这么来的，内容是新 UI 的字符串（"Table of Contents"、"Toggle table of contents"、"CONNECTED"/"ONLINE"/"OFFLINE"、"Back to top" 等）。

这不是我有意手改的（`locales/` 也不在我的写入范围），但我跑冒烟测试时确实会触发它；你之前 `node app.js` 也会触发同样的写入。**内容是对的、需要保留**，我没有回滚它，只是在这里说明来源，避免你 review 时误以为是手写改动。

## 7. overrides（已生效）

```json
"overrides": {
  "request": "npm:@cypress/request@^3.0.10",
  "proxy-addr": "^2.0.8",
  "qs": "^6.17.1",
  "underscore": "^1.13.8",
  "dottie": "^2.0.7",
  "openid": "^2.0.19",
  "fast-xml-parser": "^5.12.1",
  "tar": "^7.5.24",
  "@mattermost/client": {
    "form-data": "^4.0.6"
  }
}
```

说明：

- `request` → `@cypress/request`：`request` 本身没有修复版，但 `@hackmd/imgur`、`lutim`、`less`、`phantomjs-prebuilt` 仍在 require 它。这是 API 兼容的维护分支（同样支持 `request(opts, cb)` 与 `json: true`）。**等这些调用方都换掉之后应删掉这条 override。**
- `fast-xml-parser`：minio 用它解析 S3 XML，升级到 5.x 前用 minio 自己的解析选项做了三段真实 XML 的对比，输出完全一致。
- `tar`：`@hackmd/pandoc.js` 的 `tar.extract({file, cwd})` 在 7.x 下实测可用。
- 其余都是同 major、行为兼容的补丁级 override（`proxy-addr`/`qs`/`underscore`/`dottie`/`openid`/`form-data`）。

没有加、且明确说明原因的 override：`semver`、`minimatch`、`glob`、`brace-expansion`、`ansi-regex`、`editorconfig`、`js-yaml`、`marked`、`xmldom`、`fast-xml-parser` 之外的解析类包——原因见第 5 节第 8 条，强行抬主版本会破坏 webpack 4 和 meta-marked。

---

## 补充：lead 在收尾阶段的追加改动

这一段是我接手后补的，和上面的结论有出入的地方以此处为准。

### 1. 客户端两处主版本升级

- `js-yaml` 3.13.1 → **4.1.0**（`public/js/extra.js` 的 `window.jsyaml.safeLoad` 改为 `load`）。`safeLoad` 在 4.x 已删除，`load` 语义相同且默认关闭 `<<` merge key。
- `highlight.js` 9.15.9 → **11.12.0**（`public/js/extra.js` 的 `hljs.highlight(lang, code)` 改为 `hljs.highlight(code, { language })`；主题从 `styles/github-gist.css` 换成 `styles/github.css`）。`hljs` 从 devDependencies 移到 dependencies，服务端 PDF 导出也要用。

这两个升级没有传递到 `@hackmd/meta-marked` 内部的 `js-yaml@3.14` 和 `marked@0.8`：meta-marked 直接调用 `safeLoad`，强行 override 到 4.x 会在解析笔记 front matter 时抛错。

### 2. 追加的 overrides

在原有 9 条之外新增 8 条（都跑过 `standard`、`mocha` 129 passing、`npm run build` 0 error 之后才保留）：

```json
{
  "brace-expansion": "^2.0.2",
  "ansi-regex": "^5.0.1",
  "minimatch": "^3.1.2",
  "lodash.template": "^4.5.0",
  "tmp": "^0.2.5",
  "decode-uri-component": "^0.2.2",
  "query-string": "^6.14.1",
  "semver": "^7.6.3"
}
```

这一批把 `ansi-regex`、`brace-expansion`、`editorconfig`、`lodash.template`、`tmp`、`semver` 六个 high 从生产审计里去掉。`glob` 与 `extract-zip` 没有 override：前者修在 9.x 但调用方是 `sequelize-cli`/`pandoc.js` 的 7.x API，后者是 pandoc 链路，抬版本会直接断。

### 3. PDF 导出不再用 markdown-pdf

`markdown-pdf@9`（依赖 phantomjs-prebuilt）删掉，改用本机 Chrome 的 `--print-to-pdf`，实现见 `lib/note/pdfExport.js`。这部分没有新增 npm 依赖，`puppeteer-core` 试过一版但会给生产审计多带 7 个 high（`@puppeteer/browsers`、`basic-ftp`、`chromium-bidi`、`get-uri`、`pac-proxy-agent`、`proxy-agent`、`zod`），所以回退成 CLI 方式。

### 4. 最终审计数字（生产依赖，`npm audit --omit=dev`）

| | 基线 | 现在 |
| --- | --- | --- |
| critical | 14 | 2 |
| high | 43 | 13 |
| total | 88 | 35 |

包名：critical = `sequelize`、`xmldom`；high = `@hackmd/meta-marked`、`@hackmd/pandoc.js`、`decode-uri-component`、`extract-zip`、`glob`、`js-yaml`、`marked`、`minimatch`、`minio`、`query-string`、`sequelize`、`xmldom`、`phantomjs-prebuilt`。

### 5. CI 与运行时版本

`engines` = `>=22.0.0`，`.nvmrc` = `v22`，`.github/workflows/build.yml` 的 matrix 与 doctoc job 都改成 Node 22。`deployments/Dockerfile`（Heroku buildpack 版）没动，新加的是根目录 `Dockerfile` + `docker-compose.yml`。

### 6. 依赖升级带来的两个安全/可用性回归（已修）

- **helmet 4+ 的 CSP 默认指令**：`helmet.contentSecurityPolicy({ directives })` 在 helmet 4 及以上默认 `useDefaults: true`，会把 `upgrade-insecure-requests` 等默认指令合并进来。CodiMD 原本靠 `lib/csp.js` 决定是否加 UIR，结果升级后 http 实例也被浏览器强制把子资源升级成 https，用局域网 IP 访问时全部 `ERR_SSL_PROTOCOL_ERROR`。修法：`app.js` 里显式 `useDefaults: false`。
- **HSTS 无条件发送**：`config.hsts.enable` 默认 true，以前 http 部署也会发 `Strict-Transport-Security: max-age=31536000; preload`，用主机名走 http 访问一次就会被浏览器钉死在 https。现在只有 `CMD_USESSL` / `CMD_PROTOCOL_USESSL` 打开时才发送，http 下仅记录提示。

### 7. 访问地址改成按请求生成

模板与跳转不再依赖 `CMD_DOMAIN`（见 `lib/serverURL.js` 与 `IMPROVEMENTS.md` 第 9 节）。这一条直接解决了「换 IP/端口就白屏」的问题；`config.serverURL` 保留给 OAuth/SAML 回调和邮件里的规范链接。

### 8. 2026-11-30 第二轮：Sequelize 6 与剩余 critical

- `sequelize` 5.22.5 → 6.37.8（保留 `sequelize-cli@6.6.2` 和 `connect-session-sequelize@7.1.7`）；`connect-session-sequelize@6` 调用 `db.import`（Sequelize 5 API），不升级会在启动时报 `options.db.import is not a function`。
- `xmldom` 通过 npm alias override 换成 `@xmldom/xmldom@0.8.15`，`xmldom@0.6.0` 也被列入 advisory（全部 <=0.6.0 受影响）。
- 移除 `@hackmd/meta-marked`，改用 `js-yaml` 直接解析 front matter，去掉 `marked@0.8.2` 这条高危链。
- `decode-uri-component` 0.5.1 只提供 ESM，会中断 webpack（`source-map-resolve` 使用 CJS require），因此维持 0.2.2。
- 结果：critical 2 → 0，high 10 → 7，total 31 → 24。
