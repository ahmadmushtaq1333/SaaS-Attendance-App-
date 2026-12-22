"""
Quorum Before-vs-After Performance & Cost Efficiency Benchmark.

Measures real SQL query counts, API response latencies (p50/p95), ETag 304 payload
savings, 200-student auditorium QR scan stampede efficiency, and rate-limiter throughput
against a live local Redis 7 server (or LocMemCache fallback if Docker isn't running).

Run:
    python benchmark_performance.py
"""
from __future__ import annotations

from datetime import timedelta
import os
import statistics
import sys
import time

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "attendance_saas.settings.dev")

import django

django.setup()

from django.conf import settings
from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.db import connection, reset_queries
from django.test.utils import CaptureQueriesContext, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from apps.attendance.models import AttendanceRecord, AttendanceSession, QRToken
from apps.courses.models import Course, CourseInstructor, Enrollment
from apps.institutions.models import Department, Institution
from shared.redis_config import build_redis_cache_config, ping_redis

User = get_user_model()


def _percentile(values: list[float], pct: float) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    idx = min(len(ordered) - 1, max(0, int(round((pct / 100.0) * (len(ordered) - 1)))))
    return ordered[idx]


def _seed_benchmark_dataset():
    """Creates an isolated benchmark institution with 120 students, 3 courses, and 15 sessions."""
    slug = "bench-uni-perf"
    Institution.objects.filter(slug=slug).delete()
    User.objects.filter(email__endswith="@bench-perf.test").delete()

    inst = Institution.objects.create(name="Bench University", slug=slug)
    dept = Department.objects.create(name="Computer Science", institution=inst)

    admin = User.objects.create_user(
        email="admin@bench-perf.test", password="pw", role="admin", institution=inst
    )
    teacher = User.objects.create_user(
        email="teacher@bench-perf.test", password="pw", role="teacher", institution=inst
    )

    students = []
    for i in range(120):
        st = User.objects.create_user(
            email=f"stu{i:03d}@bench-perf.test",
            password="pw",
            role="student",
            institution=inst,
            department=dept,
            full_name=f"Student {i:03d}",
        )
        students.append(st)

    courses = []
    for c_idx in range(3):
        c = Course.objects.create(name=f"CS-{301 + c_idx} Systems", institution=inst, department=dept)
        CourseInstructor.objects.create(course=c, instructor=teacher, is_primary=True)
        Enrollment.objects.bulk_create([Enrollment(student=st, course=c) for st in students])
        courses.append(c)

    now = timezone.now()
    for c in courses:
        enrs = list(Enrollment.objects.filter(course=c))
        for s_idx in range(5):
            sess = AttendanceSession.objects.create(
                course=c,
                start_time=now - timedelta(days=5 - s_idx),
                expiry_time=now - timedelta(days=5 - s_idx) + timedelta(hours=1),
                topic=f"Lecture {s_idx + 1}",
            )
            # 70% attendance across historical sessions
            AttendanceRecord.objects.bulk_create([
                AttendanceRecord(
                    enrollment=enr,
                    session=sess,
                    timestamp=sess.start_time + timedelta(minutes=5),
                    sync_status="synced",
                )
                for j, enr in enumerate(enrs)
                if (j + s_idx) % 10 < 7
            ])

    return inst, admin, teacher, students, courses


def _cleanup_benchmark_dataset():
    Institution.objects.filter(slug="bench-uni-perf").delete()
    User.objects.filter(email__endswith="@bench-perf.test").delete()


