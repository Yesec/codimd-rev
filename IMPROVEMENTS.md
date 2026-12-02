# 改进说明

本次改动集中在四块：依赖安全、界面视觉、目录侧栏与快捷键、PDF 导出与容器化。下面是实际做了什么、怎么验证的、还剩哪些限制。

## 1. 依赖升级与供应链安全

范围：`package.json` / `package-lock.json` / `lib/**` / `app.js` / `webpack.common.js` / `.nvmrc`，详细逐包记录见 [DEPENDENCY-UPGRADE.md](DEPENDENCY-UPGRADE.md)。

- 直接依赖升级 33 个，替换 11 个不再维护的包：`request`→`axios`、`scrypt-kdf`→`node:crypto`、`shortid`→`nanoid`、`read-chunk`+`image-type`→文件头嗅探、`azure-storage`→`@azure/storage-blob`、`@aws-sdk/client-s3-node`→`@aws-sdk/client-s3`、`passport-saml`→`@node-saml/passport-saml`、`uuid`→`crypto.randomUUID`、`markdown-pdf`→Chrome 打印。
- 客户端依赖：`markdown-it` 10→14、`socket.io-client` 2.2→2.5、`highlight.js` 9→11（调用改成 v11 的 `hljs.highlight(code, { language })`，主题换成 `styles/github.css`）、`js-yaml` 3→4（`safeLoad` 改成 `load`）。
- lockfile 里 `npmmirror` 出现 0 次，`resolved` 全部指向 `registry.npmjs.org`，避免镜像源的供应链接管风险。
- `engines` 提到 Node `>=22`，`.nvmrc` 改 `v22`，CI（`.github/workflows/build.yml`）同步到 22。`@azure/storage-blob@12.34` 与 `cheerio@1.2` 都要求 Node 20/22 以上。

生产依赖 `npm audit`（`--omit=dev`）：

| | 基线 | 现在 |
| --- | --- | --- |
| critical | 14 | **2** |
| high | 43 | **13** |
| total | 88 | **35** |

剩下的 2 个 critical 与主要 high 都是"要清只能做破坏性迁移"的：`sequelize` 5.x（升级到 6.37.8 等于 ORM 大版本迁移）、`xmldom`（唯一来源是已停更的 `passport-twitter`）、`@hackmd/meta-marked`（依赖 `marked@0.8` 与 `js-yaml@3.14`，替换要重写服务端 meta 解析）、`@hackmd/pandoc.js` / `extract-zip` / `phantomjs` 链路（Pandoc 导出仍在用）。建议后续按"是否能删掉该功能"逐条决定。

## 2. 前端界面

- 重写 `public/css/index.css`，抽出一套 `--cmd-*` 颜色与间距变量，统一导航栏、工具栏、状态栏、弹窗与 CodeMirror 的明暗主题；夜间模式不再靠逐条打补丁。
- `public/css/markdown.css` 追加排版规则（标题层级、段落间距、引用、表格、代码块、图片）。
- 重新设计首页 `public/views/index/body.ejs` 与 `public/css/cover.css`，发布页 `public/views/pretty.ejs` 加了 `cmd-pretty-page` 容器。
- 没有改动 `ui-*` 这类 JS 依赖的类名契约。

## 3. 目录侧栏（TOC）

原来预览区左侧的目录是 Bootstrap affix，窄屏才出现、宽屏反而落到下拉里。现在改成常驻侧栏：

- 新增 `public/css/toc.css` 与 `public/views/codimd/body.ejs` 中的 `<aside id="ui-toc-panel">`，位置固定在预览列左侧，预览内容用 `--ui-toc-current-width` 预留空间，不会压住正文。
- 行为：宽度足够（预览列 ≥ 564px）且笔记有标题时显示侧栏，否则回退到原来的右下角下拉；编辑模式与幻灯模式隐藏；折叠后变成 44px 竖条，状态存 `localStorage`；底部有"回到顶部"。
- 高亮：自己实现滚动监听（`updateTocActive`），当前标题用 `a.toc-current`，祖先用 `a.toc-trail`。**没有复用 Bootstrap scrollspy 的 `.active`**，因为页面上其它 scrollspy 会往同一批 `<li>` 上加 `.active`，两套状态会互相覆盖。
- 点击目录项在 both 模式滚动预览面板、在 view 模式滚动页面，并同步 `location.hash`；中文/数字开头的标题 id 用 `document.getElementById` 解析，避免选择器报错。
- 长目录会自动把当前项滚进侧栏可视区域（`keepTocEntryVisible`）。

验证：1440px both/view/夜览、1024px 回退、折叠与刷新后持久化、点击跳转、滚动高亮、发布页（`/s/:id`）不受影响，均有真实浏览器截图与 DOM 断言。

## 4. 编辑器快捷键

在 `public/js/lib/editor/index.js` 的 `defaultExtraKeys` 里新增：

| 快捷键 | 作用 |
| --- | --- |
| `Ctrl+Alt+1` … `Ctrl+Alt+6` | 把选中行（或当前行）设为对应级别标题 |
| `Ctrl+Alt+0` | 去掉标题，变回正文 |
| `Ctrl+1` … `Ctrl+6`、`Ctrl+0` | 同上，供不会拦截这两个组合键的环境使用 |
| `Cmd+Alt+1..6`、`Cmd+Alt+0` | macOS |

实现细节（`public/js/lib/editor/utils.js` 的 `setHeadingLevel`）：

- 多行选区逐行处理，保留缩进；
- 已经在目标级别时再按一次 = 取消标题（切换语义）；
- 4 空格或 Tab 缩进的代码行不动；
- 工具栏 H 按钮的 tooltip 补了 `Ctrl+Alt+1-6` 提示。

`Ctrl+1`…`Ctrl+8` 在 Chrome/Firefox 里被浏览器用来切标签页，页面通常收不到这两个键，所以真正可靠的是 `Ctrl+Alt+数字`；两个都绑上，收到哪个用哪个。

## 5. PDF 导出

原实现用 `markdown-pdf@9` → `phantomjs-prebuilt`，在当前 Node 上浏览器二进制为 `null`，一次导出请求会把整个进程打挂（`TypeError: The "file" argument must be of type string. Received null`，随后 `Process will exit now`）。

现在（`lib/note/pdfExport.js`）：

