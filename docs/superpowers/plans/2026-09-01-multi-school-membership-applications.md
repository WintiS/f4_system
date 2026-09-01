# Multi-school membership applications Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let any user apply from their own surface to join a second school; the target school's admin approves, minting an instructor membership; the user can then switch into that school as a plain instructor until promoted.

**Architecture:** A dedicated `school_applications` table holds pending/approved/rejected applications. Two `SECURITY DEFINER` RPCs perform the approve/reject transitions (approve mints `membership(role='instructor')` + an approved `instructors` row). A reusable `SchoolApply` React component provides the apply UI on both `/profil` and the admin Uživatelé tab; the approval queue lives in `UsersAdmin`. School switching already exists via `ActiveSchool` + `memberships` and needs no change.

**Tech Stack:** React 18 (Vite), Supabase (Postgres + RLS + realtime), Tailwind. No test runner in this repo — verification is `npm run build`, SQL queries via the Supabase MCP, and manual UI checks.

## Global Constraints

- Supabase project id (single prod DB, deploys are live): `stxlxbtaftfynttziziu`. Apply DB changes with the `apply_migration` MCP tool; there is no local migrations directory. DB tasks have no git commit — the applied migration is the deliverable. Code tasks commit to git.
- Existing admin predicate: `public.is_school_admin(sid uuid)` returns true for a superadmin or an admin member of `sid`. Reuse it verbatim — do not re-implement the check.
- Approval always creates `membership.role = 'instructor'`, never `'admin'`. Promotion is the existing `UsersAdmin` "Udělit práva" button. This is what makes an admin become a plain user in a newly joined school.
- Instructor visibility convention: an `instructors` row is schedulable/publicly visible when `status = 'approved'`; the store treats `status !== 'pending'` as active. New rows minted on approval use `status = 'approved'`, `origin = 'application'`.
- UI copy is Czech, matching existing components.
- Follow existing file patterns: `UsersAdmin` fetches directly via `supabase` and refetches after mutations (it does not go through `SchoolStore`); keep the approval queue in that same style.

---

### Task 1: Migration — `school_applications` table + RLS + realtime

**Files:**
- DB migration (name: `create_school_applications`) applied to project `stxlxbtaftfynttziziu`.

**Interfaces:**
- Produces: table `public.school_applications (id uuid, user_id uuid, school_id uuid, status text, created_at timestamptz, decided_by uuid, decided_at timestamptz)`; RLS policies `applications_insert_own`, `applications_select_own_or_admin`; partial unique index `school_applications_one_pending`. Consumed by Tasks 2, 4, 6.

- [ ] **Step 1: Apply the migration**

Use `apply_migration` with name `create_school_applications` and this SQL:

```sql
create table public.school_applications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  school_id uuid not null references public.schools(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  created_at timestamptz not null default now(),
  decided_by uuid references public.profiles(id),
  decided_at timestamptz
);

-- At most one open application per user per school; decided rows are retained
-- (so a rejected user can re-apply, creating a fresh pending row).
create unique index school_applications_one_pending
  on public.school_applications (user_id, school_id)
  where status = 'pending';

alter table public.school_applications enable row level security;

-- Applicant may open their own pending application.
create policy applications_insert_own on public.school_applications
  for insert to authenticated
  with check (user_id = auth.uid() and status = 'pending');

-- Applicant sees their own rows; a target-school admin sees that school's rows.
create policy applications_select_own_or_admin on public.school_applications
  for select to authenticated
  using (user_id = auth.uid() or public.is_school_admin(school_id));

-- No client UPDATE/DELETE policy: status transitions happen only through the
-- SECURITY DEFINER RPCs in Task 2 (which bypass RLS as function owner).

-- Deliver realtime changes to subscribed admins.
alter publication supabase_realtime add table public.school_applications;
```

- [ ] **Step 2: Verify the table, index, and policies exist**

Run via `execute_sql`:

```sql
select
  (select count(*) from information_schema.tables
     where table_schema='public' and table_name='school_applications') as tbl,
  (select count(*) from pg_indexes
     where schemaname='public' and indexname='school_applications_one_pending') as idx,
  (select count(*) from pg_policies
     where schemaname='public' and tablename='school_applications') as policies;
```

Expected: `tbl=1`, `idx=1`, `policies=2`.

- [ ] **Step 3: Verify realtime publication membership**

Run via `execute_sql`:

```sql
select count(*) from pg_publication_tables
where pubname='supabase_realtime' and schemaname='public' and tablename='school_applications';
```

