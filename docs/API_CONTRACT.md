# Green Campus API Contract v1
Base: /api. JSON, snake_case, UTC ISO 8601 times. Auth: Authorization: Bearer <token>
Errors: {"error":"code","detail":"message"}
401 unauthorized, 403 forbidden, 404 not_found, 409 conflict, 422 validation_error

## Enums
role: student | faculty | admin | staff
category: water | electricity | waste | green_space | other
status: pending | in_progress | awaiting_verification | resolved
priority: low | medium | high
SDGs: water [6,12], electricity [7,13], waste [11,12], green_space [11,13], other [11]

## Accountability workflow
1. Student/Faculty reports issue -> pending (unassigned).
2. Admin assigns issue to a department staff member -> in_progress.
3. Only the assigned staff member submits a resolution -> awaiting_verification.
4. Admin verifies: approve -> resolved (resolved_at + verified_by_id), or
   send back -> in_progress with a note.
5. Admin cannot set status=resolved via PATCH unless the issue is already
   awaiting_verification (409 conflict).

## Objects
User: {id, name, email, role, department, campus_id}
 (department is "" for non-staff; campus_id is "" when not provided / non-student/faculty)
Issue: {id, title, description, category, priority, status, location_id, location_name,
 location_detail, sdgs[], reporter:{id,name,role}, support_count, supported_by_me,
 has_photo, assigned_to:{id,name,department}|null, resolution_note,
 has_resolution_photo, submitted_at|null, verified_by:{id,name}|null, overdue,
 created_at, updated_at, resolved_at|null}
IssueDetail: Issue + {photo: dataURL|null, resolution_photo: dataURL|null,
 history:[{status, note, by_name, at}]}
overdue = unresolved (status != resolved) and older than high 24h / medium 72h / low 168h

## Endpoints (auth required unless marked public)
GET /health (public) -> {status:"ok"}
GET /meta (public) -> {categories:[{id,label,sdgs}], statuses:[{id,label}],
 priorities[], locations:[{id,name,row,col}], allowed_email_domains:string[]}
POST /auth/register (public)
 {name,email,password,role,admin_code?,department?,campus_id?} -> 201 {token,user}
 admin or staff role requires admin_code matching server ADMIN_CODE (fail closed -> 403)
 student/faculty require campus_id (4-24 chars, ^[A-Z0-9][A-Z0-9/-]{3,23}$,
 trimmed + uppercase-normalized; duplicate non-empty campus_id -> 409 conflict).
 If server ALLOWED_EMAIL_DOMAINS is non-empty, registration email domain must exactly
 match one listed domain, else 422 "Use an official college email address (<allowed domains>)".
 Login is not domain-gated (legacy/seeded accounts still work).
POST /auth/login (public) {email,password} -> {token,user}
POST /auth/forgot-password (public) {email}
 -> {message, expires_in_minutes, preview_code|null, delivery:"smtp"|"demo_preview"|"suppressed"}
 Issues a hashed 6-digit code (10 min expiry, single-use, invalidated after 5 wrong tries).
 Generic message always; preview_code only when SMTP is unset, DEMO_RESET_PREVIEW=true, and role!=admin.
POST /auth/reset-password (public) {email, code (6 digits), new_password (8-128 non-blank)}
 -> {message} (400 on invalid/expired/exhausted code; rotates password hash and invalidates old tokens)
GET /auth/me -> User
GET /staff (admin) -> {items:[{id,name,email,role,department,campus_id}]}
POST /issues/analyze {title,description,location_id}
 -> {category, priority, sdgs[], reason, source:"ai"|"rules",
     similar:[{id,title,status,support_count,location_name}]}  (max 3, unresolved)
POST /issues {title,description,location_id,location_detail?,category?,photo?} -> 201 IssueDetail
GET /issues?category&location_id&status&q&mine&assigned_to_me&sort&page&page_size
 -> {items:Issue[], total, page, page_size}
 assigned_to_me=true filters assigned_to_id = current user; newest first unless sort=priority
 (sort=priority puts overdue unresolved issues first across all open statuses)
 list items never include raw photo/resolution_photo bytes
GET /issues/{id} -> IssueDetail
PATCH /issues/{id} (admin) {status?,category?,priority?,note?,assigned_to_id?} -> IssueDetail
 assigned_to_id must reference an existing staff user (404 missing, 422 non-staff);
 assigning a pending issue moves it to in_progress and logs "Assigned to <Name>";
 reassigning an in_progress issue updates assigned_to_id and logs history.
 status='resolved' is allowed only when current status is awaiting_verification;
 otherwise 409 conflict ("Issue must be assigned to staff and submitted for verification before resolving").
POST /issues/{id}/submit-resolution (staff only) {note (5-500 chars), photo? (data URL)}
 404 missing; 403 unless assigned_to_id == current user; 409 unless status=in_progress.
 sets status=awaiting_verification, resolution_note, resolution_photo, submitted_at, updated_at,
 appends history -> 200 IssueDetail
POST /issues/{id}/verify (admin only) {approved:bool, note? (<=500 chars)} -> 200 IssueDetail
 404 missing; 409 unless status=awaiting_verification.
 approved=true -> status=resolved, resolved_at, verified_by_id=admin, history
 approved=false -> status=in_progress, submitted_at=null, history (default note "Sent back for rework")
POST /issues/{id}/support -> {support_count, supported_by_me:true}
 idempotent; allowed for any unresolved status; own or resolved issue -> 409
GET /analytics/summary (public) ->
 {totals:{total,pending,in_progress,awaiting_verification,resolved,overdue}, resolution_rate (0-100),
  avg_resolution_hours|null,
  by_category:[{category,total,pending,in_progress,awaiting_verification,resolved}],
  by_location:[{location_id,location_name,total,open}],  (open = pending+in_progress+awaiting_verification)
  by_sdg:[{sdg,total,resolved}],
  trend:[{date,reported,resolved}],   (last 7 days)
  impact:{water_litres_per_day, energy_kwh_per_day, waste_resolved_count, assumptions},
  insights: string[]}
 overdue counts all unresolved statuses
GET /suggestions?category (public) -> {items:[{id,category,title,text,sdgs[],reason|null}]}
 open counts include all unresolved statuses
POST /reset (admin) -> {status:"reset"}

## Limits
title 5-120, description 10-1000, location_detail <=120, note <=500,
resolution note 5-500, password >=8, page_size default 20 max 50,
photo and resolution photo: jpeg/png/webp data URL, <=2,000,000 characters

## Locations (id, row, col)
main_block 0,0; cse_block 0,1; library 0,2; labs 0,3; canteen 1,0; boys_hostel 1,1;
girls_hostel 1,2; sports_ground 1,3; parking 2,0; garden 2,1

## Demo accounts
admin@greencampus.edu / Admin@123
student@greencampus.edu / Student@123  (campus_id 22CS1042)
faculty@greencampus.edu / Faculty@123  (campus_id FAC-CSE-018)
water.staff@greencampus.edu / Staff@123  (Ravi Kumar, water)
electricity.staff@greencampus.edu / Staff@123  (Suresh Reddy, electricity)
waste.staff@greencampus.edu / Staff@123  (Kavitha Devi, waste)
green.staff@greencampus.edu / Staff@123  (Ramesh Naidu, green_space)
maintenance.staff@greencampus.edu / Staff@123  (Kiran Rao, other)

## Seed data
8 users (3 + 5 department staff) and 18 issues across all 4 stages:
5 pending, 5 in_progress, 3 awaiting_verification, 5 resolved (>=3 open overdue).
