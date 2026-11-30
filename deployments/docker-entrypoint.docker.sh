#!/bin/sh
set -e

CMD_AUTO_MIGRATE="${CMD_AUTO_MIGRATE:-true}"

run_migrations() {
  echo "Running database migrations..."
  if ./node_modules/.bin/sequelize db:migrate; then
    return 0
  fi
  cat >&2 <<'MSG'

Database migrations failed.

If PostgreSQL already has a data volume from an earlier run, the password in
POSTGRES_PASSWORD must stay the same as the one that initialised that volume.
The postgres image ignores a new password once the volume exists, so the app
cannot log in and keeps restarting.

  - keep the original password in .env, or
  - start over with a new volume (this deletes all notes):
      docker compose down -v && docker compose up -d

MSG
  return 1
}

if [ -n "$CMD_DB_URL" ] && [ "$CMD_AUTO_MIGRATE" = "true" ]; then
  run_migrations || exit 1
fi

if [ -n "$CMD_USERS_FILE" ] && [ -f "$CMD_USERS_FILE" ]; then
  echo "Importing accounts from $CMD_USERS_FILE..."
  if ! node ./lib/users/import.js; then
    echo "Account import failed. Fix $CMD_USERS_FILE and restart the container." >&2
    exit 1
  fi
fi

exec node app.js