Expected: `1`. (No git commit — the applied migration is the deliverable.)

---

### Task 2: Migration — approve / reject RPCs

**Files:**
- DB migration (name: `school_application_rpcs`) applied to project `stxlxbtaftfynttziziu`.

**Interfaces:**
- Consumes: `public.school_applications` (Task 1); `public.is_school_admin(uuid)`; `public.memberships`, `public.instructors`, `public.profiles`.
- Produces: `public.approve_school_application(app_id uuid) returns void` and `public.reject_school_application(app_id uuid) returns void`, both `execute`-granted to `authenticated`. Called from Task 6 via `supabase.rpc(...)`.

- [ ] **Step 1: Apply the migration**

Use `apply_migration` with name `school_application_rpcs` and this SQL:

```sql
-- Approve: mark approved, mint an instructor membership + an approved instructor
-- row (if none yet). Guarded to the target school's admins. Idempotent inserts.
create or replace function public.approve_school_application(app_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  a public.school_applications;
  v_name text;
begin
  select * into a from public.school_applications where id = app_id;
  if a.id is null then raise exception 'application not found'; end if;
  if a.status <> 'pending' then raise exception 'application not pending'; end if;
  if not public.is_school_admin(a.school_id) then raise exception 'not authorized'; end if;

  update public.school_applications
    set status = 'approved', decided_by = auth.uid(), decided_at = now()
    where id = app_id;

  insert into public.memberships (user_id, school_id, role)
    values (a.user_id, a.school_id, 'instructor')
    on conflict (user_id, school_id) do nothing;

  if not exists (
    select 1 from public.instructors
    where profile_id = a.user_id and school_id = a.school_id
  ) then
    -- Reuse the applicant's name from any school they already teach in, else email.
    select name into v_name from public.instructors
      where profile_id = a.user_id order by created_at limit 1;
    if v_name is null then
      select email into v_name from public.profiles where id = a.user_id;
    end if;
    insert into public.instructors
      (name, origin, status, profile_id, work_from, work_to, school_id)
    values
      (coalesce(v_name, 'Instruktor'), 'application', 'approved',
       a.user_id, current_date, current_date, a.school_id);
  end if;
end;
$$;

-- Reject: mark rejected, mint nothing. Applicant may re-apply later.
create or replace function public.reject_school_application(app_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  a public.school_applications;
begin
  select * into a from public.school_applications where id = app_id;
  if a.id is null then raise exception 'application not found'; end if;
  if a.status <> 'pending' then raise exception 'application not pending'; end if;
  if not public.is_school_admin(a.school_id) then raise exception 'not authorized'; end if;

  update public.school_applications
    set status = 'rejected', decided_by = auth.uid(), decided_at = now()
    where id = app_id;
end;
$$;

grant execute on function public.approve_school_application(uuid) to authenticated;
grant execute on function public.reject_school_application(uuid) to authenticated;
```

- [ ] **Step 2: Verify both functions exist and are SECURITY DEFINER**

Run via `execute_sql`:

```sql
select proname, prosecdef
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname='public'
  and proname in ('approve_school_application','reject_school_application')
order by proname;
```

Expected: two rows, both `prosecdef = true`.

- [ ] **Step 3: Verify the authorization guard rejects an unauthorized caller**

`execute_sql` runs without a JWT, so `auth.uid()` is null and `is_school_admin` is false. Insert a throwaway pending application against an existing school, attempt to approve, expect the guard to fire, then clean up — all in one call:

```sql
do $$
declare
  test_user uuid;
  test_school uuid;
  test_app uuid;
begin
  select id into test_user from public.profiles limit 1;
  select id into test_school from public.schools limit 1;
  insert into public.school_applications (user_id, school_id)
    values (test_user, test_school) returning id into test_app;
  begin
    perform public.approve_school_application(test_app);
    raise exception 'GUARD FAILED: approve ran without admin auth';
  exception when others then
    if sqlerrm <> 'not authorized' then raise; end if;
  end;
  delete from public.school_applications where id = test_app;
  raise notice 'guard OK';
end;
$$;
```

Expected: completes with a `guard OK` notice and no error. (The effect of a *successful* approve — membership + instructor rows — is verified end-to-end through the real auth path in Task 6, Step 5.) (No git commit.)

---

### Task 3: Expose `allSchools` from `ActiveSchool`

**Files:**
- Modify: `src/context/ActiveSchool.jsx:105-118` (the `value` memo).