def _measure_endpoint(client: APIClient, url: str, iterations: int = 10, *, clear_cache_each: bool = False, use_etag: bool = False):
    latencies_ms = []
    query_counts = []
    payload_bytes = []
    etag = None

    for _ in range(iterations):
        if clear_cache_each:
            cache.clear()
        headers = {"HTTP_IF_NONE_MATCH": etag} if (use_etag and etag) else {}
        with CaptureQueriesContext(connection) as ctx:
            t0 = time.perf_counter()
            res = client.get(url, **headers)
            dt_ms = (time.perf_counter() - t0) * 1000.0
        assert res.status_code in (200, 304), f"Unexpected status {res.status_code} for {url}"
        if res.status_code == 200 and "ETag" in res:
            etag = res["ETag"]
        latencies_ms.append(dt_ms)
        query_counts.append(len(ctx.captured_queries))
        payload_bytes.append(len(res.content))

    return {
        "queries_avg": round(statistics.mean(query_counts), 1),
        "p50_ms": round(_percentile(latencies_ms, 50), 2),
        "p95_ms": round(_percentile(latencies_ms, 95), 2),
        "bytes_avg": int(statistics.mean(payload_bytes)),
    }


def _measure_scan_stampede(teacher, students, course, *, simulate_uncached: bool):
    """Measures 120 students scanning a live QR code back-to-back."""
    cache.clear()
    now = timezone.now()
    sess = AttendanceSession.objects.create(
        course=course,
        start_time=now,
        expiry_time=now + timedelta(minutes=60),
        topic="Stampede Bench",
    )
    tok = QRToken.objects.create(session=sess, expiry_time=now + timedelta(seconds=60))

    total_queries = 0
    latencies_ms = []
    client = APIClient()

    for st in students:
        if simulate_uncached:
            cache.clear()
        client.force_authenticate(user=st)
        with CaptureQueriesContext(connection) as ctx:
            t0 = time.perf_counter()
            res = client.post("/api/attendance/mark/", {"token_uuid": str(tok.token_uuid)}, format="json")
            dt_ms = (time.perf_counter() - t0) * 1000.0
        assert res.status_code == 201, f"Expected 201, got {res.status_code}: {res.data}"
        total_queries += len(ctx.captured_queries)
        latencies_ms.append(dt_ms)

    sess.delete()
    total_ms = sum(latencies_ms)
    return {
        "students": len(students),
        "total_queries": total_queries,
        "queries_per_scan": round(total_queries / len(students), 2),
        "p50_ms": round(_percentile(latencies_ms, 50), 2),
        "p95_ms": round(_percentile(latencies_ms, 95), 2),
        "total_ms": round(total_ms, 1),
    }


def _measure_rate_limit_burst(n: int = 100):
    cache.clear()
    t0 = time.perf_counter()
    for i in range(n):
        key = f"bench:rl:{i % 20}"
        if not cache.add(key, 1, timeout=60):
            cache.incr(key)
    dt_ms = (time.perf_counter() - t0) * 1000.0
    return {"ops": n, "total_ms": round(dt_ms, 2), "avg_ms": round(dt_ms / n, 3)}


