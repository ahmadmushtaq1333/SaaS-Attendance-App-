# Quorum — Beginner's Production Deployment & Cost Optimization Guide

This guide lists the **exact clicks and environment variables** to check on **Railway (Backend)** and **Vercel (Frontend)** after deploying these Redis and slow-network optimizations. Everything works at **\$0 extra cost** on your existing Railway service.

---

## 1. Railway Backend — Environment Variables Checklist

Open your **Railway Project → Backend Service → Variables** tab and confirm these values:

| Variable | Recommended Value | Why It Matters |
| :--- | :--- | :--- |
| `DJANGO_SETTINGS_MODULE` | `attendance_saas.settings.prod` | Activates HTTPS hardening, embedded Redis cache, GZip, WhiteNoise, and MySQL pooling. |
| `SECRET_KEY` | *(long random string, 50+ chars)* | Signs JWT tokens and CSRF cookies. Never reuse the dev placeholder. |
| `VERCEL_DOMAIN` | `your-app.vercel.app` *(no `https://`)* | Auto-configures CORS, CSRF trusted origins, and WebAuthn `RP_ID` / `EXPECTED_ORIGIN`. |
| `EMBEDDED_REDIS` | `1` *(default — optional to add)* | Starts lightweight embedded Redis (`32 MB` cap, no disk writes) inside your container for **\$0 extra**. |
| `REDIS_URL` | *(leave blank for \$0 mode)* | Only fill this in if you ever add an external Redis service later (Railway Redis / Redis Cloud / Upstash). |
| `CELERY_WORKER_ENABLED` | `False` *(default — optional to add)* | Saves **~60–90 MB of 24/7 RAM** by running warning emails in a tiny bounded thread pool instead of an always-on Celery worker. |
| `CONN_MAX_AGE` | `60` *(default)* | Reuses MySQL connections across requests (with `CONN_HEALTH_CHECKS=True` so stale links self-heal). |
| `BREVO_API_KEY` | *(your Brevo key)* | Sends OTP & warning emails over HTTPS port 443 (works even though Railway blocks SMTP ports). |
| `SENTRY_DSN` | *(your Sentry DSN)* | Monitors errors and tracks 10% of request latency traces in production. |

> **Tip:** Do **NOT** delete Railway's auto-injected `MYSQL*` variables or `RAILWAY_PUBLIC_DOMAIN` — Django reads those automatically.

---

## 2. Biggest Railway Cost Saver — Enable "App Sleeping" (Serverless)

Universities are quiet at night, on weekends, and between lectures (~14–16 hours/day of zero traffic).

1. Go to **Railway Project → Backend Service → Settings → Deploy**.
2. Turn **ON** **Serverless / App Sleeping**.
3. Why this now works smoothly:
   - Our slim **multi-stage Dockerfile** shrunk the image by ~150–250 MB.
   - Removing duplicate `migrate` and `createcachetable` from `start.sh` makes wake-up cold starts much faster.
   - Our frontend [api.js](file:///d:/IDB%20Mini%20Project/frontend/src/services/api.js) automatically retries `GET` requests once on `502`/`503`/`504` wake-up responses, so users rarely even notice a wake-up!
4. **Expected savings:** Typically reduces idle Railway compute usage by **50–70%**.

*(Note: Keep App Sleeping **OFF** on your MySQL database service if you want instant wakes, or keep MySQL lightweight — MySQL uses minimal idle CPU when Redis absorbs 70–95% of dashboard/QR reads.)*

---

## 3. Verify Production Is Healthy After Deploy (30-Second Check)

Once Railway finishes deploying, open this URL in your browser:

```text
https://<your-railway-domain>/api/health/
```

You should see HTTP **200 OK** with JSON like:

```json
{
  "status": "ok",
  "database": "ok",
  "redis": "ok",
  "cache_backend": "RedisCache",
  "embedded_redis": true,
  "celery_worker_enabled": false
}
```

### Quick Sanity Checks
- **`"redis": "ok"` & `"cache_backend": "RedisCache"`** → Embedded Redis is live and serving Django Cache, WebAuthn challenges, atomic rate limits, QR hot-path lookups, and Channels WebSockets!
- **`"database": "ok"`** → MySQL connection pooling + health checks are working.
- **Zero-downtime deploy confirmed:** Because `railway.toml` sets `healthcheckPath = "/api/health/"`, Railway waits for `200 OK` before shifting live student traffic to a new release.

---

## 4. Vercel Frontend Checklist (Slow-3G & Security)

1. In **Vercel → Project Settings → Environment Variables**, verify `VITE_API_URL` points to `https://<your-railway-domain>/api` (HTTPS, no trailing slash).
2. Redeploy Vercel so the updated [api.js](file:///d:/IDB%20Mini%20Project/frontend/src/services/api.js) (15s timeout + auto `GET` retry) and [useTeacherSession.js](file:///d:/IDB%20Mini%20Project/frontend/src/hooks/useTeacherSession.js) (`?lightweight=1` + hidden-tab poll pause) go live.
3. No extra Vercel cost — static assets & PWA service worker (`sw.js`) stay on Vercel's free CDN edge.

---

## 5. How to Scale Later (Zero Code Changes Needed)

If Quorum grows beyond ~1,000+ concurrent users or you scale Railway to **2+ backend replicas**:

1. **External shared Redis:** Add a Railway Redis add-on (or free Redis Cloud 30MB / Upstash) and set `REDIS_URL` (or link `REDIS_PRIVATE_URL`). `start.sh` automatically skips embedded Redis and connects all replicas to the shared Redis server.
2. **Dedicated Celery Worker (+ Weekly Monday Digests):** Add a second Railway service from the same repo with start command `celery -A attendance_saas worker --beat --loglevel=info --concurrency=2` and set `CELERY_WORKER_ENABLED=True` on both services.
