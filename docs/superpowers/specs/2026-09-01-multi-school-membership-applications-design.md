# Multi-school membership applications

**Date:** 2026-09-01
**Status:** Approved for planning

## Problem

A user (instructor or admin) currently belongs to the schools their `memberships`
rows name — set at signup or by the owner. There is no self-service way to join a
second school. The team wants a user to apply to another school from their own
surface, be approved by that school's admin, then switch into it. An admin joining
a new school must arrive as a plain instructor there, promotable later by that
school's admin.

## Background — what already exists

- `memberships (user_id, school_id, role)` drives per-school role. `AuthProvider.roleAt(schoolId)`
  reads it; `hasAdminAnywhere` gates the admin app vs the instructor profile.
- `ActiveSchool.schools` already lists every school the user has a membership in
  (all schools for the superadmin) and powers school switching. **No switching work is needed.**
- `instructors` rows are per-school (`school_id`); one profile can own an instructor
  record in several schools. So "be an instructor in school B" = an `instructors` row scoped to B.
- Signup trigger `handle_new_user` is the join blueprint: for the chosen school it
  creates a **pending** `instructors` row plus a `membership(role='instructor')`.
- Routing: `/` → `RequireAdmin` → admin `App`; `/profil` → `RequireInstructor` →
  `InstructorProfile`; otherwise `PendingAccess`.
- `UsersAdmin` (Uživatelé tab) already lists the active school's members and
  promotes/demotes between admin and instructor.
- The existing `requests` table is unrelated (customer lesson inquiries).

## Approach

Add a dedicated `school_applications` table rather than overloading `memberships`
with a status column or the `instructors` status. A dedicated entity keeps the
blast radius off auth-critical code: every current auth path treats any membership
row as live access, and we do not want to make them all status-aware. Applications
get their own clean RLS and an explicit pending/approved/rejected lifecycle.

Approval always mints an **instructor** membership, never admin — this is what
makes "an admin becomes a regular user in the new school until promoted" fall out
for free. Promotion afterwards uses the existing `UsersAdmin` button.

## Data model

### New table `public.school_applications`

| column | type | notes |
|--------|------|-------|
| `id` | uuid pk | `gen_random_uuid()` |
| `user_id` | uuid | → `profiles.id`, not null |
| `school_id` | uuid | → `schools.id`, not null |
| `status` | text | not null default `'pending'`, check in (`'pending'`,`'approved'`,`'rejected'`) |
| `created_at` | timestamptz | not null default `now()` |
| `decided_by` | uuid | → `profiles.id`, null until decided |
| `decided_at` | timestamptz | null until decided |

Partial unique index: `unique (user_id, school_id) where status = 'pending'` — at
most one open application per user per school. Decided rows are kept for history and
so a rejected user can re-apply (a new pending row).

### RLS

- **User (applicant):** may `insert` a row where `user_id = auth.uid()` and `status = 'pending'`;
  may `select` own rows (any status).
- **Target-school admin:** may `select` and `update` rows whose `school_id` is a
  school where the caller has `memberships.role = 'admin'`, or where the caller is
  superadmin (`profiles.is_superadmin`). Mirror the predicate other admin-write
  policies use in this project.
- No client `delete`.

## Approve / reject

Decisions run through a `SECURITY DEFINER` RPC so the multi-row approve is atomic
and does not require the client to hold write access to `memberships` / `instructors`
directly.

### `approve_school_application(app_id uuid)`

Guard: caller must be admin of the application's `school_id` (or superadmin); the
application must be `status = 'pending'`. Then, in one transaction:

1. `update school_applications set status='approved', decided_by=auth.uid(), decided_at=now() where id=app_id`.
2. `insert into memberships (user_id, school_id, role) values (…, 'instructor') on conflict (user_id, school_id) do nothing`.
3. If no `instructors` row exists for `(profile_id=user_id, school_id)`, insert one:
   `origin='application'`, `status='approved'`, `work_from = work_to = current_date`,
   `name` = the applicant's name from any existing `instructors` row for that
   `profile_id` (they may already teach elsewhere), else `profiles.email`.
   `'approved'` (not `'pending'`) — the admin's approval is itself the activation,
   so it is a single click, unlike signup's two-step. (`'approved'` is the existing
   convention: `public_read_instructors` and the store's schedulable filter key on it.)

### `reject_school_application(app_id uuid)`

Same guard. Sets `status='rejected'`, `decided_by`, `decided_at`. Mints nothing.
The applicant may apply again later.

## UI

### Apply — instructor profile (`/profil`)

New card "Další školy" (Other schools) in `InstructorProfile`. Lists schools the
user is **not** a member of and has **no pending** application for, each with a
"Požádat o přístup" (Request access) button that inserts a pending application.
Schools with a pending application show a "Čeká na schválení" state instead of a
button. Data source: all schools (from `ActiveSchool` / a lightweight fetch) minus
the user's memberships, cross-referenced with the user's own applications.

### Apply — admin app

The same capability for admins, kept compact: a section within the **Uživatelé**
tab (e.g. below the member table, "Požádat o přístup do další školy") listing
joinable schools with the same request button and pending state. An admin who
applies lands as an instructor in the target school.

### Approval queue — Uživatelé tab

New "Žádosti o přístup" (Access requests) section above the existing member table
in `UsersAdmin`, scoped to `activeSchoolId`. Lists pending applicants by email with
**Schválit** (Approve) and **Zamítnout** (Reject) buttons calling the respective
RPCs. On approve, the applicant appears in the member table below as *instruktor*.
Empty state when no pending applications.

## Switching

No new work. After approval the applicant's `memberships` gains the school, so
`ActiveSchool.schools` includes it. An instructor sees the new school's data via
`/profil`. An admin's header switcher (`App.adminSchools`) still lists only schools
where they are admin, so in the newly joined school they are a plain instructor
until an admin there promotes them with the existing `UsersAdmin` control —
the required "regular user until promoted" behavior.

## Edge cases

- Hide schools the user is already a member of, and schools with a pending
  application, from the apply list.
- Reject clears the queue and permits a fresh application (partial unique index only
  constrains pending rows).
- Approve is idempotent on the membership/instructor inserts (`on conflict` /
  existence check), so a double-click cannot duplicate rows.
- Realtime: subscribe `school_applications` for the active school in `SchoolStore`
  (same pattern as other tables) so the approval queue updates live; refresh the
  applicant's own state on decision.
- No leave-school / cancel-application flow in v1 (out of scope).

## Out of scope

- Leaving a school or removing a membership.
- Withdrawing a submitted application.
- Notifications/email on decision.
- Applying for a role other than instructor.