- `markdown-it` 渲染 markdown（服务端已有该依赖）+ `highlight.js` 代码高亮，套一份打印样式（A4 页边距、中文字体栈、表格/引用/代码块规则）；
- 用本机 Chrome/Chromium 的 `--headless --print-to-pdf` 生成 PDF，**没有新增 npm 依赖**，也避免了 puppeteer 那一大串传递依赖；
- 浏览器查找顺序：`pdfExportChromePath` / `CMD_PDF_EXPORT_CHROME_PATH` → `PUPPETEER_EXECUTABLE_PATH` → 各平台常见安装路径；
- 60 秒超时、临时 HTML 与浏览器 profile 清理、失败返回 500 并写日志，**不再让进程退出**；
- `CMD_ALLOW_PDF_EXPORT=false` 可以整体关闭。

实测：`/笔记/pdf` 返回 `application/pdf`，6 页长文 1 秒左右生成，中文、代码高亮、表格正常；把浏览器路径指向一个非可执行文件时返回 500，服务继续存活。

## 6. Docker Compose

新增根目录 `Dockerfile`、`docker-compose.yml`、`.env.example`，以及 `deployments/docker-entrypoint.docker.sh`。

- 两阶段：`node:22-bookworm-slim` 里 `npm ci` + `npm run build`，运行阶段只保留生产依赖；
- 运行镜像装 `chromium` 与 `fonts-noto-cjk`，`CMD_PDF_EXPORT_CHROME_PATH=/usr/bin/chromium`，PDF 导出开箱可用；
- compose 起 `postgres:16-alpine` + `codimd`，数据库用 healthcheck 等待，上传目录挂命名卷，启动时自动跑 `sequelize db:migrate`；
- 端口、域名、会话密钥、匿名访问等都能用 `.env` 覆盖（见 `.env.example`）。

用法：

```bash
cp .env.example .env    # 改 CMD_SESSION_SECRET / CMD_DOMAIN / POSTGRES_PASSWORD
docker compose up -d --build
# http://localhost:3000
```

## 7. 验证清单

在本机（Windows + Node 24 + MySQL 3307 + Chrome）实际跑过：

- `npx standard` → 0；`npx mocha ... --recursive` → 129 passing；
- `npm run build`（webpack 4 prod）→ 0 error；`docker compose build` → 成功；
- 浏览器（无头 Chrome + CDP）断言：侧栏几何位置/宽度/内边距、43 条目录、滚动高亮、点击跳转、折叠持久化、夜间配色、1024px 回退、模式切换、发布页；
- 快捷键：`Ctrl+Alt+1/2/3` 设置标题、再次按下取消、多行选区批量设置、缩进代码行不受影响；
- PDF：`/笔记/pdf` 200 + 6 页 + 中文与高亮正常；错误路径 500 且进程存活。

Docker Compose 真实验证过（本机 Docker 29.9.3）：

- `docker compose build` 成功，镜像约 1.9GB（含 Chromium 与 Noto CJK 字体）；
- `docker compose up -d` 后 Postgres 与 CodiMD 都 healthy，启动日志里的 20 多条 migration 全部执行；
- 匿名访问 `/new` 创建笔记、`?both` 打开编辑器、TOC 侧栏出现并高亮、静态资源走镜像内 `build/index-pack.*.js`（`CMD_USECDN=false`）；
- 容器内 `pdfExport` 生成中文 PDF，`pdftotext` 能抽出中文，代码高亮与表格正常。

没有验证的部分：真实反向代理/HTTPS 部署、Kubernetes、Safari、以及非 Debian 基础镜像下的 Chromium 路径。

## 8. 已知限制

- `sequelize` 5 与 `xmldom` 仍是 audit 的 critical，见第 1 节；
- 服务端 PDF 只渲染 Markdown 文本，`mermaid`/`plantuml`/`mathjax` 这类客户端脚本生成的图不会出现在 PDF 里（旧实现同样不会）；
- 侧栏宽度阈值 564px 是按 240px 侧栏 + 最小正文宽度定的，窗口更窄时自动回退到下拉；
- `Ctrl+数字` 在主流浏览器会被标签页切换占用，属于浏览器保留键。

## 9. 访问地址不再绑死（CSP / HSTS / 端口）

原来页面里的资源地址、跳转地址都来自 `CMD_DOMAIN`：用 `192.168.x.x`、别的端口或反向代理域名访问时，脚本和样式仍指向配置里的地址，被 CSP 的 `'self'`（以及 `upgrade-insecure-requests`）拦掉，表现为白屏、样式丢失或 `about:blank#blocked`。

现在改成按请求本身生成：

- 新增 `lib/serverURL.js`：协议取自 `X-Forwarded-Proto` / `req.secure`（`CMD_PROTOCOL_USESSL=true` 时强制 https），主机取 `Host` / `X-Forwarded-Host`，再加 `urlPath`。
- `app.js` 里加中间件 `res.locals.serverURL = getServerURL(req)`，模板里的 `<%= serverURL %>` 全部跟着当前访问地址走。
- 所有 `res.redirect(config.serverURL + ...)` 改成 `getServerURL(req)`（发布、跳转、`/new`、错误页、尾斜杠 301、上传后的图片地址）；OAuth/SAML 的 `redirect_uri` 仍用 `config.serverURL`，因为要和白名单里的登记值一致。
- 前端 `public/js/lib/config/index.js` 的 `serverurl` 改成 `window.location.origin` + `urlPath`。顺带修掉了「`CMD_DOMAIN` 带端口 + `CMD_URL_ADDPORT`」时拼出 `host:3000:3000` 的问题（`replaceState` 报 SecurityError 也是它引起的）。
- 依赖升级引入的两个回归：
  - helmet 4+ 的 `contentSecurityPolicy` 默认 `useDefaults: true`，会把 `upgrade-insecure-requests` 重新加回来。现在显式 `useDefaults: false`，CSP 只保留 `lib/csp.js` 计算出的指令；`CMD_USECDN=false` 时资源全同源，`'self'` 直接放行。
  - HSTS 原来无条件发送（默认 `max-age` 一年 + `preload`），用主机名走 http 访问一次就会被浏览器永久升级到 https。现在只在 `CMD_USESSL` 或 `CMD_PROTOCOL_USESSL` 打开时发送，http 下写一条提示日志。

