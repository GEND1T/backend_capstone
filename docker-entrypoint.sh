#!/bin/sh
set -e

echo "[backend] Applying Prisma migrations..."
npx prisma migrate deploy

if [ "${RUN_SEED:-false}" = "true" ]; then
  echo "[backend] Running database seed..."
  npm run seed
fi

echo "[backend] Starting NestJS server..."
exec node dist/main.js