**Interfaces:**
- Consumes: existing `allSchools` state already held in `ActiveSchoolProvider`.
- Produces: `useActiveSchool().allSchools` — array of `{ id, name, slug }` for every school. Consumed by Task 4.

- [ ] **Step 1: Add `allSchools` to the context value**

In `src/context/ActiveSchool.jsx`, edit the `value` memo (currently starting at line 105). Add `allSchools` to the returned object and to the dependency array:

```jsx
  const value = useMemo(
    () => ({
      activeSchoolId,
      activeSchool:
        schools.find((s) => s.id === activeSchoolId) ??
        allSchools.find((s) => s.id === activeSchoolId) ??
        null,
      schools,
      allSchools,
      setActiveSchool,
      reloadSchools,
      resolveSlug,
    }),
    [activeSchoolId, schools, allSchools, setActiveSchool, reloadSchools, resolveSlug],
  )
```

- [ ] **Step 2: Verify the build**

Run: `npm run build`
Expected: build succeeds, no errors.

- [ ] **Step 3: Commit**

```bash
git add src/context/ActiveSchool.jsx
git commit -m "feat(schools): expose allSchools from ActiveSchool context"
```

---

### Task 4: `SchoolApply` reusable component

**Files:**
- Create: `src/components/SchoolApply.jsx`
- Test: none (no runner); verified by build + manual.

**Interfaces:**
- Consumes: `useAuth()` → `user`, `memberships`; `useActiveSchool()` → `allSchools` (Task 3); table `school_applications` (Task 1).
- Produces: default-exported React component `<SchoolApply />` — self-contained, no props. Consumed by Task 5.

- [ ] **Step 1: Write the component**

Create `src/components/SchoolApply.jsx`:

```jsx
import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../context/AuthProvider'
import { useActiveSchool } from '../context/ActiveSchool'

/**
 * Self-service "apply to another school". Lists schools the user is not yet a
 * member of and lets them open a pending application. A target-school admin
 * approves it (see UsersAdmin), after which the school appears in the switcher.
 * Mounted on the instructor profile and inside the admin Uživatelé tab.
 */
export default function SchoolApply() {
  const { user, memberships } = useAuth()
  const { allSchools } = useActiveSchool()
  const [apps, setApps] = useState([]) // [{ schoolId, status }]
  const [busyId, setBusyId] = useState(null)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    if (!user) return setApps([])
    const { data, error } = await supabase
      .from('school_applications')
      .select('school_id, status')
      .eq('user_id', user.id)
    if (error) setError(error.message)
    else setApps((data ?? []).map((a) => ({ schoolId: a.school_id, status: a.status })))
  }, [user])

  useEffect(() => {
    load()
  }, [load])

  const apply = async (schoolId) => {
    setBusyId(schoolId)
    setError('')
    const { error } = await supabase
      .from('school_applications')
      .insert({ user_id: user.id, school_id: schoolId, status: 'pending' })
    setBusyId(null)
    if (error) setError(error.message)
    else load()
  }

  const memberIds = new Set(memberships.map((m) => m.schoolId))
  const pendingIds = new Set(apps.filter((a) => a.status === 'pending').map((a) => a.schoolId))
  const approvedIds = new Set(apps.filter((a) => a.status === 'approved').map((a) => a.schoolId))

  // Schools the user does not already belong to.
  const rows = allSchools.filter((s) => !memberIds.has(s.id))

  if (rows.length === 0) {
    return (
      <p className="text-sm text-slate-400">
        Jsi členem všech dostupných škol.
      </p>
    )
  }

  return (
    <div className="space-y-2">
      {rows.map((s) => {
        const pending = pendingIds.has(s.id)
        const approved = approvedIds.has(s.id) // approved but membership not yet loaded
        return (
          <div
            key={s.id}
            className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3"
          >
            <span className="font-medium text-slate-800">{s.name}</span>
            {pending ? (
              <span className="rounded-full bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-700">
                Čeká na schválení
              </span>
            ) : approved ? (
              <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700">
                Schváleno
              </span>
            ) : (
              <button
                onClick={() => apply(s.id)}
                disabled={busyId === s.id}
                className="rounded-lg bg-coral-500 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-coral-600 disabled:opacity-50"
              >
                {busyId === s.id ? 'Odesílám…' : 'Požádat o přístup'}
              </button>
            )}
          </div>
        )
      })}
      {error && <p className="text-sm text-coral-600">{error}</p>}
    </div>
  )
}
```

