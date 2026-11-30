# CodiMD Rev

[English](README.md) | 简体中文

基于 [CodiMD](https://github.com/hackmdio/codimd) 2.6.0 的修改版，面向**局域网与离线部署**：
不依赖公网 CDN，账号由文件预置，笔记默认只有登录用户可访问，并在编辑器、目录和导出上做了若干改进。

逐项改动见 [IMPROVEMENTS.md](IMPROVEMENTS.md) 与 [DEPENDENCY-UPGRADE.md](DEPENDENCY-UPGRADE.md)。

## 与上游的区别

**默认离线可用。** Bootstrap、jQuery、CodeMirror、字体、MathJax、mermaid 全部由镜像内的
`/build`、`/js` 提供，`CMD_USECDN` 默认 `false`。完全断网的内网也能正常渲染和导出。

**重型库按需加载。** 上游每篇笔记都会加载 MathJax（约 1MB）和 mermaid。这里先检查正文，
只有出现公式或 mermaid 代码块时才从本站加载，加载完成后自动重渲染一次；代码块里的 `$`
（如 `echo $PATH`）不会误触发公式。

**账号由文件预置。** 没有自助注册。账号写在 `users/users.yml`，容器启动时导入，支持明文
密码，也支持直接填数据库里已有的 `passwordHash`。文件写错时容器会打印具体错误并退出，
不会带着坏配置启动。

**笔记默认私密。** 登录用户新建的笔记权限为 `limited`，未登录访问 `/note`、`/download`、
`/pdf`、`/publish`、`/s/note`、`/raw` 都会被重定向到登录页。可用 `CMD_DEFAULT_PERMISSION`
改成其他权限。

**回收站。** 删除改为软删除，`/trash` 页面可以恢复或彻底删除自己的笔记。

**编辑与导航。**

- 斜杠命令（行首输入 `/`）：标题、表格、代码块、公式、Mermaid、分割线、日期、模板
- 新建笔记时可选模板：会议记录、周报、API 文档
- 每个标题右侧“复制本节链接”，复制 `协议://主机/路径#锚点`
- 目录面板支持 `↑/↓`、`Home/End`、`Esc` 键盘操作，超过 12 条时显示筛选框，可拖拽调宽并记住宽度
- 编辑器默认浅色主题，夜间模式会一并切换编辑器配色
- 相对时间和编辑器状态栏跟随界面语言

**PDF 导出。** 服务端渲染公式与 Mermaid 图，输出 A4 PDF 并带页码（Chrome `Page.printToPDF`）。

**依赖安全。** `sequelize` 5 → 6、`sequelize-cli` 6、`connect-session-sequelize` 7，
`xmldom` 换成仍在维护的 `@xmldom/xmldom`，移除存在高危问题的 `@hackmd/meta-marked` 依赖链。
`npm audit` 的 critical 从 2 条降到 0，剩余 high 都在可选功能路径上（Pandoc 导入、对象存储、压缩包）
且上游暂无修复版本。

## 快速开始

```bash
git clone https://github.com/Yesec/codimd-rev.git
cd codimd-rev
cp .env.example .env                          # 按需改域名、密钥
cp users/users.example.yml users/users.yml    # 在这里填账号
docker compose up -d --build
```

打开 `http://localhost:3000`，用 `users/users.yml` 里的账号登录。

首次构建会编译前端并拉取 PostgreSQL 16 与用于 PDF 导出的 Chromium，镜像约 1.9 GB。
应用容器对外暴露 3000 端口，数据库只在 compose 网络内可访问。

## 账号管理

`users/users.yml` 格式：

```yaml
updateExisting: false   # true 时每次启动都会用文件里的密码覆盖已有账号

users:
  - email: alice@example.com
    password: "改成你的密码"
  - email: bob@example.com
    passwordHash: "Users.password 里的十六进制值"
```

- 缺失的账号会创建，已存在的跳过，任何情况下都不会删除账号
- 每个账号只填 `password` 和 `passwordHash` 其中之一
- 文件有问题（YAML 语法、邮箱格式、重复邮箱、未知字段、同时给两种密码）时容器退出并指出具体条目
- 文件以只读方式挂载，改完要 `docker compose restart codimd` 才生效
- 文件含密码，已在 `.gitignore` 和 `.dockerignore` 中，建议 `chmod 600 users/users.yml`

复用已有账号的密码哈希：

```bash
docker compose exec database psql -U codimd -d codimd \
  -c "SELECT password FROM \"Users\" WHERE email = 'alice@example.com';"
```

## 配置

所有配置都是 `.env` 里的环境变量，完整列表见 `.env.example`。常用的几个：

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `CMD_DOMAIN` | `localhost:3000` | 对外域名，OAuth/SAML 回调和邮件使用 |
| `CMD_PORT` | `3000` | 宿主机映射端口 |
| `CMD_SESSION_SECRET` | 占位值 | 会话签名密钥，务必修改 |
| `POSTGRES_PASSWORD` | `codimd` | 数据库密码，建卷后不要再改 |
| `CMD_DEFAULT_PERMISSION` | `limited` | 用户新建笔记的默认权限 |
| `CMD_ALLOW_ANONYMOUS` | `false` | 是否允许未登录使用 |
| `CMD_USECDN` | `false` | 是否改用公网 CDN 资源 |
| `CMD_USERS_FILE` | `/codimd/users/users.yml` | 启动时导入的账号文件 |
| `CMD_ALLOW_EMAIL_REGISTER` | 关闭 | 打开自助注册端点 |

### 反向代理与 TLS

TLS 放在容器前面终止，并设置 `CMD_PROTOCOL_USESSL=true`。页面、静态资源和跳转都跟随请求的
`Host`，局域网 IP 或其他端口都能直接访问，不需要改 `CMD_DOMAIN`。

```caddyfile
notes.example.com {
    reverse_proxy 127.0.0.1:3000
}
```

### 数据与备份

`docker compose down` 保留 `database-data` 和 `uploads` 两个数据卷，
`docker compose down -v` 会连同笔记一起删除。

```bash
docker compose exec database pg_dump -U codimd -d codimd > backup.sql
```

建卷之后修改 `POSTGRES_PASSWORD`，PostgreSQL 会保留旧密码，应用连不上并反复重启，
启动日志会给出提示：改回原密码，或 `docker compose down -v` 重建。

## 开发

需要 Node >= 22。

```bash
npm install
npm run build       # 打包前端到 public/build 与 public/views/build
npm start
npm run lint        # standard
npm run mocha       # 137 个单元测试
npm run test:e2e    # 对运行中的实例做冒烟测试
```

Docker 中会自动执行数据库迁移；本地开发时设置 `CMD_DB_URL` 后运行
`node_modules/.bin/sequelize db:migrate`。

## 项目来源

本项目是 CodiMD 2.6.0 的修改版，CodiMD 又基于 HackMD 的源码。上游的完整文档、Markdown
语法说明和原始配置项见 [hackmdio/codimd](https://github.com/hackmdio/codimd)。
CodiMD Rev 保留上游的编辑器、实时协作引擎和 API，改动记录在 [IMPROVEMENTS.md](IMPROVEMENTS.md)。

## 许可

继承上游，AGPL-3.0，见 [LICENSE](LICENSE)。
