CodiMD Rev
===

English | [简体中文](README.zh-CN.md)

This is a fork of [CodiMD 2.6.0](https://github.com/hackmdio/codimd) with local
(LAN/offline) deployment in mind. Changes are summarised in
[IMPROVEMENTS.md](IMPROVEMENTS.md) and [DEPENDENCY-UPGRADE.md](DEPENDENCY-UPGRADE.md).

Highlights:

- assets are served from the image by default (`CMD_USECDN=false`), no public CDN needed
- MathJax and mermaid load on demand instead of on every note
- accounts are provisioned from `users/users.yml`; self-service registration is off
- new notes default to `limited`, so only signed-in users can open them
- trash for deleted notes, slash commands, note templates, copy-section links,
  keyboard navigation in the table of contents
- PDF export renders formulas and mermaid diagrams and adds page numbers
- dependencies bumped off the critical advisories (Sequelize 5 -> 6, xmldom -> @xmldom/xmldom)

Docker quick start:

```bash
cp .env.example .env
cp users/users.example.yml users/users.yml   # add accounts here
docker compose up -d --build
```

---

The rest of this file is the upstream CodiMD documentation.

CodiMD
===

[![build status][build-image]][build-url]
[![version][github-version-badge]][github-release-page]
[![Gitter][gitter-image]][gitter-url]
[![Matrix][matrix-image]][matrix-url]
[![POEditor][poeditor-image]][poeditor-url]

CodiMD lets you collaborate in real-time with markdown.
Built on [HackMD](https://hackmd.io) source code, CodiMD lets you host and control your team's content with speed and ease.

![screenshot](https://raw.githubusercontent.com/hackmdio/codimd/develop/public/screenshot.png)

<!-- START doctoc generated TOC please keep comment here to allow auto update -->
<!-- DON'T EDIT THIS SECTION, INSTEAD RE-RUN doctoc TO UPDATE -->
# Table of Contents

- [HackMD](#hackmd)
- [CodiMD - The Open Source HackMD](#codimd---the-open-source-hackmd)
- [Documentation](#documentation)
  - [Deployment](#deployment)
  - [Configuration](#configuration)
  - [Upgrading and Migration](#upgrading-and-migration)
  - [Developer](#developer)
- [Contribution and Discussion](#contribution-and-discussion)
- [Browser Support](#browser-support)
- [License](#license)

<!-- END doctoc generated TOC please keep comment here to allow auto update -->

## HackMD

[HackMD](https://hackmd.io) helps developers write better documents and build active communities with open collaboration.
HackMD is built with one promise - **You own and control all your content**:
- You should be able to easily [download all your online content at once](https://hackmd.io/c/news/%2Fs%2Fr1cx3a3SE).
- Your content formatting should be portable as well. (That's why we choose [markdown](https://hackmd.io/features#Typography).)
- You should be able to control your content's presentation with HTML, [slide mode](https://hackmd.io/p/slide-example), or [book mode](https://hackmd.io/c/book-example/).

## CodiMD - The Open Source HackMD

CodiMD is the free software version of [HackMD](https://hackmd.io), developed and open sourced by the HackMD team with reduced features (without book mode), you can use CodiMD for your community and own all your data. *(See the [origin of the name CodiMD](https://github.com/hackmdio/hackmd/issues/720).)* 

CodiMD is perfect for open communities, while HackMD emphasizes on permission and access controls for commercial use cases. 

HackMD team is committed to keep CodiMD open source. All contributions are welcome!

## Documentation
You would find all documentation here: [CodiMD Documentation](https://hackmd.io/c/codimd-documentation)

### Deployment
If you want to spin up an instance and start using immediately, see [Docker deployment](https://hackmd.io/c/codimd-documentation/%2Fs%2Fcodimd-docker-deployment).
If you want to contribute to the project, start with [manual deployment](https://hackmd.io/c/codimd-documentation/%2Fs%2Fcodimd-manual-deployment).

#### Docker Compose from source

This repository ships a `Dockerfile` and a `docker-compose.yml` that build the current checkout and run it next to a PostgreSQL container:

```bash
cp .env.example .env    # adjust CMD_SESSION_SECRET, CMD_DOMAIN and POSTGRES_PASSWORD
docker compose up -d --build
```

The image is built on Node 22, contains Chromium (used by the server side PDF export) and runs `sequelize db:migrate` on startup. Visit `http://localhost:3000` afterwards. Set `CMD_ALLOW_ANONYMOUS=true` in `.env` if guests should create notes without an account.

Pages, assets and redirects are generated for the host and port of the incoming request, so the same instance is reachable through `localhost`, a LAN IP or a reverse proxy without changing `CMD_DOMAIN`. That value is only used for canonical links such as OAuth callbacks and e-mails.


### Configuration
CodiMD is highly customizable, learn about all configuration options of networking, security, performance, resources, privilege, privacy, image storage, and authentication in [CodiMD Configuration](https://hackmd.io/c/codimd-documentation/%2Fs%2Fcodimd-configuration).

### Upgrading and Migration
Upgrade CodiMD from previous version? See [this guide](https://hackmd.io/c/codimd-documentation/%2Fs%2Fcodimd-upgrade)<br>
Migrating from Etherpad? Follow [this guide](https://hackmd.io/c/codimd-documentation/%2Fs%2Fcodimd-migration-etherpad)

### Developer
Join our contributor community! Start from deploying [CodiMD manually](https://hackmd.io/c/codimd-documentation/%2Fs%2Fcodimd-manual-deployment), [connecting to your own database](https://hackmd.io/c/codimd-documentation/%2Fs%2Fcodimd-db-connection), [learn about the project structure](https://hackmd.io/c/codimd-documentation/%2Fs%2Fcodimd-project-structure), to [build your changes](https://hackmd.io/c/codimd-documentation/%2Fs%2Fcodimd-webpack) with the help of webpack.

## Contribution and Discussion
All contributions are welcome! Even asking a question helps.

| Project | Contribution Types | Contribution Venue |
| ------- | ------------------ | ------------------ |
|**CodiMD**|:couple: Community chat|[Gitter][gitter-url]|
||:bug: Issues, bugs, and feature requests|[Issue tracker](https://github.com/hackmdio/codimd/issues)|
||:books: Improve documentation|[Documentations](https://hackmd.io/c/codimd-documentation)|
||:pencil: Translation|[POEditor][poeditor-url]|
||:coffee: Donation|[Buy us coffee](https://www.paypal.com/cgi-bin/webscr?cmd=_donations&business=KDGS4PREHX6QQ&lc=US&item_name=HackMD&currency_code=USD&bn=PP%2dDonationsBF%3abtn_donate_LG%2egif%3aNonHosted)|
|**HackMD**|:question: Issues related to [HackMD](https://hackmd.io/)|[Issue tracker](https://github.com/hackmdio/hackmd-io-issues/issues)|
||:pencil2: Translation|[hackmd-locales](https://github.com/hackmdio/hackmd-locales/tree/master/locales)|

## Browser Support

CodiMD is a service that runs on Node.js, while users use the service through browsers. We support your users using the following browsers: 
- <img src="https://raw.githubusercontent.com/alrra/browser-logos/master/src/chrome/chrome_48x48.png" alt="Chrome" width="24px" height="24px" /> Chrome >= 47, Chrome for Android >= 47
- <img src="https://raw.githubusercontent.com/alrra/browser-logos/master/src/safari/safari_48x48.png" alt="Safari" width="24px" height="24px" /> Safari >= 9, iOS Safari >= 8.4
- <img src="https://raw.githubusercontent.com/alrra/browser-logos/master/src/firefox/firefox_48x48.png" alt="Firefox" width="24px" height="24px" /> Firefox >= 44
- <img src="https://raw.githubusercontent.com/alrra/browser-logos/master/src/edge/edge_48x48.png" alt="Edge" width="24px" height="24px" /> Edge >= 12
- <img src="https://raw.githubusercontent.com/alrra/browser-logos/master/src/opera/opera_48x48.png" alt="Opera" width="24px" height="24px" /> Opera >= 34, Opera Mini not supported
- Android Browser >= 4.4

To stay up to date with your installation it's recommended to subscribe the [release feed][github-release-feed].

## License

**License under AGPL.**

[gitter-image]: https://img.shields.io/badge/gitter-hackmdio/codimd-blue.svg
[gitter-url]: https://gitter.im/hackmdio/hackmd
[build-image]: https://github.com/hackmdio/codimd/actions/workflows/build.yml/badge.svg
[build-url]: https://github.com/hackmdio/codimd/actions/workflows/build.yml
[github-version-badge]: https://img.shields.io/github/release/hackmdio/codimd.svg
[github-release-page]: https://github.com/hackmdio/codimd/releases
[github-release-feed]: https://github.com/hackmdio/codimd/releases.atom
[poeditor-image]: https://img.shields.io/badge/POEditor-translate-blue.svg
[poeditor-url]: https://poeditor.com/join/project/q0nuPWyztp
[matrix-image]: https://img.shields.io/matrix/hackmdio_hackmd:gitter.im?color=blue&logo=matrix
[matrix-url]: https://matrix.to/#/#hackmdio_hackmd:gitter.im

### Reverse proxy and TLS

Terminate TLS in front of the container and keep `CMD_PROTOCOL_USESSL=true` so links and OAuth callbacks use `https`. A minimal Caddy example:

```caddyfile
notes.example.com {
    reverse_proxy 127.0.0.1:3000
}
```

With a reverse proxy, the page, assets and redirects follow the `Host` header, so `CMD_DOMAIN` only needs to match the public name for OAuth/SAML callbacks and e-mails.

### Data, backup and reset

`docker compose down` keeps the `database-data` and `uploads` volumes. `docker compose down -v` deletes them, including every note.

```bash
docker compose exec database pg_dump -U codimd codimd > backup.sql
```

If `POSTGRES_PASSWORD` is changed after the volume was created, PostgreSQL keeps the old password and the app keeps restarting; the entrypoint now prints this hint. Either restore the original password or recreate the volume with `docker compose down -v`.

### Offline assets

Static assets are served from the container by default (`CMD_USECDN=false`): Bootstrap, MathJax, mermaid and the rest come from `/build` and `/js`, so the instance works without internet access. Set `CMD_USECDN=true` only when you explicitly want the public CDNs.

### Accounts without public registration

The email sign-in flow has no registration form. Provision accounts from a
YAML file instead:

```bash
cp users/users.example.yml users/users.yml
# edit: email plus password (or passwordHash)
docker compose restart codimd
```

The file is mounted read-only at `/codimd/users/users.yml` and imported before
the app starts. Missing accounts are created, existing ones are skipped unless
`updateExisting: true` is set (then the password is replaced), and accounts are
never deleted. `passwordHash` takes the hex value CodiMD already stores in
`Users.password`, so the plain-text password never has to be in the file:

```bash
docker compose exec database psql -U codimd -d codimd \
  -c "SELECT password FROM \"Users\" WHERE email = 'alice@example.com';"
```

`users/users.yml` contains credentials and is ignored by git; keep it readable
only by the deploy user (`chmod 600`).

### Default note permission

Notes created by a signed-in user get the `limited` permission: only signed-in
users can open them, anonymous visitors are redirected to the sign-in page. Notes
created anonymously (no owner) stay `freely`, because they have no owner to scope
them to.

Override with `CMD_DEFAULT_PERMISSION` (default `limited`). The permission menu
in the editor still allows switching a note to freely/editable/locked/protected/
private.