- [ ] **Step 2: Verify the build**

Run: `npm run build`
Expected: build succeeds, no errors.

- [ ] **Step 3: Commit**

```bash
git add src/components/SchoolApply.jsx
git commit -m "feat(schools): SchoolApply component to request access to another school"
```

---

### Task 5: Mount `SchoolApply` on `/profil` and in the admin Uživatelé tab

**Files:**
- Modify: `src/pages/InstructorProfile.jsx` (add a card in the main render, ~line 52-77).
- Modify: `src/components/UsersAdmin.jsx` (append an apply section after the member table).

**Interfaces:**
- Consumes: `<SchoolApply />` (Task 4).
- Produces: no new interface.

- [ ] **Step 1: Add the card to the instructor profile**

In `src/pages/InstructorProfile.jsx`, add the import near the other component imports (after line 18):

```jsx
import SchoolApply from '../components/SchoolApply'
```

Then in the main render, add a card after the `HoursCard` block (inside the `<div className="space-y-6">`, after the closing `/>` of `HoursCard` at ~line 75):

```jsx
        <Card title="Další školy" sub="Požádej o přístup do další školy. Po schválení se objeví v přepínači škol.">
          <div className="px-4 py-4 sm:px-5">
            <SchoolApply />
          </div>
        </Card>
```

(`Card` is already defined in this file.)

- [ ] **Step 2: Add the apply section to UsersAdmin**

In `src/components/UsersAdmin.jsx`, add the import at the top (after line 3):

```jsx
import SchoolApply from './SchoolApply'
```

Then wrap the existing returned table so an apply section follows it. Replace the opening of the `return (` (the `<div className="overflow-hidden ...">` table wrapper) so the whole thing is inside a fragment with a trailing section. Concretely, change the final `return (` block to:

```jsx
  return (
    <div className="space-y-6">
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        {/* ...existing <table> ... keep unchanged... */}
      </div>

      <div>
        <h3 className="mb-2 text-sm font-semibold text-slate-800">
          Požádat o přístup do další školy
        </h3>
        <SchoolApply />
      </div>
    </div>
  )
```

Keep the existing `<table>…</table>` and the `{error && …}` line exactly as they are, now nested inside the first inner `<div>`.

- [ ] **Step 3: Verify the build**

Run: `npm run build`
Expected: build succeeds, no errors.

- [ ] **Step 4: Manual check**

Run `npm run dev`. Sign in as an instructor (visit `/profil`) and as an admin (visit `/`, open Uživatelé). Confirm a "Další školy" / "Požádat o přístup" list of joinable schools renders, and clicking a school's button flips it to "Čeká na schválení".

- [ ] **Step 5: Commit**

```bash
git add src/pages/InstructorProfile.jsx src/components/UsersAdmin.jsx
git commit -m "feat(schools): apply-to-another-school UI on profile and Uzivatele tab"
```

---

### Task 6: Approval queue in `UsersAdmin`

**Files:**
- Modify: `src/components/UsersAdmin.jsx` (add a pending-applications section above the member table + realtime).

**Interfaces:**
- Consumes: `school_applications` (Task 1); RPCs `approve_school_application`, `reject_school_application` (Task 2); `useActiveSchool()` → `activeSchoolId`.
- Produces: no new interface.

- [ ] **Step 1: Add application state + loader + realtime to UsersAdmin**

In `src/components/UsersAdmin.jsx`, add `supabase` is already imported. Add application state next to the existing `rows` state:

```jsx
  const [apps, setApps] = useState([]) // pending applications: [{ id, email }]
```

Add a loader (alongside the existing `load` for members):

```jsx
  const loadApps = useCallback(async () => {
    if (!activeSchoolId) return setApps([])
    const { data, error } = await supabase
      .from('school_applications')
      .select('id, user_id, created_at, profiles ( email )')
      .eq('school_id', activeSchoolId)
      .eq('status', 'pending')
      .order('created_at', { ascending: true })
    if (error) setError(error.message)
    else
      setApps(
        (data ?? []).map((a) => ({ id: a.id, email: a.profiles?.email ?? a.user_id })),
      )
  }, [activeSchoolId])
```

Extend the existing mount effect to also load applications and subscribe to realtime changes for this school:

```jsx
  useEffect(() => {
    load()
    loadApps()
    if (!activeSchoolId) return
    const ch = supabase
      .channel(`applications-${activeSchoolId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'school_applications',
          filter: `school_id=eq.${activeSchoolId}`,
        },
        () => {
          loadApps()
          load()
        },
      )
      .subscribe()
    return () => {
      supabase.removeChannel(ch)
    }
  }, [load, loadApps, activeSchoolId])
