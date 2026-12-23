#!/usr/bin/env bash
set -e

# 1. Start $0 embedded Redis automatically when no external Redis URL is provided
#    and EMBEDDED_REDIS is not explicitly disabled ("0" / "false").
EMBEDDED_FLAG="${EMBEDDED_REDIS:-1}"
HAS_EXTERNAL_REDIS=0
if [ -n "${REDIS_PRIVATE_URL:-}" ] || [ -n "${REDIS_URL:-}" ] || [ -n "${REDISHOST:-}" ]; then
    HAS_EXTERNAL_REDIS=1
fi

if [ "$HAS_EXTERNAL_REDIS" -eq 0 ] && [ "$EMBEDDED_FLAG" != "0" ] && [ "$EMBEDDED_FLAG" != "false" ] && [ "$EMBEDDED_FLAG" != "False" ]; then
    if command -v redis-server >/dev/null 2>&1; then
        echo "Starting embedded Redis (127.0.0.1:6379, maxmemory 32mb allkeys-lru, no disk I/O)..."
        redis-server \
            --daemonize yes \
            --bind 127.0.0.1 \
            --port 6379 \
            --maxmemory 32mb \
            --maxmemory-policy allkeys-lru \
            --save "" \
            --appendonly no \
            --tcp-keepalive 60 \
            --loglevel warning

        # Wait up to 3s for Redis readiness
        for _ in 1 2 3 4 5 6; do
            if redis-cli -h 127.0.0.1 -p 6379 ping >/dev/null 2>&1; then
                echo "Embedded Redis is ready (PONG)."
                break
            fi
            sleep 0.5
        done
    else
        echo "WARNING: redis-server not found; Django will fall back gracefully."
    fi
fi

# 2. Ensure pending Django migrations are always applied before Daphne serves traffic.
#    Idempotent (~0.3s no-op when preDeployCommand already ran them); set RUN_MIGRATIONS_ON_START=0 to opt out.
if [ "${RUN_MIGRATIONS_ON_START:-1}" != "0" ] && [ "${RUN_MIGRATIONS_ON_START:-1}" != "false" ]; then
    echo "Applying pending Django migrations..."
    python manage.py migrate --noinput
fi

# 3. Only create MySQL DatabaseCache table if Redis is explicitly disabled
if [ "$HAS_EXTERNAL_REDIS" -eq 0 ] && { [ "$EMBEDDED_FLAG" = "0" ] || [ "$EMBEDDED_FLAG" = "false" ] || [ "$EMBEDDED_FLAG" = "False" ]; }; then
    echo "Ensuring DatabaseCache table exists (Redis disabled fallback)..."
    python manage.py createcachetable || true
fi

echo "Starting ASGI Server (Daphne) on port ${PORT:-8000}..."
exec daphne -b 0.0.0.0 -p "${PORT:-8000}" attendance_saas.asgi:application
