"""
Batch Semester Promotion & Graduation Service.

Provides dry-run preview, atomic execution, and 1-click rollback for moving
an entire semester batch (all sections) to the next semester or graduating them.
"""
from __future__ import annotations

import re
from collections import defaultdict
from django.db import transaction
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from apps.accounts.models import CustomUser
from apps.accounts.services.audit_service import AuditLogService
from apps.attendance.models import AttendanceRecord, AttendanceSession
from apps.courses.models import Course, CourseInstructor, Enrollment
from apps.institutions.models import (
    BatchPromotion,
    Department,
    Section,
    Semester,
    StudentPromotionNotice,
)
from shared.admin_scoping import assert_same_admin_scope
from shared.cache_utils import (
    invalidate_admin_caches,
    invalidate_course_caches,
    invalidate_course_enrolled_count,
)


class PromotionConflictError(Exception):
    """Raised when a safety guard requires explicit confirmation (HTTP 409)."""

    def __init__(self, detail: str, code: str, extra: dict | None = None):
        super().__init__(detail)
        self.detail = detail
        self.code = code
        self.extra = extra or {}


def suggest_next_semester_label(source_label: str) -> str:
    text = (source_label or "").strip()
    if not text:
        return "Semester 2"
    match = re.search(r"(\d+)(?!.*\d)", text)
    if match:
        num = int(match.group(1))
        start, end = match.span(1)
        return f"{text[:start]}{num + 1}{text[end:]}"
    return f"{text} (Next)"


def default_student_message(is_graduation: bool, target_label: str = "") -> str:
    if is_graduation:
        return (
            "Congratulations on completing your final semester! "
            "Best wishes for your next chapter."
        )
    label = (target_label or "your next semester").strip()
    return f"Welcome to {label}! Your new semester courses are now live on your dashboard."


def _normalize_int_set(raw_values) -> set[int]:
    result: set[int] = set()
    if not raw_values:
        return result
    for val in raw_values:
        try:
            result.add(int(val))
        except (TypeError, ValueError):
            continue
    return result


def _resolve_source_semester(actor, source_semester_id) -> Semester:
    try:
        sem_id = int(source_semester_id)
    except (TypeError, ValueError):
        raise ValidationError({"source_semester_id": "A valid source semester is required."})

    source_sem = (
        Semester.objects.select_related("department", "department__institution")
        .filter(id=sem_id)
        .first()
    )
    if not source_sem:
        raise ValidationError({"source_semester_id": "Source semester not found."})

    assert_same_admin_scope(
        actor,
        institution_id=source_sem.department.institution_id,
        department_id=source_sem.department_id,
    )
    return source_sem


def _resolve_target_semester_for_preview(
    dept: Department,
    source_sem: Semester,
    is_graduation: bool,
    target_semester_id=None,
    new_target_semester_number: str | None = None,
):
    """Returns (target_semester_obj | None, target_label: str, will_create: bool)."""
    if is_graduation:
        return None, "Graduated", False

    if target_semester_id:
        try:
            tid = int(target_semester_id)
        except (TypeError, ValueError):
            raise ValidationError({"target_semester_id": "Invalid target semester ID."})
        target_sem = Semester.objects.filter(id=tid, department=dept).first()
        if not target_sem:
            raise ValidationError(
                {"target_semester_id": "Target semester must belong to the same department."}
            )
        if target_sem.id == source_sem.id:
            raise ValidationError(
                {"target_semester_id": "Target semester cannot be the same as the source semester."}
            )
        return target_sem, target_sem.number, False

    if new_target_semester_number and str(new_target_semester_number).strip():
        clean_num = str(new_target_semester_number).strip()[:50]
        existing = Semester.objects.filter(department=dept, number__iexact=clean_num).first()
        if existing:
            if existing.id == source_sem.id:
                raise ValidationError(
                    {"new_target_semester_number": "Target semester cannot be the same as the source semester."}
                )
            return existing, existing.number, False
        return None, clean_num, True

    suggested = suggest_next_semester_label(source_sem.number)
    existing = Semester.objects.filter(department=dept, number__iexact=suggested).first()
    if existing and existing.id != source_sem.id:
        return existing, existing.number, False
    return None, suggested, True


