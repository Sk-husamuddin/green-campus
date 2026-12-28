# Green Campus API Contract v1
Base: /api. JSON, snake_case, UTC ISO 8601 times. Auth: Authorization: Bearer <token>
Errors: {"error":"code","detail":"message"}
401 unauthorized, 403 forbidden, 404 not_found, 409 conflict, 422 validation_error

## Enums
role: student | faculty | admin
category: water | electricity | waste | green_space | other
status: pending | in_progress | resolved
priority: low | medium | high
SDGs: water [6,12], electricity [7,13], waste [11,12], green_space [11,13], other [11]

## Objects
User: {id, name, email, role}
Issue: {id, title, description, category, priority, status, location_id, location_name,
 location_detail, sdgs[], reporter:{id,name,role}, support_count, supported_by_me,
 has_photo, overdue, created_at, updated_at, resolved_at|null}
IssueDetail: Issue + {photo: dataURL|null, history:[{status, note, by_name, at}]}
overdue = unresolved and older than high 24h / medium 72h / low 168h

## Endpoints (auth required unless marked public)
GET /health (public) -> {status:"ok"}
GET /meta (public) -> {categories:[{id,label,sdgs}], statuses:[{id,label}],
 priorities[], locations:[{id,name,row,col}]}
POST /auth/register (public) {name,email,password,role,admin_code?} -> 201 {token,user}
 admin role requires admin_code
POST /auth/login (public) {email,password} -> {token,user}
GET /auth/me -> User
POST /issues/analyze {title,description,location_id}
 -> {category, priority, sdgs[], reason, source:"ai"|"rules",
     similar:[{id,title,status,support_count,location_name}]}  (max 3, unresolved)
POST /issues {title,description,location_id,location_detail?,category?,photo?} -> 201 IssueDetail
GET /issues?category&location_id&status&q&mine&page&page_size
 -> {items:Issue[], total, page, page_size}  newest first
GET /issues/{id} -> IssueDetail
PATCH /issues/{id} (admin) {status?,category?,priority?,note?} -> IssueDetail
POST /issues/{id}/support -> {support_count, supported_by_me:true}
 idempotent; own or resolved issue -> 409
GET /analytics/summary (public) ->
 {totals:{total,pending,in_progress,resolved,overdue}, resolution_rate (0-100),
  avg_resolution_hours|null,
  by_category:[{category,total,pending,in_progress,resolved}],
  by_location:[{location_id,location_name,total,open}],
  by_sdg:[{sdg,total,resolved}],
  trend:[{date,reported,resolved}],   (last 7 days)
  impact:{water_litres_per_day, energy_kwh_per_day, waste_resolved_count, assumptions},
  insights: string[]}
GET /suggestions?category (public) -> {items:[{id,category,title,text,sdgs[],reason|null}]}
POST /reset (admin) -> {status:"reset"}

## Limits
title 5-120, description 10-1000, location_detail <=120, note <=500,
password >=8, page_size default 20 max 50,
photo: jpeg/png/webp data URL, <=2,000,000 characters

## Locations (id, row, col)
main_block 0,0; cse_block 0,1; library 0,2; labs 0,3; canteen 1,0; boys_hostel 1,1;
girls_hostel 1,2; sports_ground 1,3; parking 2,0; garden 2,1

## Demo accounts
admin@greencampus.edu / Admin@123
student@greencampus.edu / Student@123
faculty@greencampus.edu / Faculty@123