# ── Stage 1: Build Python wheels (keeps gcc & C headers out of final image) ────
FROM python:3.11-slim AS builder

ENV PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

RUN apt-get update && apt-get install -y --no-install-recommends \
    gcc \
    default-libmysqlclient-dev \
    pkg-config \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /build
COPY requirements.txt .
RUN pip wheel --wheel-dir /wheels -r requirements.txt


# ── Stage 2: Minimal production runtime (~150-250 MB smaller than single-stage) ─
FROM python:3.11-slim AS runtime

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PIP_NO_CACHE_DIR=1

# Install ONLY runtime shared library for mysqlclient + lightweight embedded Redis
RUN apt-get update && apt-get install -y --no-install-recommends \
    libmariadb3 \
    redis-server \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY --from=builder /wheels /wheels
COPY requirements.txt .
RUN pip install --no-cache-dir --no-index --find-links=/wheels -r requirements.txt \
    && rm -rf /wheels

COPY . .

# Strip any Windows CRLF line endings and ensure start.sh is executable
RUN sed -i 's/\r$//' /app/start.sh && chmod +x /app/start.sh

# Collect static files for WhiteNoise to serve
RUN DJANGO_SETTINGS_MODULE=attendance_saas.settings.prod \
    SECRET_KEY=build-time-placeholder \
    EMBEDDED_REDIS=0 \
    DB_HOST=localhost \
    MYSQLDATABASE=placeholder \
    MYSQLUSER=placeholder \
    MYSQLPASSWORD=placeholder \
    MYSQLHOST=localhost \
    MYSQLPORT=3306 \
    python manage.py collectstatic --noinput || true

EXPOSE 8000

# Railway uses startCommand from railway.toml (bash start.sh).
# Fallback CMD for local `docker run`.
CMD ["bash", "start.sh"]