验证：`CMD_DOMAIN` 故意设成 `example.com:9999`，分别用 `http://127.0.0.1:3010` 和 `http://192.168.1.184:3010` 打开同一篇笔记，资源 URL 各自指向当前主机，编辑器与 43 条目录正常，无 CSP 拦截、无 SSL 升级报错；`/new` 的 302 也落在当前主机。

## 10. 本次反馈的四个问题的处理

1. **双栏切预览时目录还在中间**：`changeMode` 之后补一次 `requestAnimationFrame(checkTocStyle)`，并给预览列加 `ResizeObserver`，列宽变化就重新贴边；实测 both→view 后目录 `left` 从 732 变成 12。
2. **导出 PDF 跳到 `about:blank#blocked`**：PDF 下载改成点击后用 `$.ajax` 取 `blob`，成功走 `file-saver`，失败弹提示框，不再让浏览器直接导航；页面 URL 保持不变，文件正常落盘。
3. **历史页点笔记不跳转**：历史列表只有可见项会被填 `href`，其余停在 `#`。现在补了兜底：点击时从条目的 `.id` 取值跳转，列表解析后也统一回填 `href`；另外给 pin/删除按钮补 `stopPropagation`，避免点图标误跳。
4. **跳转后高亮提示**：点目录项（侧栏或下拉）时，预览里的标题会闪一次淡蓝背景（`toc-flash`），编辑区对应标题行同时闪一下（CodeMirror `toc-flash-line`），1.5 秒后自动清除；夜间模式用单独的动画色。

## 11. 带锚点打开长文档时目录面板空白

复现：打开 `/features#Definition-Lists`，页面自动滚到中间的章节，左侧目录整体空白。

原因：目录面板是 `position: fixed`，但 `updateTocLayout()` 用 `getBoundingClientRect().top` 计算 `top`。双栏模式下预览列自身高度固定、内部滚动，`rect.top` 稳定；纯预览模式下整页滚动，`rect.top` 变成负数，面板被推到视口外（实测 `top: -24123px`），同时 `height` 被算成两万多像素，正好把整个目录顶出屏幕。

修法：改用列的布局位置 `ui.area.view.offset()`（文档坐标，不随滚动变化）作为锚点，`top = offset.top + gap`，高度按视口剩余空间计算，目录内容区在面板内部滚动。验证 `#Definition-Lists`：面板 `top: 88px / height: 888px`，内部滚动到当前条目，65 条目录正常显示；滚动页面到 6000px 时 `top` 仍为 88；双栏模式与短文档不受影响。

## 12. 依赖安全收尾（2026-11-30）

`npm audit --omit=dev`（公共 npm registry）从 **2 critical / 10 high / 31 total** 降到 **0 critical / 7 high / 24 total**：

- `sequelize` 5.22.5 → 6.37.8，`sequelize-cli` 5.5.1 → 6.6.2，`connect-session-sequelize` 6 → 7.1.7。模型代码只用了 `sequelize.define` / `Op` / 事务，没有 `replacements`，升级后 129 个测试全过，并用临时 Postgres 跑了迁移、建笔记、读取、PDF 全流程。
- `xmldom` 通过 override 换成维护中的 `@xmldom/xmldom@0.8.15`（来源是 `passport-twitter → xtraverse`）。
- `@hackmd/meta-marked` 直接移除：它只用来切 YAML front matter + 渲染 HTML，而调用点只需要 `meta` 和 `markdown`。改成 `lib/models/note.js` 里用 `js-yaml` 自己解析，少一条 `marked@0.8.2` 的依赖链。
- `decode-uri-component` 试过升到 0.5.1，但它只发 ESM，`source-map-resolve` 用 CJS require 会直接让 webpack 构建失败，所以退回 0.2.2，留作已知项。

剩余的 high：`@hackmd/pandoc.js`、`extract-zip`（最新 2.0.1 仍被标记，无修复版本）、`glob`/`minimatch`（都来自 `archiver` 的可选路径）、`minio`、`query-string`/`decode-uri-component`（上游需要 ESM 迁移）。这些都不在核心读写路径上，Pandoc 导入、对象存储、旧版 query-string 相关功能才会用到。

## 13. 本轮其他修复

- 编辑器默认主题从 `one-dark` 改成浅色 `default`，切换夜间模式时同步切换；用户自己在状态栏选过主题则尊重用户选择。
- 相对时间跟随界面语言：`moment.locale(document.documentElement.lang)`，中文下显示“2 天前”。
- 编辑器状态栏的 `Spaces:` / `Tab Size:` / `Length` 在中文界面下显示中文。
- 标题快捷键只保留 `Ctrl+Alt+0~6` / `Cmd+Alt+0~6`；浏览器保留 `Ctrl+1~8` 切换标签页，原来的 `Ctrl+1~6` 绑定收不到事件，已删除。
- 目录面板：滚动时贴住视口顶部（不再留 76px 空白）、支持拖拽/方向键调宽并记住宽度、超过 12 条时显示筛选框、当前项带 `aria-current`、新增焦点样式和 `prefers-reduced-motion` 处理。
- PDF 导出：支持行内/块级公式（MathJax）、Mermaid 图（本地脚本渲染）、页脚页码（Chrome `Page.printToPDF` 的 footer 模板）；代码块里的 `$` 不会被误判为公式。
- 新增 `e2e/smoke.js`（`npm run test:e2e`）：对运行中的实例检查建笔记、编辑器、目录点击、PDF 端点，不引入新依赖。
- 数据卷密码不一致时，entrypoint 会输出明确提示（保留原密码或 `docker compose down -v` 重建），不再无限重启。

## 14. 离线优先与新增功能（2026-11-30 第三轮）

### 资源离线化

- `useCDN` 默认值改为 `false`，页面默认从本机 `/build`、`/js` 加载；只有显式 `CMD_USECDN=true` 才走公网 CDN。
- MathJax 和 mermaid 改为按需加载且只从本站加载：普通笔记不再请求这两个大库（MathJax 约 1MB），出现公式或 mermaid 代码块时才加载，加载完成后自动重渲染一次。
- 代码块和行内代码里的 `$` 不会触发 MathJax（例如 shell 的 `$PATH`）。
- 新功能没有引入任何外部链接：斜杠命令、模板、回收站、复制锚点全部使用本地文件与本地接口。

### 目录与阅读

- 每个标题右侧增加“复制本节链接”按钮（hover 显示），点击复制 `协议://主机/路径#锚点` 并弹出提示；`Ctrl/Cmd+点击` 行为不变。
- 目录面板支持键盘：`↑/↓` 在可见条目间移动，`Home/End` 跳到首尾，`Esc` 取消焦点；筛选后只遍历仍可见的条目。