```

(Remove the old standalone `useEffect(() => { load() }, [load])` — it is replaced by the block above.)

- [ ] **Step 2: Add approve/reject handlers**

```jsx
  const decide = async (id, approve) => {
    setBusyId(id)
    setError('')
    const fn = approve ? 'approve_school_application' : 'reject_school_application'
    const { error } = await supabase.rpc(fn, { app_id: id })
    setBusyId(null)
    if (error) setError(error.message)
    else {
      loadApps()
      load()
    }
  }
```

- [ ] **Step 3: Render the pending-applications section**

Inside the `return`, above the member-table `<div>`, add (only shown when there are pending applications):

```jsx
      {apps.length > 0 && (
        <div className="overflow-hidden rounded-2xl border border-amber-200 bg-amber-50/60 shadow-sm">
          <div className="border-b border-amber-100 px-4 py-3">
            <h3 className="text-sm font-semibold text-slate-800">
              Žádosti o přístup
            </h3>
            <p className="mt-0.5 text-xs text-slate-500">
              Schválením přidáš uživatele jako instruktora této školy.
            </p>
          </div>
          <ul className="divide-y divide-amber-100/70">
            {apps.map((a) => (
              <li key={a.id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                <span className="min-w-0 flex-1 truncate font-medium text-slate-800">
                  {a.email}
                </span>
                <button
                  onClick={() => decide(a.id, true)}
                  disabled={busyId === a.id}
                  className="shrink-0 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-emerald-600 disabled:opacity-50"
                >
                  Schválit
                </button>
                <button
                  onClick={() => decide(a.id, false)}
                  disabled={busyId === a.id}
                  className="shrink-0 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 transition hover:bg-slate-50 disabled:opacity-50"
                >
                  Zamítnout
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
```

Ensure `useCallback` is imported (it already is: `import { useCallback, useEffect, useState } from 'react'`).

- [ ] **Step 4: Verify the build**

Run: `npm run build`
Expected: build succeeds, no errors.

- [ ] **Step 5: Manual end-to-end verification**

Run `npm run dev`.
1. As an instructor-only user, apply to a school you are not in (from `/profil`).
2. Sign in as an admin of that target school, open Uživatelé → confirm the applicant appears under "Žádosti o přístup".
3. Click **Schválit**. Confirm they appear in the member table as *instruktor* and the request disappears.
4. Sign back in as the applicant; confirm the school now appears in their school switcher / they can operate there as an instructor.
5. Verify DB state via `execute_sql`:

```sql
select
  (select status from public.school_applications order by decided_at desc nulls last limit 1) as last_status,
  (select count(*) from public.memberships m
     join public.school_applications a
       on a.user_id = m.user_id and a.school_id = m.school_id
     where a.status='approved' and m.role='instructor') as minted_memberships;
```

Expected: `last_status = 'approved'`, `minted_memberships >= 1`.

- [ ] **Step 6: Commit**

```bash
git add src/components/UsersAdmin.jsx
git commit -m "feat(schools): approval queue for school-access requests in Uzivatele"
```

---

## Notes / known limitations (v1)

- The applicant's own view (`SchoolApply`) does not live-update when an admin decides; `AuthProvider.memberships` refreshes on next login/reload (same behavior as the existing `PendingAccess` "check again" flow). Acceptable for v1.
- No leave-school, cancel-application, or decision-notification flows (out of scope per spec).
- Approve is idempotent (`on conflict` on membership, existence check on instructor), so a double-click cannot duplicate rows.

## Self-Review

- **Spec coverage:** table + RLS (Task 1); approve/reject RPCs minting instructor membership + approved instructor row (Task 2); apply UI on both surfaces (Tasks 4-5); approval queue in Uživatelé (Task 6); switching unchanged (documented, no task needed); edge cases — hide members/pending, re-apply after reject, idempotent approve, realtime (Tasks 1/4/6 + Notes). Covered.
- **Placeholder scan:** none — all steps contain concrete SQL/JSX.
- **Type consistency:** `approve_school_application(app_id uuid)` / `reject_school_application(app_id uuid)` names + `{ app_id: id }` RPC args match across Tasks 2 and 6; `allSchools` shape `{id,name,slug}` produced in Task 3 consumed in Task 4; `apps` item shapes are local to each component and consistent within their tasks.