def build_promotion_preview(
    actor,
    *,
    source_semester_id,
    is_graduation: bool = False,
    target_semester_id=None,
    new_target_semester_number: str | None = None,
    excluded_student_ids=None,
) -> dict:
    source_sem = _resolve_source_semester(actor, source_semester_id)
    dept = source_sem.department
    inst = dept.institution
    excluded_ids = _normalize_int_set(excluded_student_ids)

    target_sem, target_label, will_create_target_sem = _resolve_target_semester_for_preview(
        dept=dept,
        source_sem=source_sem,
        is_graduation=bool(is_graduation),
        target_semester_id=target_semester_id,
        new_target_semester_number=new_target_semester_number,
    )

    source_sections = list(Section.objects.filter(semester=source_sem).order_by("name"))
    source_section_ids = [s.id for s in source_sections]

    students = list(
        CustomUser.objects.filter(
            role="student",
            is_active=True,
            section_id__in=source_section_ids,
        )
        .select_related("section")
        .order_by("registration_number", "full_name", "email")
    )
    student_ids = [u.id for u in students]
    promoted_student_ids = {u.id for u in students if u.id not in excluded_ids}

    source_courses = list(
        Course.objects.filter(section_id__in=source_section_ids)
        .select_related("section")
        .prefetch_related("course_instructors__instructor")
        .order_by("name")
    )
    source_course_ids = [c.id for c in source_courses]

    # Active enrollments inside source semester courses
    active_source_enrollments = list(
        Enrollment.objects.filter(
            course_id__in=source_course_ids,
            is_active=True,
        ).values("student_id", "course_id")
    )
    enrollments_per_student = defaultdict(int)
    active_students_per_source_course: dict[int, set[int]] = defaultdict(set)
    enrollments_to_archive_count = 0
    for row in active_source_enrollments:
        sid = row["student_id"]
        cid = row["course_id"]
        active_students_per_source_course[cid].add(sid)
        if sid in promoted_student_ids:
            enrollments_to_archive_count += 1
        enrollments_per_student[sid] += 1

    # Live QR sessions currently active in source semester
    now = timezone.now()
    live_sessions_qs = (
        AttendanceSession.objects.filter(
            course_id__in=source_course_ids,
            expiry_time__gt=now,
        )
        .select_related("course", "course__section")
        .order_by("-start_time")
    )
    live_sessions = [
        {
            "id": sess.id,
            "course_id": sess.course_id,
            "course_name": sess.course.name,
            "section_name": sess.course.section.name if sess.course.section else "",
            "expiry_time": sess.expiry_time.isoformat(),
        }
        for sess in live_sessions_qs
    ]

    # Target semester sections, collision detection & matched courses
    target_sections_by_name: dict[str, Section] = {}
    target_courses_by_section: dict[int, list[dict]] = defaultdict(list)
    available_target_courses: list[dict] = []
    collision_info = {
        "has_collision": False,
        "existing_student_count": 0,
        "by_section": [],
        "sample_students": [],
    }

    if not is_graduation and target_sem is not None:
        target_sections = list(Section.objects.filter(semester=target_sem).order_by("name"))
        target_section_ids = [s.id for s in target_sections]
        for ts in target_sections:
            target_sections_by_name[ts.name.strip().lower()] = ts

        existing_target_students = list(
            CustomUser.objects.filter(
                role="student",
                is_active=True,
                section_id__in=target_section_ids,
            )
            .select_related("section")
            .order_by("registration_number", "full_name", "email")
        )
        if existing_target_students:
            sec_counts = defaultdict(int)
            for st in existing_target_students:
                sec_counts[st.section.name if st.section else "Unassigned"] += 1
            collision_info = {
                "has_collision": True,
                "existing_student_count": len(existing_target_students),
                "by_section": [
                    {"section_name": name, "count": count}
                    for name, count in sorted(sec_counts.items())
                ],
                "sample_students": [
                    {
                        "id": st.id,
                        "full_name": st.full_name or st.email,
                        "registration_number": st.registration_number or "",
                        "section_name": st.section.name if st.section else "",
                    }
                    for st in existing_target_students[:8]
                ],
            }

        target_courses = list(
            Course.objects.filter(section_id__in=target_section_ids)
            .select_related("section")
            .prefetch_related("course_instructors__instructor")
            .order_by("name")
        )
        for tc in target_courses:
            item = {
                "id": tc.id,
                "name": tc.name,
                "section_id": tc.section_id,
                "section_name": tc.section.name if tc.section else "",
                "instructors": [
                    {
                        "id": ci.instructor_id,
                        "full_name": ci.instructor.full_name or ci.instructor.email,
                        "email": ci.instructor.email,
                        "is_primary": ci.is_primary,
                    }
                    for ci in tc.course_instructors.all()
                ],
            }
            target_courses_by_section[tc.section_id].append(item)
            available_target_courses.append(item)

    # Unassigned department courses (section=None) can also be linked if desired
    unassigned_dept_courses = list(
        Course.objects.filter(department=dept, section__isnull=True)
        .prefetch_related("course_instructors__instructor")
        .order_by("name")
    )
    for uc in unassigned_dept_courses:
        available_target_courses.append(
            {
                "id": uc.id,
                "name": uc.name,
                "section_id": None,
                "section_name": "Department-wide",
                "instructors": [
                    {
                        "id": ci.instructor_id,
                        "full_name": ci.instructor.full_name or ci.instructor.email,
                        "email": ci.instructor.email,
                        "is_primary": ci.is_primary,
                    }
                    for ci in uc.course_instructors.all()
                ],
            }
        )

    students_by_section: dict[int, list[dict]] = defaultdict(list)
    for st in students:
        students_by_section[st.section_id].append(
            {
                "id": st.id,
                "full_name": st.full_name or st.email,
                "email": st.email,
                "registration_number": st.registration_number or "",
                "active_enrollments_count": enrollments_per_student.get(st.id, 0),
                "excluded": st.id in excluded_ids,
            }
        )

    sections_payload = []
    sections_to_auto_create = 0
    for src_sec in source_sections:
        matched_target_sec = (
            None
            if is_graduation
            else target_sections_by_name.get(src_sec.name.strip().lower())
        )
        will_auto_create = (not is_graduation) and (matched_target_sec is None)
        if will_auto_create:
            sections_to_auto_create += 1

        sec_students = students_by_section.get(src_sec.id, [])
        matched_courses = (
            target_courses_by_section.get(matched_target_sec.id, [])
            if matched_target_sec
            else []
        )
        sections_payload.append(
            {
                "source_section_id": src_sec.id,
                "source_section_name": src_sec.name,
                "target_section_id": matched_target_sec.id if matched_target_sec else None,
                "target_section_name": None if is_graduation else src_sec.name,
                "will_auto_create": will_auto_create,
                "student_count": len(sec_students),
                "promoted_count": sum(1 for s in sec_students if not s["excluded"]),
                "students": sec_students,
                "matched_courses": matched_courses,
                "default_course_ids": [c["id"] for c in matched_courses],
            }
        )

    # Predict instructors to be unassigned on old courses hitting 0 active students
    instructors_to_unassign = []
    total_teacher_links_to_remove = 0
    for sc in source_courses:
        remaining_students = active_students_per_source_course.get(sc.id, set()) - promoted_student_ids
        if len(remaining_students) == 0:
            cis = list(sc.course_instructors.all())
            if cis:
                total_teacher_links_to_remove += len(cis)
                instructors_to_unassign.append(
                    {
                        "course_id": sc.id,
                        "course_name": sc.name,
                        "section_name": sc.section.name if sc.section else "",
                        "instructors": [
                            {
                                "id": ci.instructor_id,
                                "full_name": ci.instructor.full_name or ci.instructor.email,
                                "email": ci.instructor.email,
                                "is_primary": ci.is_primary,
                            }
                            for ci in cis
                        ],
                    }
                )

    other_dept_semesters = [
        {"id": s.id, "number": s.number}
        for s in Semester.objects.filter(department=dept).exclude(id=source_sem.id).order_by("number")
    ]

    return {
        "institution": {"id": inst.id, "name": inst.name},
        "department": {"id": dept.id, "name": dept.name},
        "source_semester": {"id": source_sem.id, "number": source_sem.number},
        "is_graduation": bool(is_graduation),
        "target_semester": (
            None
            if is_graduation
            else {
                "id": target_sem.id if target_sem else None,
                "number": target_label,
                "will_create": will_create_target_sem,
            }
        ),
        "suggested_next_semester": suggest_next_semester_label(source_sem.number),
        "department_semesters": other_dept_semesters,
        "collision": collision_info,
        "live_sessions": live_sessions,
        "sections": sections_payload,
        "available_target_courses": available_target_courses,
        "instructors_to_unassign": instructors_to_unassign,
        "summary": {
            "total_students": len(students),
            "promoted_students": len(promoted_student_ids),
            "held_back_students": len(students) - len(promoted_student_ids),
            "enrollments_to_archive": enrollments_to_archive_count,
            "teachers_to_unassign_count": total_teacher_links_to_remove,
            "courses_to_unassign_count": len(instructors_to_unassign),
            "sections_to_auto_create": sections_to_auto_create,
        },
        "default_student_message": default_student_message(bool(is_graduation), target_label),
    }