### 写作效率

- 编辑器支持斜杠命令：行首或空格后输入 `/` 打开菜单，再输入关键词过滤，`↑/↓` 选择、`Enter` 插入。包含标题、引用、列表、任务、表格、代码块、公式块、Mermaid、分割线、日期，以及三个本地模板。
- 新建笔记支持模板：`/new?template=meeting|weekly|api`，模板文件在 `public/templates/`，首页和编辑器导航栏都加了模板下拉入口（新分支保留“新建”直接创建空白笔记）。

### 回收站

- Note 模型启用 Sequelize `paranoid`，删除改为软删除；新增迁移 `20261130090000-note-soft-delete.js` 添加 `deletedAt` 列。
- 新增 `/trash` 页面：列出当前用户删除的笔记，可“恢复”或“彻底删除”；历史页加了入口。
- 已登录用户删除笔记后，笔记链接不再可访问；恢复后原链接立即可用。
- 说明：历史页原本就有关键词搜索、标签过滤、分页和排序，这轮没有重复实现。

### 未做

- PDF 选项面板（按要求跳过）。
- 窄屏抽屉式目录、图片体积优化仍未做。

## 15. 账号预置（2026-11-30 第四轮）

- 新增 `users/users.yml`：容器启动时在迁移之后、应用启动之前导入账号。
  `docker-compose.yml` 已把 `./users` 只读挂载到 `/codimd/users`，并设置
  `CMD_USERS_FILE=/codimd/users/users.yml`；文件不存在时只记一条日志，不影响启动。
- 支持 `email` + `password`，或 `email` + `passwordHash`（CodiMD 数据库里的十六进制 scrypt 哈希）。
- 默认只创建缺失账号，已有账号跳过；文件里 `updateExisting: true` 时替换已有账号密码。
- 解析失败（YAML 语法、邮箱格式、重复邮箱、未知字段、同时给两种密码）会打印明确错误并以非零码退出，避免带着错误配置启动。
- 新增 8 个解析器单测；实测创建、登录、更新密码、哈希导入、错误密码拒绝均正常。
- 说明：`/register` 端点存在但页面没有注册入口，公开注册不适合局域网部署，因此没有打开注册 UI，账号由 YAML 预置。

## 16. 默认权限与注册入口（2026-11-30 第五轮）

- 删除登录弹窗里的“注册”按钮；`CMD_ALLOW_EMAIL_REGISTER` 仍可打开该入口，默认关闭。账号由 `users/users.yml` 或 `bin/manage_users` 预置。
- `defaultPermission` 由 `editable` 改为 `limited`：登录用户新建的笔记默认只有登录用户可查看和编辑，未登录访问会被重定向到首页并提示无权限。
- 未登录创建的笔记没有所有者，仍为 `freely`，否则任何人都无法再打开它。
- 验证：登录用户新建的笔记 `permission=limited`；匿名访问 `/note`、`/note/download`、`/note/pdf`、`/note/publish`、`/s/note`、`/note/raw` 全部 302 到首页；另一个登录用户可正常打开；所有者侧权限标签显示“受限”。

## 17. 品牌与标题（2026-12-01）

- 站点标题、导航栏品牌、首页 masthead 与封面大标题统一改为 `CodiMD-Rev`。
- 笔记页 `<title>` 规则改为 `笔记标题 - CodiMD-Rev`，空标题为 `CodiMD-Rev - Collaborative markdown notes`。
- PDF 导出的默认文档名与 PDF 元信息标题同步改为 `CodiMD-Rev`。
- 首页页脚保留上游归属：`Powered by CodiMD, forked as CodiMD-Rev`，并在首尾都链到对应的 GitHub 仓库。

## 18. 协作体验（2026-12-01）

- **远端选区**：光标同步增加 `anchor`，协作者选中文字时本地会画出对应底色块，离开或失焦时清除。
- **只读原因提示**：编辑区上方新增一条信息条，按 `editable` / `limited` / `locked` / `private` / `protected` 分别说明为什么不能编辑；权限改变时同步更新。
- **断线与重连提示**：连接断开时显示黄色横幅「连接已断开，正在重连…内容会先保存在本地」，恢复后显示绿色「已重新连接，改动已同步」并在 4 秒后回到只读提示（如果有）。
- **修订历史显示作者**：`Revisions` 表里本来就有 `authorship`，之前没有传出来。现在版本列表会显示参与者名称，多个作者以逗号分隔。`lib/revisionAuthors.js` 负责把 `[userId, start, end, ...]` 元组收敛成用户列表，附带 4 个单元测试。

## 19. 顶部导航弹性下划线（2026-12-01）

- 首页 `.masthead-nav` 和笔记页 `.cmd-navbar` 的菜单项下面都加了一条横线，鼠标滑过时横线平滑移动过去，离开导航后回到当前激活项。
- 横线是独立元素（`<span class="cmd-underline">`），原有 `<li>` / `<a>` 的背景、内边距、圆角、hover 效果都没有改动。
- 首页原本 `.active > a` 上的静态 `border-bottom` 在装饰生效时置为透明，否则会和滑动横线叠成两条。
- 编辑器工具栏那组 `<ul>`（装的是按钮不是菜单项）不参与，保持原样。
- 200ms 过渡，`prefers-reduced-motion: reduce` 下关闭；宽度小于 768px 时笔记页横线隐藏（导航已折叠）。
- 实现放在 `public/js/lib/navbar-underline.js` 和 `public/css/navbar-underline.css`，两套页面各自 require 一次。

## 20. 评论、批注与 @提及（2026-12-01）

### 评论

- 右侧面板从「只有目录」改成「目录 / 评论」两个 Tab，评论列表不额外占宽度。
- 每条评论显示头像、名字、相对时间、正文；带引用的评论在正文上方显示被批注的原文。
- 可以回复、编辑自己发的、删除自己发的（笔记所有者可以删任何人的）、标记已解决 / 取消已解决。
- 面板打开时每 15 秒刷新一次，页面隐藏时跳过。

### 正文批注

- 在预览区选中文字会浮出「添加评论」按钮，点击后右侧切到评论 Tab 并把选中内容作为引用。
- 被批注的文字在预览区有淡黄色底，右侧有一条竖线标记。
- 点击正文高亮跳到对应评论，点击评论跳到正文位置并闪烁。

