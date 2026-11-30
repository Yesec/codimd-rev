CodiMD Rev
===

简体中文 | [English](README.md)

本项目是 [CodiMD 2.6.0](https://github.com/hackmdio/codimd) 的修改版，面向**局域网与离线部署**。
逐项改动见 [IMPROVEMENTS.md](IMPROVEMENTS.md)，依赖升级说明见 [DEPENDENCY-UPGRADE.md](DEPENDENCY-UPGRADE.md)。

## 与上游的差异

- **资源全部本地加载**：默认 `CMD_USECDN=false`，页面、字体、MathJax、mermaid 都从容器内的
  `/build`、`/js` 读取，断网可用；需要走公网 CDN 时再设 `CMD_USECDN=true`。
- **重库按需加载**：MathJax（约 1MB）与 mermaid 只在正文里出现公式或 mermaid 代码块时加载，
  普通笔记不再请求。代码块里的 `$` 不会误触发公式渲染。
- **账号由文件预置**：没有自助注册入口，账号写在 `users/users.yml`，容器启动时导入。
  支持明文密码，也支持直接填 CodiMD 数据库里的 `passwordHash`。
- **默认权限收紧**：登录用户新建的笔记默认为 `limited`，只有登录用户可以查看和编辑，
  未登录访问会被重定向到首页。可用 `CMD_DEFAULT_PERMISSION` 覆盖。
- **回收站**：删除改为软删除，`/trash` 页面可以恢复或彻底删除。
- **编辑体验**：斜杠命令（`/` 唤出标题、表格、公式、Mermaid、模板等）、新建笔记模板、
  标题右侧“复制本节链接”、目录面板键盘导航与筛选、可拖拽调宽。
- **PDF 导出**：服务端渲染公式与 Mermaid 图，输出带页码的 A4 PDF。
- **依赖安全**：`sequelize` 5 → 6、`xmldom` → `@xmldom/xmldom`、移除高危的 `meta-marked` 依赖链，
  `npm audit` 的 critical 从 2 条降到 0。

## 快速开始（Docker）

```bash
cp .env.example .env
cp users/users.example.yml users/users.yml   # 在这里填账号
docker compose up -d --build
```

打开 `http://localhost:3000`，用 `users/users.yml` 里的账号登录。

### 账号管理

`users/users.yml` 格式：

```yaml
updateExisting: false      # true 时每次启动都会用文件里的密码覆盖已有账号

users:
  - email: alice@example.com
    password: "改成你的密码"
  - email: bob@example.com
    passwordHash: "数据库里 Users.password 的十六进制值"
```

- 缺失的账号会创建，已存在的跳过（除非 `updateExisting: true`），任何情况下都不会删账号。
- 文件写错（YAML 语法、邮箱格式、重复邮箱、同时给两种密码）时容器会打印具体错误并退出，
  不会带着坏配置运行。
- 改完文件要 `docker compose restart codimd` 才生效。
- 这个文件含密码，已在 `.gitignore` 和 `.dockerignore` 里（不会打进镜像），建议 `chmod 600 users/users.yml`。

取已有账号的哈希：

```bash
docker compose exec database psql -U codimd -d codimd \
  -c "SELECT password FROM \"Users\" WHERE email = 'alice@example.com';"
```

### 常用环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `CMD_DOMAIN` | `localhost:3000` | 对外域名，OAuth/SAML 回调使用 |
| `CMD_DEFAULT_PERMISSION` | `limited` | 新建笔记的默认权限 |
| `CMD_ALLOW_ANONYMOUS` | `false` | 是否允许未登录使用 |
| `CMD_USECDN` | `false` | 是否使用公网 CDN |
| `CMD_USERS_FILE` | `/codimd/users/users.yml` | 账号文件路径 |
| `CMD_ALLOW_EMAIL_REGISTER` | 关闭 | 如需自助注册才打开 |
| `POSTGRES_PASSWORD` | `codimd` | 数据库密码，**建卷后不要再改** |

### 数据与备份

`docker compose down` 保留数据卷；`docker compose down -v` 会连同笔记一起删掉。

```bash
docker compose exec database pg_dump -U codimd codimd > backup.sql
```

如果建卷之后改过 `POSTGRES_PASSWORD`，PostgreSQL 会保留旧密码，应用连不上并反复重启，
启动日志里会给出提示。要么改回原密码，要么 `docker compose down -v` 重建。

### 反向代理与 TLS

TLS 建议放在容器前面终止，并保持 `CMD_PROTOCOL_USESSL=true`。Caddy 示例：

```caddyfile
notes.example.com {
    reverse_proxy 127.0.0.1:3000
}
```

页面、静态资源和跳转都跟随浏览器请求的 `Host`，所以通过局域网 IP 或其他端口访问也能正常工作。

## 开发

```bash
npm install            # 需要 Node >= 22（见 package.json engines）
npm run build          # 打包前端到 public/build 与 public/views/build
npm start
npm run lint           # standard 代码规范
npm run mocha          # 137 个单元测试
npm run test:e2e       # 对运行中的实例做冒烟测试
```

## 许可

继承上游，AGPL-3.0，见 [LICENSE](LICENSE)。

---

上游 CodiMD 的英文文档保留在 [README.md](README.md) 后半部分。