@transaction.atomic
def execute_batch_promotion(
    actor,
    *,
    source_semester_id,
    is_graduation: bool = False,
    target_semester_id=None,
    new_target_semester_number: str | None = None,
    excluded_student_ids=None,
    section_course_ids: dict | None = None,
    confirm_collision: bool = False,
    student_message: str | None = None,
    notes: str | None = None,
) -> BatchPromotion:
    source_sem = _resolve_source_semester(actor, source_semester_id)
    dept = source_sem.department
    inst = dept.institution
    excluded_ids = _normalize_int_set(excluded_student_ids)
    is_grad = bool(is_graduation)

    # 1. Resolve or create target semester
    target_sem = None
    target_label = "Graduated"
    if not is_grad:
        if target_semester_id:
            try:
                tid = int(target_semester_id)
            except (TypeError, ValueError):
                raise ValidationError({"target_semester_id": "Invalid target semester ID."})
            target_sem = Semester.objects.filter(id=tid, department=dept).first()
            if not target_sem:
                raise ValidationError(
                    {"target_semester_id": "Target semester must belong to the same department."}
                )
            if target_sem.id == source_sem.id:
                raise ValidationError(
                    {"target_semester_id": "Target semester cannot be the same as the source semester."}
                )
            target_label = target_sem.number
        elif new_target_semester_number and str(new_target_semester_number).strip():
            clean_num = str(new_target_semester_number).strip()[:50]
            existing = Semester.objects.filter(department=dept, number__iexact=clean_num).first()
            if existing:
                if existing.id == source_sem.id:
                    raise ValidationError(
                        {"new_target_semester_number": "Target semester cannot be the same as the source semester."}
                    )
                target_sem = existing
            else:
                target_sem = Semester.objects.create(department=dept, number=clean_num)
            target_label = target_sem.number
        else:
            raise ValidationError(
                {"target_semester_id": "Please select an existing target semester or provide a new semester name."}
            )

        # 2. Target semester batch collision guard
        existing_target_count = CustomUser.objects.filter(
            role="student",
            is_active=True,
            section__semester=target_sem,
        ).count()
        if existing_target_count > 0 and not confirm_collision:
            raise PromotionConflictError(
                detail=(
                    f"{target_sem.number} already has {existing_target_count} active student(s). "
                    "Promote that batch first, or confirm to merge into the same semester."
                ),
                code="TARGET_COLLISION",
                extra={"existing_student_count": existing_target_count},
            )

    # 3. Load source sections and students to promote
    source_sections = list(Section.objects.filter(semester=source_sem).order_by("name"))
    source_section_ids = [s.id for s in source_sections]
    source_section_by_id = {s.id: s for s in source_sections}

    all_source_students = list(
        CustomUser.objects.select_for_update()
        .filter(role="student", is_active=True, section_id__in=source_section_ids)
        .order_by("id")
    )
    promoted_students = [u for u in all_source_students if u.id not in excluded_ids]
    if not promoted_students:
        raise ValidationError({"detail": "No active students selected for promotion."})

    promoted_student_ids = [u.id for u in promoted_students]
    promoted_student_id_set = set(promoted_student_ids)

    # 4. Map / auto-create target sections
    section_map: dict[int, Section | None] = {}
    section_mapping_snapshot: list[dict] = []
    if not is_grad:
        existing_target_secs = {
            s.name.strip().lower(): s
            for s in Section.objects.filter(semester=target_sem)
        }
        for src_sec in source_sections:
            key = src_sec.name.strip().lower()
            tgt_sec = existing_target_secs.get(key)
            auto_created = False
            if tgt_sec is None:
                tgt_sec = Section.objects.create(name=src_sec.name, semester=target_sem)
                existing_target_secs[key] = tgt_sec
                auto_created = True
            section_map[src_sec.id] = tgt_sec
            section_mapping_snapshot.append(
                {
                    "source_section_id": src_sec.id,
                    "source_section_name": src_sec.name,
                    "target_section_id": tgt_sec.id,
                    "target_section_name": tgt_sec.name,
                    "auto_created": auto_created,
                }
            )
    else:
        for src_sec in source_sections:
            section_map[src_sec.id] = None
            section_mapping_snapshot.append(
                {
                    "source_section_id": src_sec.id,
                    "source_section_name": src_sec.name,
                    "target_section_id": None,
                    "target_section_name": None,
                    "auto_created": False,
                }
            )

    # 5. Validate and resolve per-section target courses
    resolved_section_courses: dict[int, list[int]] = {}
    all_selected_course_ids: set[int] = set()
    if not is_grad:
        raw_map = section_course_ids if isinstance(section_course_ids, dict) else None
        for src_sec in source_sections:
            tgt_sec = section_map[src_sec.id]
            str_key = str(src_sec.id)
            if raw_map is not None and (str_key in raw_map or src_sec.id in raw_map):
                raw_ids = raw_map.get(str_key) if str_key in raw_map else raw_map.get(src_sec.id)
                cids = sorted(_normalize_int_set(raw_ids))
            else:
                # Default to auto-matched courses on the mapped target section
                cids = list(
                    Course.objects.filter(section=tgt_sec).values_list("id", flat=True)
                )
            resolved_section_courses[src_sec.id] = cids
            all_selected_course_ids.update(cids)

        if all_selected_course_ids:
            valid_courses = {
                c.id: c
                for c in Course.objects.filter(id__in=all_selected_course_ids)
            }
            if len(valid_courses) != len(all_selected_course_ids):
                raise ValidationError({"section_course_ids": "One or more selected target courses do not exist."})
            for course_obj in valid_courses.values():
                assert_same_admin_scope(
                    actor,
                    institution_id=course_obj.institution_id,
                    department_id=course_obj.department_id,
                )
                if course_obj.department_id != dept.id:
                    raise ValidationError(
                        {"section_course_ids": f"Course '{course_obj.name}' does not belong to {dept.name}."}
                    )

    now = timezone.now()
    final_message = (student_message or "").strip()[:300] or default_student_message(is_grad, target_label)

    # 6. Create BatchPromotion record
    promotion = BatchPromotion.objects.create(
        institution=inst,
        department=dept,
        source_semester=source_sem,
        source_semester_label=source_sem.number,
        target_semester=target_sem,
        target_semester_label=target_label,
        is_graduation=is_grad,
        promoted_by=actor if getattr(actor, "is_authenticated", False) else None,
        status="completed",
        student_count=len(promoted_students),
        section_mapping=section_mapping_snapshot,
        student_message=final_message,
        notes=(notes or "").strip()[:500],
    )

    touched_course_ids: set[int] = set(all_selected_course_ids)

    # 7. Soft-archive old active enrollments in source semester courses
    source_courses = list(
        Course.objects.filter(section_id__in=source_section_ids).select_related("section")
    )
    source_course_ids = [c.id for c in source_courses]
    touched_course_ids.update(source_course_ids)

    archived_qs = Enrollment.objects.filter(
        student_id__in=promoted_student_ids,
        course_id__in=source_course_ids,
        is_active=True,
    )
    archived_count = archived_qs.update(
        is_active=False,
        archived_at=now,
        archived_by_promotion=promotion,
    )

    # 8. Move students to target sections (or mark graduated) and snapshot previous state
    student_snapshots: list[dict] = []
    student_prev_section: dict[int, int] = {}
    for student in promoted_students:
        prev_sec_id = student.section_id
        student_prev_section[student.id] = prev_sec_id
        tgt_sec = section_map.get(prev_sec_id)
        student_snapshots.append(
            {
                "student_id": student.id,
                "prev_section_id": prev_sec_id,
                "prev_institution_id": student.institution_id,
                "prev_department_id": student.department_id,
                "prev_is_graduated": bool(student.is_graduated),
                "new_section_id": tgt_sec.id if tgt_sec else None,
            }
        )
        if is_grad:
            student.section_id = None
            student.institution_id = inst.id
            student.department_id = dept.id
            student.is_graduated = True
        else:
            student.section_id = tgt_sec.id
            student.is_graduated = False

    CustomUser.objects.bulk_update(
        promoted_students,
        ["section_id", "institution_id", "department_id", "is_graduated"],
    )

    # 9. Link / reactivate new semester course enrollments
    created_enrollments_count = 0
    if not is_grad and all_selected_course_ids:
        existing_target_enrollments = {
            (e.student_id, e.course_id): e
            for e in Enrollment.objects.filter(
                student_id__in=promoted_student_ids,
                course_id__in=all_selected_course_ids,
            )
        }
        to_create: list[Enrollment] = []
        to_reactivate: list[Enrollment] = []
        for student in promoted_students:
            src_sec_id = student_prev_section[student.id]
            for cid in resolved_section_courses.get(src_sec_id, []):
                existing_e = existing_target_enrollments.get((student.id, cid))
                if existing_e is None:
                    to_create.append(
                        Enrollment(
                            student_id=student.id,
                            course_id=cid,
                            is_active=True,
                            created_by_promotion=promotion,
                        )
                    )
                elif not existing_e.is_active:
                    existing_e.is_active = True
                    existing_e.archived_at = None
                    existing_e.archived_by_promotion = None
                    existing_e.created_by_promotion = promotion
                    to_reactivate.append(existing_e)

        if to_create:
            Enrollment.objects.bulk_create(to_create, ignore_conflicts=True)
            created_enrollments_count += len(to_create)
        if to_reactivate:
            Enrollment.objects.bulk_update(
                to_reactivate,
                ["is_active", "archived_at", "archived_by_promotion", "created_by_promotion"],
            )
            created_enrollments_count += len(to_reactivate)

    # 10. Auto-unassign teachers from source courses that now have 0 active students
    unassigned_instructors_snapshot: list[dict] = []
    if source_course_ids:
        courses_still_active = set(
            Enrollment.objects.filter(
                course_id__in=source_course_ids,
                is_active=True,
            ).values_list("course_id", flat=True)
        )
        empty_course_ids = [cid for cid in source_course_ids if cid not in courses_still_active]
        if empty_course_ids:
            cis_to_remove = list(
                CourseInstructor.objects.filter(course_id__in=empty_course_ids)
                .select_related("course", "instructor")
            )
            for ci in cis_to_remove:
                unassigned_instructors_snapshot.append(
                    {
                        "course_id": ci.course_id,
                        "course_name": ci.course.name,
                        "instructor_id": ci.instructor_id,
                        "instructor_email": ci.instructor.email,
                        "instructor_name": ci.instructor.full_name or ci.instructor.email,
                        "is_primary": ci.is_primary,
                    }
                )
            if cis_to_remove:
                CourseInstructor.objects.filter(id__in=[ci.id for ci in cis_to_remove]).delete()

    # 11. Create one-time student celebration notices
    notice_type = "graduated" if is_grad else "promoted"
    notice_title = (
        "Congratulations, Graduate!"
        if is_grad
        else f"Promoted to {target_label}"
    )
    StudentPromotionNotice.objects.bulk_create(
        [
            StudentPromotionNotice(
                promotion=promotion,
                student_id=sid,
                notice_type=notice_type,
                title=notice_title,
                message=final_message,
            )
            for sid in promoted_student_ids
        ]
    )

    # 12. Finalize promotion record
    promotion.archived_enrollments_count = archived_count
    promotion.created_enrollments_count = created_enrollments_count
    promotion.unassigned_instructors_count = len(unassigned_instructors_snapshot)
    promotion.student_snapshots = student_snapshots
    promotion.unassigned_instructors = unassigned_instructors_snapshot
    promotion.save(
        update_fields=[
            "archived_enrollments_count",
            "created_enrollments_count",
            "unassigned_instructors_count",
            "student_snapshots",
            "unassigned_instructors",
        ]
    )

    # 13. Audit log & cache invalidation
    label = (
        f"{dept.name}: {source_sem.number} -> Graduated ({len(promoted_students)} students)"
        if is_grad
        else f"{dept.name}: {source_sem.number} -> {target_label} ({len(promoted_students)} students)"
    )
    AuditLogService.log(
        actor=actor,
        action="batch_promoted",
        target_type="BatchPromotion",
        target_id=promotion.id,
        target_label=label,
        institution=inst,
        metadata={
            "department_id": dept.id,
            "source_semester_id": source_sem.id,
            "target_semester_id": target_sem.id if target_sem else None,
            "is_graduation": is_grad,
            "student_count": len(promoted_students),
            "archived_enrollments_count": archived_count,
            "created_enrollments_count": created_enrollments_count,
            "unassigned_instructors_count": len(unassigned_instructors_snapshot),
        },
    )

    def _invalidate_all():
        for cid in touched_course_ids:
            invalidate_course_caches(cid, institution_id=inst.id)
            invalidate_course_enrolled_count(cid)
        invalidate_admin_caches(institution_id=inst.id)

    transaction.on_commit(_invalidate_all)
    return promotion