### 数据

- 新增 `Comments` 和 `Mentions` 两张表，迁移文件 `lib/migrations/20261201120000-add-comments.js` 幂等（`sequelize.sync()` 已建表时不会再建一次）。
- 批注位置存的是正文字符偏移 `{from, to, context}`，正文被改过后偏移对不上时尝试用 `context` 重新定位，再失败就标记「定位失效」但仍保留评论。

### @提及与通知

- 评论里写 `@名字` 或 `@邮箱前缀` 会通知对方，支持中文名。
- 只能提及对这篇笔记有查看权限的人，避免泄露笔记存在性；不能提及自己。
- 导航栏新增铃铛入口，显示未读数，下拉列出最近 20 条通知，可单条点击跳转（新标签打开）或全部标记已读。
- 未登录时铃铛完全不显示。60 秒轮询一次。

### 权限与 CSRF

- 发评论要求登录且有编辑权限；编辑仅作者；删除作者或笔记所有者；标记解决需要有编辑权限。
- 评论接口是 JSON API，用「必须带 `X-Requested-With: XMLHttpRequest` + `Origin` 同源 + 必须已登录」代替 csurf token（笔记页没有派发 token，`/:noteId` 路由也没挂 csurf）。

### 代码位置

- 后端：`lib/models/comment.js`、`lib/models/mention.js`、`lib/comment/index.js`、`lib/comment/parseMentions.js`
- 前端：`public/js/lib/comment.js`、`public/js/lib/notifications.js`、`public/css/comment.css`、`public/css/notifications.css`
- 测试：`test/comment-mentions.js`（18 个用例，只测纯函数）

## 21. 视觉重构：现代极简（2026-12-01）

### 首页

- 深色径向渐变背景改成中性浅色（`#fafafa`），去掉所有渐变和光晕。
- 删掉那块假的编辑器演示区（CodeMirror 外壳 + PlantUML/Vega 假数据），换成三张功能卡片：图标与文字同行，不用图标底块。
- 顶部导航收窄到 56px，一条 1px 分隔线；品牌 + 简介/历史两个 Tab 排一行。
- 主标题 42px、字重 650，副标题 18px，两个按钮（实心黑 / 描边）。
- 页脚只保留归属说明和源码链接，删掉语言选择、社交图标。

### 笔记页

- 顶栏与正文之间加 1px 分隔线，图标按钮的 hover 改成 6px 圆角淡灰填充。
- 编辑区与预览区之间的拖拽条从 9px 深灰改成 5px 透明，只在 hover 时显示 1px 强调色竖线。
- 正文 `font-size: 16px`、`line-height: 1.75`；标题阶梯 30/24/19，字重 650。
- 代码块背景 `#f6f8fa`、圆角 6px、无左侧色条；行内代码淡灰底。
- 引用块去掉背景色，只保留 3px 左边框。
- 表格加外边框和表头底色，单元格 padding 8px 12px。
- 权限标签做成 pill；信息条字号 12px、颜色降到 faint。

### 回收站

- 从「深色背景上一个孤立白盒子」改成完整的静态页：细导航条 + 白色卡片 + 表格 + 页脚。
- 删除时间从原始 `Date` 字符串改成 `YYYY-MM-DD HH:mm`。
- 表格用 `table-layout: fixed`，圆角画在四个角单元格上（`overflow: hidden` 在 table 上不可靠）。
- 新增 `public/css/pages.css` 供静态页复用。

### 可访问性与反 AI 味

按 `impeccable` 检测器（`npx impeccable detect`）的口径整改：

- `--cmd-text-faint` 从 `#8b9197`（白底 3.2:1）改成 `#6b7280`（4.83:1 / 浅灰底 4.67:1），暗色模式 `#9aa0a6`（4.78:1）。
- 修掉编辑器状态栏「长度 N」硬编码 `color: white` 导致在浅色状态栏上完全看不见（1.0:1）的问题——改成清空内联颜色，由样式表决定。
- 首页登录按钮从 `#5cb85c`（2.48:1）改成深色底白字（18.88:1）；`btn-success` 覆盖成 `#2f7d32`（5.12:1）。
- 登录弹窗里 Twitter / GitLab / Dropbox / Mattermost / SoundCloud / Google 各按钮的品牌色都压暗到 4.5:1 以上，保留品牌辨识度。
- 通知徽标 `#d9534f`（3.96:1）改 `#b52b27`（6.29:1）。
- 删掉标题跳级（H1 → H4、H4 → H6），功能卡标题改成 `<span>`。
- 无径向渐变、无渐变文字、无图标底块、无 hero 眉标、无嵌套卡片；字体栈改成系统字体，不用 Inter。

整改后 `npx impeccable detect` 对首页和笔记页均返回 `[]`。

## 22. 排版与可读性打磨（2026-12-01）

### 正文

- `line-height` 1.72 → 1.75，`letter-spacing` 0.005em → 0.01em，段落间距 1.1em。
- 标题字重 600 → 650，`margin` 统一为 `1.6em 0 0.6em`；h1/h2/h3 改成固定 30/24/19px（原来用 em，会随正文缩放）。
- 引用块去掉背景色，只留 3px 左边框，文字对比度从 4.48:1 提到 6.05:1。
- 表格加外边框和 6px 圆角（四个角画在首末单元格上，因为 `overflow: hidden` 在 table 上不可靠）；表头 `--cmd-table-head-bg`。
- 代码块 14px 16px 内边距、`--cmd-code-bg` 底色；行内代码去掉边框。
- 阅读宽度从 758px 收到 `68ch`（约 95 字符/行 → 70）。只作用于笔记页，幻灯片模式不受影响。

### 编辑器

- 行号列去掉 `border-right` 和背景色，字号 13 → 12px。
- `.CodeMirror-lines` 左内边距 12px。
- 光标颜色改用 `--cmd-accent`。
- 编辑区与预览区之间的拖拽条 9px → 5px，去掉内阴影，只在 hover 时显示 1px 强调色竖线。

### 对比度

- `--cmd-text-faint`：亮色 `#8b9197`（3.18:1）→ `#6b7280`（4.83:1）；暗色 `#8f959b`（4.18:1）→ `#9aa0a6`（4.78:1）。
- 目录面板：标题 `#8a8f98`（3.14:1）→ `#6b7280`；三级条目 `#78808a`（3.86:1）→ `#656d76`；当前项强调色 `#337ab7`（在激活底色上 4.09:1）→ `#2b6ca3`（4.99:1）。
- 暗色模式行号 `#71777d`（3.05:1）→ `#9aa0a6`（4.78:1）。