def main():
    live_redis_url = os.environ.get("BENCH_REDIS_URL", "redis://127.0.0.1:6379/0")
    redis_live = ping_redis(live_redis_url, timeout=1.0)
    print(f"=== Quorum Performance Benchmark (Live Redis: {redis_live}) ===")

    caches_override = (
        {"default": build_redis_cache_config(live_redis_url, db_index=0, max_connections=64, key_prefix="quorum_bench")}
        if redis_live
        else settings.CACHES
    )

    with override_settings(CACHES=caches_override):
        cache.clear()
        inst, admin, teacher, students, courses = _seed_benchmark_dataset()
        try:
            admin_client = APIClient()
            admin_client.force_authenticate(user=admin)
            teacher_client = APIClient()
            teacher_client.force_authenticate(user=teacher)

            endpoints = [
                ("AdminStatsView (/api/admin/stats/)", admin_client, "/api/admin/stats/"),
                ("TeacherOverviewView (/api/reports/teacher/overview/)", teacher_client, "/api/reports/teacher/overview/"),
                ("CourseReportView (/api/reports/course/<id>/)", teacher_client, f"/api/reports/course/{courses[0].id}/"),
                ("NotificationsView (/api/auth/notifications/)", admin_client, "/api/auth/notifications/"),
            ]

            print("\n--- 1. Dashboard & Report Endpoints (Cold DB vs Warm Redis vs ETag 304) ---")
            for name, client, url in endpoints:
                cold = _measure_endpoint(client, url, iterations=5, clear_cache_each=True)
                # Prime cache once then measure warm hits
                cache.clear()
                client.get(url)
                warm = _measure_endpoint(client, url, iterations=10, clear_cache_each=False)
                etag304 = _measure_endpoint(client, url, iterations=10, clear_cache_each=False, use_etag=True)
                print(f"\n{name}")
                print(f"  Cold (Uncached DB): queries={cold['queries_avg']}, p50={cold['p50_ms']}ms, p95={cold['p95_ms']}ms, payload={cold['bytes_avg']} B")
                print(f"  Warm (Redis Cache): queries={warm['queries_avg']}, p50={warm['p50_ms']}ms, p95={warm['p95_ms']}ms, payload={warm['bytes_avg']} B")
                print(f"  ETag (304 Slow-3G): queries={etag304['queries_avg']}, p50={etag304['p50_ms']}ms, p95={etag304['p95_ms']}ms, payload={etag304['bytes_avg']} B")

            print("\n--- 2. Session Start Payload Size (Default PNG vs ?lightweight=1) ---")
            r_png = teacher_client.post("/api/sessions/", {"course_id": courses[0].id}, format="json")
            png_bytes = len(r_png.content)
            teacher_client.post(f"/api/sessions/{r_png.data['id']}/stop/")
            r_light = teacher_client.post("/api/sessions/?lightweight=1", {"course_id": courses[0].id}, format="json")
            light_bytes = len(r_light.content)
            teacher_client.post(f"/api/sessions/{r_light.data['id']}/stop/")
            reduction = round((1 - light_bytes / max(1, png_bytes)) * 100, 1)
            print(f"  With Base64 PNG: {png_bytes} B -> With ?lightweight=1: {light_bytes} B ({reduction}% smaller)")

            print("\n--- 3. 120-Student Auditorium QR Scan Stampede (Uncached vs Redis Hot-Path) ---")
            stampede_before = _measure_scan_stampede(teacher, students, courses[1], simulate_uncached=True)
            stampede_after = _measure_scan_stampede(teacher, students, courses[2], simulate_uncached=False)
            q_saved = stampede_before["total_queries"] - stampede_after["total_queries"]
            q_pct = round((q_saved / max(1, stampede_before["total_queries"])) * 100, 1)
            print(f"  Uncached (Before): total_queries={stampede_before['total_queries']} ({stampede_before['queries_per_scan']}/scan), p50={stampede_before['p50_ms']}ms, total={stampede_before['total_ms']}ms")
            print(f"  Redis Hot-Path:    total_queries={stampede_after['total_queries']} ({stampede_after['queries_per_scan']}/scan), p50={stampede_after['p50_ms']}ms, total={stampede_after['total_ms']}ms")
            print(f"  DB Queries Saved:  {q_saved} queries ({q_pct}% reduction per 120-student burst)")

            print("\n--- 4. Atomic Rate-Limiter Burst (100 ops) ---")
            rl = _measure_rate_limit_burst(100)
            print(f"  100 atomic add/incr ops: total={rl['total_ms']}ms (avg {rl['avg_ms']}ms/op)")

            if redis_live:
                import redis
                r_client = redis.Redis.from_url(live_redis_url)
                info = r_client.info("memory")
                used_human = info.get("used_memory_human", "n/a")
                peak_human = info.get("used_memory_peak_human", "n/a")
                r_client.close()
                print(f"\n--- 5. Live Redis Memory Usage After Full Benchmark ---")
                print(f"  Used Memory: {used_human} | Peak Memory: {peak_human} (Cap: 32M)")
        finally:
            cache.clear()
            _cleanup_benchmark_dataset()


if __name__ == "__main__":
    main()
