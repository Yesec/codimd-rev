# CodiMD Rev

English | [简体中文](README.zh-CN.md)

An offline-first fork of [CodiMD](https://github.com/hackmdio/codimd) 2.6.0, tuned for
running on a LAN or an air-gapped server: no public CDN, accounts provisioned from a
file, notes visible only to signed-in users, and a few round of fixes on top of the
upstream editor and export pipeline.

Detailed change logs live in [IMPROVEMENTS.md](IMPROVEMENTS.md) and
[DEPENDENCY-UPGRADE.md](DEPENDENCY-UPGRADE.md).

## What this fork changes

**Offline by default.** Every asset — Bootstrap, jQuery, CodeMirror, fonts, MathJax,
mermaid — is served from the image. `CMD_USECDN` defaults to `false`, so an instance on
a network without internet access renders and exports correctly.

**Heavy libraries load on demand.** Upstream requests MathJax (~1 MB) and mermaid on
every note. Here they are only fetched when the note actually contains math or a
mermaid block, then the preview re-renders once they are ready. Code blocks containing
`$` no longer trigger MathJax.

**Accounts come from a file.** There is no self-service registration. Accounts are
declared in `users/users.yml` and imported on start; both plain passwords and existing
`passwordHash` values are accepted. Invalid files stop the container with a precise
error instead of starting with a broken config.

**Notes are private to signed-in users.** The default permission for notes created by a
signed-in user is `limited`: anonymous visitors are redirected to the sign-in page on
every note route (`/note`, `/download`, `/pdf`, `/publish`, `/s/note`, `/raw`). Override
with `CMD_DEFAULT_PERMISSION`.

**Trash instead of permanent delete.** Deleting a note soft-deletes it; `/trash` lists
your deleted notes and can restore or purge them.

**Editing and navigation.**

- slash command menu (`/`) for headings, tables, code, math, mermaid, dates and templates
- note templates on creation: meeting notes, weekly report, API documentation
- copy-section link on every heading, with keyboard navigation and filtering in the
  table of contents panel, plus a draggable panel width
- light editor theme by default; night mode switches the editor with it
- status bar and relative timestamps follow the interface language

**PDF export.** Formulas and mermaid diagrams are rendered server-side before printing,
and the output carries page numbers (A4, via Chrome DevTools `Page.printToPDF`).

**Dependency security.** `sequelize` 5 → 6, `sequelize-cli` 6, `connect-session-sequelize` 7,
`xmldom` replaced by the maintained `@xmldom/xmldom`, and the vulnerable
`@hackmd/meta-marked` chain removed. `npm audit` criticals went from 2 to 0; remaining
high-severity entries are optional paths (Pandoc import, object storage, archives) with
no fixed release available.

## Quick start

```bash
git clone https://github.com/Yesec/codimd-rev.git
cd codimd-rev
cp .env.example .env                          # adjust domain / secrets
cp users/users.example.yml users/users.yml    # add your accounts
docker compose up -d --build
```

Open `http://localhost:3000` and sign in with an account from `users/users.yml`.

The first build compiles the frontend and pulls PostgreSQL 16 plus Chromium for PDF
export; the resulting image is about 1.9 GB. The app container exposes port 3000 and the
database is only reachable inside the compose network.

## Accounts

`users/users.yml`:

```yaml
updateExisting: false   # true replaces the password of existing accounts on every start

users:
  - email: alice@example.com
    password: "pick-a-password"
  - email: bob@example.com
    passwordHash: "hex value of Users.password"
```

- missing accounts are created, existing ones are skipped, nothing is ever deleted
- provide exactly one of `password` or `passwordHash` per entry
- malformed files (bad YAML, invalid email, duplicate email, unknown keys) abort startup
  with the offending entry named
- the file is mounted read-only, so a restart is required after editing it
- it contains credentials: it is git-ignored and docker-ignored, and should be `chmod 600`

To reuse a hash from an existing account:

```bash
docker compose exec database psql -U codimd -d codimd \
  -c "SELECT password FROM \"Users\" WHERE email = 'alice@example.com';"
```

## Configuration

All settings are environment variables in `.env`; the full set is documented in
`.env.example`. The ones that matter most:

| Variable | Default | Purpose |
| --- | --- | --- |
| `CMD_DOMAIN` | `localhost:3000` | Public host, used for OAuth/SAML callbacks and e-mail |
| `CMD_PORT` | `3000` | Published host port |
| `CMD_SESSION_SECRET` | placeholder | Session signing secret — change it |
| `POSTGRES_PASSWORD` | `codimd` | Database password, fixed once the volume exists |
| `CMD_DEFAULT_PERMISSION` | `limited` | Permission for new notes owned by a user |
| `CMD_ALLOW_ANONYMOUS` | `false` | Allow use without an account |
| `CMD_USECDN` | `false` | Load assets from public CDNs instead of the image |
| `CMD_USERS_FILE` | `/codimd/users/users.yml` | Account file imported on start |
| `CMD_ALLOW_EMAIL_REGISTER` | off | Re-enable the self-service registration endpoint |

### Reverse proxy and TLS

Terminate TLS in front of the container and set `CMD_PROTOCOL_USESSL=true`. Pages,
assets and redirects follow the request `Host`, so LAN IPs and other ports work without
touching `CMD_DOMAIN`.

```caddyfile
notes.example.com {
    reverse_proxy 127.0.0.1:3000
}
```

### Data and backup

`docker compose down` keeps the `database-data` and `uploads` volumes;
`docker compose down -v` deletes them together with every note.

```bash
docker compose exec database pg_dump -U codimd -d codimd > backup.sql
```

Changing `POSTGRES_PASSWORD` after the volume was initialised leaves PostgreSQL on the
old password and the app in a restart loop; the entrypoint prints this hint on failure.

## Development

Requires Node >= 22.

```bash
npm install
npm run build       # bundles the frontend into public/build and public/views/build
npm start
npm run lint        # standard
npm run mocha       # 137 unit tests
npm run test:e2e    # smoke test against a running instance
```

Database migrations run automatically in Docker; locally use
`node_modules/.bin/sequelize db:migrate` with `CMD_DB_URL` set.

## Built on CodiMD

This project is a modified distribution of CodiMD 2.6.0, which is itself built on the
HackMD source code. Upstream documentation, including the full markdown syntax reference
and the original configuration list, lives at
[hackmdio/codimd](https://github.com/hackmdio/codimd). CodiMD Rev keeps the upstream
editor, real-time collaboration engine and API, and tracks its own changes in
[IMPROVEMENTS.md](IMPROVEMENTS.md).

## License

AGPL-3.0, inherited from upstream. See [LICENSE](LICENSE).