`--cmd-text-muted` 保持 `#5f6368` 未动：它和 faint 的 ΔE76 在亮色是 8.1、暗色 9.1，层次已经分得开；再压深会削掉正文到 muted 之间的差距。

整改后 `npx impeccable detect` 对首页、笔记页、回收站均返回 `[]`。

## 23. 导航外壳统一与多文档标签栏（2026-12-01）

### 编辑页导航栏向首页靠拢

首页重做后两边观感不一致，这轮把编辑页的导航栏按首页的设计语言重做：

| 项 | 改前 | 改后 |
| --- | --- | --- |
| 高度 | 50px | 56px（内容盒）+ 1px 下边线 |
| 背景 | `#fbfbfb` | `#fafafa`（与首页同色） |
| 下边线 | `#e6e6e6` 实色 | `rgba(0,0,0,0.08)` |
| 品牌字号/字重 | 18px / 700 / 正字距 | 15px / 600 / `-0.01em` |
| 导航项圆角 | 4px | 8px |
| 导航项内边距 | `5px 10px` | `6px 12px` |
| 图标按钮内边距 | `5px 8px` | `6px 10px` |
| 阴影 | `--cmd-shadow-sm` | 无（首页只有边框） |
| 字体 | Source Sans Pro | 系统字体栈 |

新增 5 个变量（亮色/暗色各一套，只追加不改已有值）：`--cmd-shell-bg`、`--cmd-shell-text`、`--cmd-shell-text-muted`、`--cmd-shell-rule`、`--cmd-shell-hover`。

`--cmd-radius` 仍是 4px，导航栏内圆角单独写死 8px，避免影响编辑器其他组件。

顺带修掉两处按 50px 高度写死的假设：

- `public/js/lib/editor/index.js` 的 `handleStatusBarResize` 里 `window.innerHeight - statusBar.height() - 50`，改成读 `.navbar` 的实际高度。
- `.cmd-navbar-spacer` 的 `margin-top: 17px` 改成 20px。

### 多文档标签栏

导航栏下方新增一条 36px 的标签横条，用于在多个打开的笔记之间跳转。

- **会话内**：存在 `localStorage` 的 `codimdOpenNotes`，刷新还在，换浏览器或换设备就没了。不做服务端持久化。
- 最多保留 12 个，按打开时间升序，超出时丢掉最早打开的。
- 标签显示标题（按码位截断到 18 字符），当前笔记高亮（白底 + 2px 强调色下边线）。
- 点击标签同标签页跳转；中键或 × 关闭；关闭当前标签时跳到相邻标签，没有相邻的回到首页；关掉最后一个标签也回首页。
- 标题优先取 socket 的 `refresh`/`check` 事件里的 `data.title`，拿不到时退回解析 `<title>`。
- 列表横向溢出时滚轮转横向滚动；`+` 按钮新标签页打开 `/new`。
- 标签栏和 `.ui-content` 的高度联动由同一个 `.is-ready` 门控：脚本没跑起来时标签栏不出现，内容区也不让高度，不会留下空白或多余滚动条。
- 打印时隐藏。

新增 `public/js/lib/tab-bar.js`（461 行）、`public/css/tab-bar.css`（203 行），`body.ejs` 顶部加 4 行 DOM。

`localStorage` 在同一个浏览器的多个标签页间共享，读-改-写不是原子的：两个页面同时写会整体覆盖。每次写入前重新读取，并监听 `storage` 事件重画，把窗口压到最小；没有上 `navigator.locks`，判断不值得为这个展示功能加一层异步等待。

### 评论悬浮框

评论输入从「面板底部固定输入框」改成跟随选区的悬浮卡片（参考 Overleaf 的批注模式）：

- 选中文字后在选区下方 8px 浮出 320px 宽的卡片，显示被选中的原文（截断 60 字）、textarea、「评论」按钮和关闭 ×。
- 视口底部空间不足 200px 时翻到选区上方；左右做视口夹取。
- 点外部、按 Esc、点 × 都关闭；`Ctrl/Cmd+Enter` 提交。
- **提交后不切换右侧面板**，评论直接出现在列表里。
- 支持在 CodeMirror 编辑器里划词：先用 `indexOf` 在预览纯文本里定位选中文本，命中则统一按预览偏移存锚点；找不到就降级为只存 quote（不高亮）。
- 编辑器划词提交时把 `quote` 改写为预览区对应的那段文字，保证 `anchor` 和 `quote` 描述同一段内容，否则列表重渲染会判定锚点失配而丢掉高亮。
- 面板底部的输入框保留，用于不选中文字的文档级评论；两条路径共用同一个 POST。
- 面板收起/展开由 `ResizeObserver` 触发浮层重算位置。

### 评论 API 契约修复

`POST /notes/:id/comments` 之前一律返回 400：前端发 `anchor.context = { before, after }`（选区前后文），后端 `validateAnchor` 只接受字符串。

`normalizeAnchor` 现在同时接受字符串和 `{before, after}` 对象，都存成 JSON。新增 `test/comment-anchor.js` 覆盖 8 种输入（对象、字符串、缺失、部分对象、超长、错误类型、反向区间、小数偏移）。

### 编辑器信息条

`<span class="ui-lastchangeuser-name">` 加进信息条，`updateLastChangeUser()` 写入 `profile.name`。

原来只显示 `[头像] CHANGED 5秒前`，现在显示 `[头像] collab-a CHANGED 5秒前`——不用悬停就能知道是谁改的。

### 导航栏细节修正

- 右侧按钮垂直居中：`.navbar-right` 加 `display: flex; align-items: center`，按钮 `margin` 归零。修前中心偏上 5px，修后偏移 0。用 flex 在 `<ul>` 而不是 `<li>` 上，否则下拉菜单会变成 flex 子项、破坏绝对定位。
- 在线人数按钮不再有滑动下划线：`initNavbarUnderline` 的作用范围从 `.cmd-navbar .navbar-nav` 收窄到 `.cmd-navbar .cmd-navbar-actions`。那个 `<ul>` 只有一个图标，加下划线看起来像「选中了某个 tab」。
- 首页导航栏在「简介/历史」切换时不再左右晃动：两者高度不同，滚动条出现/消失会让内容区宽度在 1385px 和 1400px 之间跳变。`html { scrollbar-gutter: stable }` 始终预留滚动条宽度。
- 状态栏「长度 N」不再隐形：`public/js/lib/editor/index.js` 原本硬编码 `color: white`，压在 `#fbfbfb` 状态栏上对比度 1.0:1。改成清空内联颜色，落回样式表的 `--cmd-text-muted`。

