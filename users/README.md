# Provisioned accounts

`docker-compose.yml` mounts this directory at `/codimd/users` and imports
`/codimd/users/users.yml` before the app starts.

1. `cp users/users.example.yml users/users.yml`
2. add `email` plus either `password` or `passwordHash` per account
3. `docker compose restart codimd`

The import is idempotent: missing accounts are created, existing accounts are
skipped unless the file sets `updateExisting: true`. Accounts are never
deleted. Because the file contains credentials, `users/users.yml` is ignored by
git; on the host, restrict it with `chmod 600 users/users.yml`.