@transaction.atomic
def rollback_batch_promotion(
    promotion: BatchPromotion,
    actor,
    *,
    force: bool = False,
) -> BatchPromotion:
    assert_same_admin_scope(
        actor,
        institution_id=promotion.institution_id,
        department_id=promotion.department_id,
    )

    # Lock promotion row to avoid double-rollback race
    promotion = BatchPromotion.objects.select_for_update().get(pk=promotion.pk)
    if promotion.status == "rolled_back":
        raise ValidationError({"detail": "This batch promotion has already been rolled back."})

    # Check if new attendance records exist for enrollments created by this promotion
    created_enrollment_rows = list(
        Enrollment.objects.filter(created_by_promotion=promotion).values_list(
            "id", "course_id"
        )
    )
    if created_enrollment_rows:
        created_enrollment_ids = [eid for eid, _ in created_enrollment_rows]
        matching_attendance_count = AttendanceRecord.objects.filter(
            enrollment_id__in=created_enrollment_ids,
            session__deleted_at__isnull=True,
        ).count()
        if matching_attendance_count > 0 and not force:
            raise PromotionConflictError(
                detail=(
                    f"{matching_attendance_count} attendance record(s) have already been recorded "
                    "in the new semester courses. Confirm force rollback to undo anyway."
                ),
                code="ATTENDANCE_EXISTS",
                extra={"attendance_records_count": matching_attendance_count},
            )

    touched_course_ids: set[int] = set()
    touched_course_ids.update(cid for _, cid in created_enrollment_rows)
    touched_course_ids.update(
        Enrollment.objects.filter(archived_by_promotion=promotion).values_list(
            "course_id", flat=True
        )
    )

    # 1. Restore students to their previous sections / institution / graduation flags
    snapshots = promotion.student_snapshots or []
    snap_by_id = {int(s["student_id"]): s for s in snapshots if "student_id" in s}
    valid_section_ids = set(
        Section.objects.filter(
            id__in=[
                s["prev_section_id"]
                for s in snapshots
                if s.get("prev_section_id") is not None
            ]
        ).values_list("id", flat=True)
    )
    students_to_restore = list(
        CustomUser.objects.select_for_update().filter(id__in=snap_by_id.keys())
    )
    for student in students_to_restore:
        snap = snap_by_id[student.id]
        prev_sec = snap.get("prev_section_id")
        student.section_id = prev_sec if prev_sec in valid_section_ids else None
        student.institution_id = snap.get("prev_institution_id")
        student.department_id = snap.get("prev_department_id")
        student.is_graduated = bool(snap.get("prev_is_graduated", False))
    if students_to_restore:
        CustomUser.objects.bulk_update(
            students_to_restore,
            ["section_id", "institution_id", "department_id", "is_graduated"],
        )

    # 2. Remove enrollments created by this promotion
    Enrollment.objects.filter(created_by_promotion=promotion).delete()

    # 3. Reactivate enrollments archived by this promotion
    Enrollment.objects.filter(archived_by_promotion=promotion).update(
        is_active=True,
        archived_at=None,
        archived_by_promotion=None,
    )

    # 4. Restore unassigned teachers
    unassigned_list = promotion.unassigned_instructors or []
    if unassigned_list:
        course_ids = {item["course_id"] for item in unassigned_list if item.get("course_id")}
        instructor_ids = {item["instructor_id"] for item in unassigned_list if item.get("instructor_id")}
        existing_courses = set(Course.objects.filter(id__in=course_ids).values_list("id", flat=True))
        existing_instructors = set(
            CustomUser.objects.filter(id__in=instructor_ids, role="teacher").values_list("id", flat=True)
        )
        touched_course_ids.update(existing_courses)
        for item in unassigned_list:
            cid = item.get("course_id")
            iid = item.get("instructor_id")
            if cid in existing_courses and iid in existing_instructors:
                CourseInstructor.objects.get_or_create(
                    course_id=cid,
                    instructor_id=iid,
                    defaults={"is_primary": bool(item.get("is_primary", True))},
                )

    # 5. Delete student notices created by this promotion
    StudentPromotionNotice.objects.filter(promotion=promotion).delete()

    # 6. Mark promotion rolled back
    promotion.status = "rolled_back"
    promotion.rolled_back_at = timezone.now()
    promotion.rolled_back_by = actor if getattr(actor, "is_authenticated", False) else None
    promotion.save(update_fields=["status", "rolled_back_at", "rolled_back_by"])

    AuditLogService.log(
        actor=actor,
        action="batch_promotion_rolled_back",
        target_type="BatchPromotion",
        target_id=promotion.id,
        target_label=f"Rolled back: {promotion.source_semester_label} -> {promotion.target_semester_label}",
        institution=promotion.institution,
        metadata={
            "promotion_id": promotion.id,
            "student_count": promotion.student_count,
            "force": bool(force),
        },
    )

    inst_id = promotion.institution_id

    def _invalidate_all():
        for cid in touched_course_ids:
            invalidate_course_caches(cid, institution_id=inst_id)
            invalidate_course_enrolled_count(cid)
        invalidate_admin_caches(institution_id=inst_id)

    transaction.on_commit(_invalidate_all)
    return promotion