### 评论发送失败的真正原因（2026-12-01 补）

上一轮修了 `anchor.context` 的类型不一致，但那只覆盖了「登录用户 + 划词批注」这一条路径。真实使用里还有两条会失败：

**1. 匿名用户在 `freely` 笔记上评论**

`createComment` 无条件要求登录（`requireLogin`），而编辑器的权限判断（`canEditNote`）对 `freely` 返回 `true`，游客也能编辑。于是 UI 把发送按钮点亮了、游客输入并点击，服务端回 401，前端显示「发送失败，请重试」——重试永远不会成功。

改成评论跟编辑权限走同一条规则：

```js
const userId = currentUserId(req)
if (!canEditNote(note.permission, note.ownerId, userId)) {
  return jsonError(res, 403, 'You are not allowed to comment on this note.')
}
```

评论的 `userId` 列本来就允许为空，游客评论存成 `userId: null`，列表里显示为「匿名」。修改、标记解决、删除仍然要求登录。

顺带修掉游客路径上的一个 500：`serializeOne(comment, note, req.user.id)` 在游客下 `req.user` 是 `undefined`，改用 `userId`。

**2. 错误提示不说明原因**

`requestJSON` 把所有非 2xx 都压成 `HTTP <status>`，`submitComment` 再统一显示「发送失败，请重试」。401、403、413、网络中断看起来一模一样。

现在 `requestJSON` 会读出响应体的 `message` 字段挂在 error 上，`messageForError` 按状态码给出具体原因：

| 情况 | 提示 |
| --- | --- |
| 401 | 需要先登录才能评论 |
| 403 | 你没有这篇笔记的评论权限 |
| 404 | 笔记不存在或已被删除 |
| 413 | 评论内容太长了 |
| 429 | 操作太频繁，请稍后再试 |
| 5xx | 服务器出错了，请稍后重试 |
| 无响应 | 网络异常，请检查连接后重试 |

服务端返回的英文原因也会被识别（`not allowed to comment` / `sign in` / `not found` / `too long`），翻译后再显示。

**3. 点击发送没有任何反应**

`submitComment` 开头是 `if (!canCommentNow() || destroyed) return`——没有权限时静默返回，按钮看起来能点、点了没反应。现在会显示「你没有这篇笔记的评论权限」。

### 验证

三条路径实测（真实容器 + CDP）：

```
匿名 + freely 笔记      → POST 201，评论入库，列表显示「匿名」
登录 + freely 笔记      → POST 201
登录 + 别人的 locked    → POST 403，按钮 disabled，提示具体原因
匿名 + locked 笔记      → 提示「你没有这篇笔记的评论权限」（不再静默）
```

新增 `test/comment-permission.js` 覆盖 8 种权限组合。总计 175 个测试通过。

## 24. 评论必须登录 / 回收站登录跳转修复（2026-12-01）

### 评论恢复为必须登录

上一轮为了修「游客在 freely 笔记上评论永远失败」，把评论改成跟编辑权限走。按需求改回：**任何笔记的评论都要求登录**。

- `createComment` 恢复 `requireLogin`，并且仍然检查 `canEditNote`（登录了但没编辑权限也不能评论）。
- 编辑器的 `canComment` 回调改成 `havePermission() && isSignedIn()`，`isSignedIn()` 从 socket 的 `personalInfo.login` 读。
- socket 的 `online users` 事件到达时调用 `syncPermission()` 重算一次——面板初始化时登录态还没送到，否则登录用户会看到一个灰着的按钮。
- 无权限时输入框的 placeholder 直接显示原因（「登录后才能评论」/「你没有这篇笔记的评论权限」），不是灰着不解释。

### 回收站不再跳到不存在的 /login

`getTrash` 未登录时 `res.redirect(serverURL + '/login')`，但项目里没有 `/login` 路由（登录是首页弹窗）。这个地址落到了 `GET /:noteId`，匹配到库里一篇 alias 恰好是 `login` 的空文档，用户看到的是一个空白笔记。

改成原地渲染提示页：地址保持 `/trash`，页面显示「登录后才能看到你删除的笔记。」+「回首页登录」按钮。

### 回收站改为独立页面

它之前 include 了 `index/head` + `index/foot`，会加载首页的 `cover-pack.js`。那个包需要首页的 DOM（masthead、hero、history 列表），在回收站上抛 `TypeError: Cannot read properties of undefined (reading 'call')`。

改成自带一份最小的 head（meta + font.css + fork-awesome + pages.css）和不加载任何脚本——页面上两个表单是纯 HTML POST。

### 修掉的 TDZ 崩溃

给评论面板加「无权限时说明原因」时，`lastBlockedHint` 用 `let` 声明在了 `syncComposerState()` 调用之后。首次调用落在暂时性死区里，抛 `Cannot access 'lastBlockedHint' before initialization`，导致整个 `$(document).ready` 回调中断——笔记页的评论面板和标签栏**都没有初始化**（`window.codimdComments` 和 `window.codimdTabBar` 都是 null）。

把声明移到模块状态区（`syncComposerState` 第一次调用之前）。这类错误 `standard` 查不出来，只有跑起来才暴露。

### 对比度

回收站的副标题 `#777`（4.48:1）、页脚 `#999`（2.7:1）、页脚链接 `#777`（4.3:1）都不到 AA，分别改成 `#6b7280`（4.83:1）、`#6b6b6b`（5.11:1）、`#5f6368`（5.8:1）。

### 验证

```
匿名 + freely        → 401，输入框禁用，placeholder 说明原因
登录 + freely        → 201，可发送
登录 + 别人的 locked → 403，输入框禁用
匿名访问 /trash      → 200，原地提示「登录后才能看到你删除的笔记。」
登录访问 /trash      → 正常渲染表格
```

三个页面（首页、笔记页、回收站）控制台零报错，`impeccable detect` 全部返回 `[]`，`standard` 退出 0，**180 个测试通过**。

## 25. 历史删除、评论头重叠、标签栏顺序（2026-12-02）

### 历史页删除按钮点了没反应

`historyCloseClick` 里 `e.stopPropagation()` 把点击拦在了 `document` 之前，而 Bootstrap 的弹窗是靠 `$(document).on('click.bs.modal.data-api', '[data-toggle="modal"]')` 这个委托监听器打开的。事件根本没到那里，所以确认框从来不出现——按钮看起来是死的。

改成在处理器里自己调 `$('.delete-history-modal').modal('show')`，`stopPropagation` 保留（防止点到卡片链接跳转）。

实测：点 × → 弹窗打开 → 点「是的，就这样做！」→ 目标条目从列表和服务器上都消失，`DELETE /history/<id>` 返回 200。

注意：列表总行数不变（18 → 18）是**分页正常补位**，不是没删掉。按 id 核对才是准的。

### 目录悬浮框太窄时名字和按钮重叠

`.ui-comment-actions`（已解决 / 编辑 / 删除）是 `position: absolute`，钉在卡片右上角；`.ui-comment-meta` 是 flex 行。窄面板下名字不换行也不收缩，直接压到按钮上。

两个原因：

1. `.ui-comment-name` 是 flex 子项，默认 `min-width: auto`，不会收缩到内容宽度以下。加 `min-width: 0` 才能让 `text-overflow: ellipsis` 生效。
2. `.ui-comment-meta` 没写 `flex: 1 1 auto`，宽度不受约束。

即使这样，面板窄到一定程度（约 300px 以下）名字和三个按钮仍然放不下一行。这时候靠**容器查询**把按钮放下来单独一行：

```css
.ui-comment-list { container-type: inline-size; }

@container (max-width: 300px) {
    .ui-comment-item-head { padding-right: 0; }
    .ui-comment-actions { position: static; margin: 4px 0 0 30px; opacity: 1; }
}
```

用容器查询而不是 `@media`：面板宽度是用户拖出来的，和视口宽度没有关系，媒体查询会误判。

实测面板拖到 200px：`overlap: false`，按钮 `position: static`，换到第二行。

### 标签栏点击后重排

`ensureCurrent` 每次进笔记页都把 `openedAt` 刷新成 `Date.now()`，而排序又按 `openedAt` 升序。于是点第 3 个标签 → 它被推到末尾 → 下次还得重新找位置。

改成 `openedAt` 只在笔记**第一次**进列表时写一次，之后不再动。已在列表里的笔记进页面时只同步标题。

实测：依次打开 甲乙丙 → `["甲","乙","丙"]`，点第一个标签跳转后再看 → 仍是 `["甲","乙","丙"]`。

代价：标签栏不再体现「最近打开」。既然 `localStorage` 只在会话内有效，位置稳定比排序更有用。

### 验证

```
历史删除    → 弹窗打开，目标条目从列表和服务器消失
窄面板评论  → overlap: false，按钮换行
标签顺序    → 点击前后完全一致
standard    → 退出 0
mocha       → 180 passing
impeccable  → 三个页面全部 []
```

## 26. 权限收紧：游客零权限，删除只属于本人（2026-12-02）

### 问题：删除后的文档在回收站里找不到

排查下来有两个独立原因，都不是删除本身失败。

**一、软删除是生效的。** 数据库里 `deletedAt` 确实被写上了，`Note.destroy` 在 `paranoid: true` 下走的是软删除。

**二、回收站按 `ownerId` 过滤，而无主文档谁都看不到。** 库里当时有 130 篇 `ownerId` 为空的笔记（游客创建的）和 40 篇 `ownerId` 指向已删除账号的孤儿笔记。这些笔记：

- 不在任何人的历史里
- 删除后不会出现在任何人的回收站里
- 谁也恢复不了

也就是说，用游客身份创建的文档一旦删除就等于永久丢失。

### 处理：游客零权限

按需求，游客现在**没有任何权限**：不能查看、不能创建、不能编辑。

```
CMD_ALLOW_ANONYMOUS=false
CMD_ALLOW_ANONYMOUS_EDITS=false
CMD_ALLOW_FREEURL=false
```

`allowAnonymous: false` 会连带把 `freely` / `editable` / `locked` 三种权限模式删掉，默认权限强制为 `limited`。

`ALLOW_FREEURL` 也关掉了：开着的话，访问一个不存在的地址会自动创建文档，在游客不能创建的规则下只会产生一个拒绝页，不如直接 404。

### 代码层加了一道保险

配置能挡住大部分情况，但在 `lib/response.js` 的 `newNote` 和 `lib/note/index.js` 的 free-URL 自动建笔记路径上各加了一道显式检查，未登录直接 `errorForbidden`。这样即使有人改了配置，也不会再产生无主文档。

### 数据清理

| 类别 | 数量 | 处理 |
| --- | --- | --- |
| `ownerId` 为空 | 92 | 删除（含 16 条评论、105 条修订） |
| `ownerId` 指向不存在的用户 | 40 | 删除（含 3 条评论、73 条修订） |
| `freely` / `editable` 权限的遗留笔记 | 4 | 改为 `limited` |

删除前备份到 `tmp/backup/ownerless-notes.csv` 和 `tmp/backup/orphan-notes.csv`。

### 删除权限本来就正确

`deleteNote` 的 `where` 条件是 `{ id, ownerId: req.user.id }`，别人删会返回 404：

```
collab-b 删 collab-a 的文档 → 404
匿名删                     → 404
```

这块没改。

### 验证

```
匿名  /                    → 200（首页可看）
匿名  /new                 → 302 到 ?next=/new（要求登录）
匿名  /zzz-not-exist       → 404（不再自动建文档）
匿名  /<真实文档>          → 302 到 ?next=（要求登录）

登录  /                    → 200
登录  /trash               → 200，列出 4 条已删文档
登录  /new                 → 302 到新文档地址（正常）
登录  /<文档>              → 200
```

`standard` 退出 0，**180 个测试通过**。

### 部署踩的坑

`docker compose up -d` 重建容器会**覆盖**之前 `docker cp` 进去的文件，必须反过来：先 `up -d`，再 `docker cp`，最后 `restart`。

另外 `lib/comment/` 和 `lib/trash/` 是新增目录，容器里不存在，`docker cp` 单文件会失败，得先 `mkdir -p`。这个问题导致评论接口一度跑的是旧代码。
