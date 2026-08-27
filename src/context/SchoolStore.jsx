import { createContext, useContext, useEffect, useMemo, useState } from 'react'
import { COURSE_SPANS, isEfoil, EFOIL_CHARGE_FACTOR } from '../data/mock'
import { supabase } from '../lib/supabase'
import { useActiveSchool } from './ActiveSchool'
import {
  toMinutes,
  rangesOverlap,
  dateInRange,
  weekStart,
  addDays,
  todayStr,
} from '../lib/time'

const SchoolContext = createContext(null)

/** Lesson/course `type` (Czech UI name) -> teaching discipline bucket. */
const TYPE_BUCKET = { Wingfoil: 'wingfoil', Windsurf: 'windsurf', Paddleboard: 'paddleboard' }

/* ---- Row <-> camelCase mappers (DB is snake_case) ---- */

const rowToInstructor = (r) => ({
  id: r.id, name: r.name, workFrom: r.work_from, workTo: r.work_to,
  origin: r.origin, status: r.status, profileId: r.profile_id,
  teachesWing: r.teaches_wing ?? false,
})
const instructorToRow = (d) => {
  const r = {}
  if ('name' in d) r.name = d.name
  if ('workFrom' in d) r.work_from = d.workFrom
  if ('workTo' in d) r.work_to = d.workTo
  if ('origin' in d) r.origin = d.origin
  if ('status' in d) r.status = d.status
  if ('profileId' in d) r.profile_id = d.profileId
  if ('teachesWing' in d) r.teaches_wing = d.teachesWing
  return r
}

/** Per-day availability cell: tentative (instructor offered) or confirmed (admin OK'd). */
const rowToAvailability = (r) => ({
  id: r.id, instructorId: r.instructor_id, date: r.date, status: r.status,
})

const rowToLesson = (r) => ({
  id: r.id, kind: r.kind, type: r.type, level: r.level,
  durationMin: r.duration_min, people: r.people, customerName: r.customer_name,
  date: r.date, startTime: r.start_time,
  // Lessons carry a uuid[] of instructors (may be empty). Legacy single
  // instructor_id rows are covered by the DB backfill into instructor_ids.
  instructorIds: r.instructor_ids ?? [],
})
const lessonToRow = (d) => {
  const r = {}
  if ('kind' in d) r.kind = d.kind
  if ('type' in d) r.type = d.type
  if ('level' in d) r.level = d.level ?? ''
  if ('durationMin' in d) r.duration_min = d.durationMin
  if ('people' in d) r.people = d.people
  if ('customerName' in d) r.customer_name = d.customerName ?? ''
  if ('date' in d) r.date = d.date
  if ('startTime' in d) r.start_time = d.startTime
  if ('instructorIds' in d) r.instructor_ids = d.instructorIds ?? []
  return r
}

/** Cabin cleaning stay (Merkur only) — dates only, plus a cleaned flag. */
const rowToStay = (r) => ({
  id: r.id, cabin: r.cabin, checkIn: r.check_in, checkOut: r.check_out,
  cleaned: r.cleaned ?? false, cleanedAt: r.cleaned_at ?? null,
  createdAt: r.created_at,
})
const stayToRow = (d) => {
  const r = {}
  if ('cabin' in d) r.cabin = d.cabin
  if ('checkIn' in d) r.check_in = d.checkIn
  if ('checkOut' in d) r.check_out = d.checkOut
  if ('cleaned' in d) r.cleaned = d.cleaned ?? false
  if ('cleanedAt' in d) r.cleaned_at = d.cleanedAt ?? null
  return r
}

const rowToCourse = (r) => ({
  id: r.id, title: r.title, type: r.type, level: r.level, span: r.span,
  startDate: r.start_date, blocks: r.blocks, people: r.people,
  customerName: r.customer_name, note: r.note, instructorIds: r.instructor_ids ?? [],
  overrides: r.overrides ?? {}, instructorDays: r.instructor_days ?? {},
})
const courseToRow = (d) => {
  const r = {}
  if ('title' in d) r.title = d.title ?? ''
  if ('type' in d) r.type = d.type
  if ('level' in d) r.level = d.level ?? ''
  if ('span' in d) r.span = d.span
  if ('startDate' in d) r.start_date = d.startDate
  if ('blocks' in d) r.blocks = d.blocks
  if ('people' in d) r.people = d.people
  if ('customerName' in d) r.customer_name = d.customerName ?? ''
  if ('note' in d) r.note = d.note ?? ''
  if ('instructorIds' in d) r.instructor_ids = d.instructorIds ?? []
  if ('overrides' in d) r.overrides = d.overrides ?? {}
  if ('instructorDays' in d) r.instructor_days = d.instructorDays ?? {}
  return r
}

const rowToWorkLog = (r) => ({
  id: r.id, instructorId: r.instructor_id, workDate: r.work_date,
  hours: Number(r.hours), note: r.note, paidAt: r.paid_at, payoutId: r.payout_id,
  approvedAt: r.approved_at,
})
const workLogToRow = (d) => {
  const r = {}
  if ('instructorId' in d) r.instructor_id = d.instructorId
  if ('workDate' in d) r.work_date = d.workDate
  if ('hours' in d) r.hours = d.hours
  if ('note' in d) r.note = d.note ?? ''
  return r
}

const rowToPayout = (r) => ({
  id: r.id, instructorId: r.instructor_id, paidAt: r.paid_at,
  paidThrough: r.paid_through, teachingHours: Number(r.teaching_hours),
  manualHours: Number(r.manual_hours), totalHours: Number(r.total_hours),
  amount: Number(r.amount ?? 0), wgHours: Number(r.wg_hours ?? 0),
  sfHours: Number(r.sf_hours ?? 0), pbHours: Number(r.pb_hours ?? 0),
  isReset: r.is_reset ?? false,
})

const rowToRate = (r) => ({
  instructorId: r.instructor_id, workRate: Number(r.work_rate),
  teachRate: Number(r.teach_rate), wgBonus: Number(r.wg_bonus),
})

const rowToOverride = (r) => ({
  id: r.id, instructorId: r.instructor_id, workDate: r.work_date,
  discipline: r.discipline, hours: Number(r.hours),
})

const rowToRequest = (r) => ({
  id: r.id, type: r.type, level: r.level, people: r.people,
  customerName: r.customer_name, note: r.note,
  preferredDate: r.preferred_date, preferredTime: r.preferred_time,
})
const requestToRow = (d) => {
  const r = {}
  if ('type' in d) r.type = d.type
  if ('level' in d) r.level = d.level ?? ''
  if ('people' in d) r.people = d.people
  if ('customerName' in d) r.customer_name = d.customerName ?? ''
  if ('note' in d) r.note = d.note ?? ''
  if ('preferredDate' in d) r.preferred_date = d.preferredDate || null
  if ('preferredTime' in d) r.preferred_time = d.preferredTime || null
  return r
}

/** Replace item with same id, or append. Keeps optimistic + realtime idempotent. */
const upsertById = (setter, item) =>
  setter((prev) =>
    prev.some((x) => x.id === item.id)
      ? prev.map((x) => (x.id === item.id ? item : x))
      : [...prev, item],
  )
const removeById = (setter, id) =>
  setter((prev) => prev.filter((x) => x.id !== id))

/** Dates a course spans, as 'YYYY-MM-DD' array. Week span starts on Monday. */
export function courseDays(course) {
  const spanDays = COURSE_SPANS.find((s) => s.id === course.span)?.days ?? 1
  const start = course.span === 'week' ? weekStart(course.startDate) : course.startDate
  return Array.from({ length: spanDays }, (_, i) => addDays(start, i))
}

/**
 * Instructors from `course.instructorIds` that cover a given date. An instructor
 * covers every course day unless `course.instructorDays[id]` exists, in which
 * case they cover only the listed dates. Absent key = all days (baseline).
 */
export function courseInstructorsOnDate(course, date) {
  const map = course.instructorDays ?? {}
  return (course.instructorIds ?? []).filter((id) => !map[id] || map[id].includes(date))
}

export function SchoolStoreProvider({ children }) {
  const { activeSchoolId } = useActiveSchool()
  const [instructors, setInstructors] = useState([])
  const [availability, setAvailability] = useState([])
  const [lessons, setLessons] = useState([])
  const [requests, setRequests] = useState([])
  const [courses, setCourses] = useState([])
  const [cabinStays, setCabinStays] = useState([])
  const [workLogs, setWorkLogs] = useState([])
  const [payouts, setPayouts] = useState([])
  const [rates, setRates] = useState([])
  const [teachingOverrides, setTeachingOverrides] = useState([])
  // Date through which auto-derived teaching is suppressed (set by a reset).
  const [resetThrough, setResetThrough] = useState(null)

  // Initial load, scoped to the active school. RLS still decides what each
  // viewer can read within that school (admins: all; anon /den: today's
  // lessons + approved instructors + courses). Failures per table (e.g. anon
  // has no access to requests) are ignored so the app still renders.
  useEffect(() => {
    let active = true
    // No school selected yet (e.g. before login, or a fresh public tab): clear.
    if (!activeSchoolId) {
      setInstructors([]); setAvailability([]); setLessons([]); setCourses([]); setRequests([])
      setCabinStays([]); setWorkLogs([]); setPayouts([]); setRates([]); setTeachingOverrides([])
      setResetThrough(null)
      return
    }
    const load = async (table, mapper, setter) => {
      const { data, error } = await supabase
        .from(table).select('*').eq('school_id', activeSchoolId)
      if (!active || error || !data) return
      setter(data.map(mapper))
    }
    load('instructors', rowToInstructor, setInstructors)
    load('instructor_availability', rowToAvailability, setAvailability)
    load('lessons', rowToLesson, setLessons)
    load('cabin_stays', rowToStay, setCabinStays)
    load('courses', rowToCourse, setCourses)
    load('requests', rowToRequest, setRequests)
    // work_logs + payouts: admins read all; an instructor reads only own (RLS).
    load('work_logs', rowToWorkLog, setWorkLogs)
    load('payouts', rowToPayout, setPayouts)
    // instructor_rates + teaching_overrides: admins read all; instructor reads own.
    load('instructor_rates', rowToRate, setRates)
    load('teaching_overrides', rowToOverride, setTeachingOverrides)
    // Per-school reset baseline now lives on the schools row.
    supabase.from('schools').select('hours_reset_through').eq('id', activeSchoolId).maybeSingle()
      .then(({ data }) => { if (active && data) setResetThrough(data.hours_reset_through) })
    return () => {
      active = false
    }
  }, [activeSchoolId])

  // Realtime: keep local arrays in sync with DB changes for the active school.
  useEffect(() => {
    if (!activeSchoolId) return
    const flt = `school_id=eq.${activeSchoolId}`
    const sync = (mapper, setter) => (payload) => {
      if (payload.eventType === 'DELETE') removeById(setter, payload.old.id)
      else upsertById(setter, mapper(payload.new))
    }
    const channel = supabase
      .channel(`school-db-${activeSchoolId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'instructors', filter: flt }, sync(rowToInstructor, setInstructors))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'instructor_availability', filter: flt }, sync(rowToAvailability, setAvailability))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'lessons', filter: flt }, sync(rowToLesson, setLessons))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'cabin_stays', filter: flt }, sync(rowToStay, setCabinStays))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'courses', filter: flt }, sync(rowToCourse, setCourses))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'requests', filter: flt }, sync(rowToRequest, setRequests))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'work_logs', filter: flt }, sync(rowToWorkLog, setWorkLogs))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'payouts', filter: flt }, sync(rowToPayout, setPayouts))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'teaching_overrides', filter: flt }, sync(rowToOverride, setTeachingOverrides))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'schools', filter: `id=eq.${activeSchoolId}` }, (payload) => {
        if (payload.new) setResetThrough(payload.new.hours_reset_through)
      })
      // instructor_rates is keyed by instructor_id (no surrogate id), so sync by that.
      .on('postgres_changes', { event: '*', schema: 'public', table: 'instructor_rates', filter: flt }, (payload) => {
        if (payload.eventType === 'DELETE') {
          setRates((prev) => prev.filter((x) => x.instructorId !== payload.old.instructor_id))
        } else {
          const item = rowToRate(payload.new)
          setRates((prev) =>
            prev.some((x) => x.instructorId === item.instructorId)
              ? prev.map((x) => (x.instructorId === item.instructorId ? item : x))
              : [...prev, item],
          )
        }
      })
      .subscribe()
    return () => {
      supabase.removeChannel(channel)
    }
  }, [activeSchoolId])

  const api = useMemo(() => {
    // Only approved instructors are schedulable / publicly visible. Pending rows
    // (self-signups awaiting admin approval) are surfaced separately for the queue.
    const approved = instructors.filter((i) => i.status !== 'pending')
    const pendingInstructors = instructors.filter((i) => i.status === 'pending')

    /** An instructor's availability on a date: 'confirmed' | 'tentative' | null. */
    const availabilityStatusOn = (instructorId, dateStr) =>
      availability.find((a) => a.instructorId === instructorId && a.date === dateStr)?.status ?? null

    /**
     * Approved instructors available on a date, each annotated with `availStatus`
     * ('confirmed' | 'tentative'). The returned objects are a superset of the
     * instructor (so callers reading `.id`/`.name` keep working); schedulers use
     * `availStatus` to flag tentative — not-yet-confirmed — offers.
     */
    const availableInstructors = (dateStr) =>
      approved.reduce((out, i) => {
        const availStatus = availabilityStatusOn(i.id, dateStr)
        if (availStatus) out.push({ ...i, availStatus })
        return out
      }, [])

    /** Headcount available on a date, for the capacity row under the grid axis. */
    const availabilityCountsByDate = (dateStr) => {
      let confirmed = 0
      let tentative = 0
      let wing = 0
      for (const i of approved) {
        const s = availabilityStatusOn(i.id, dateStr)
        if (!s) continue
        if (s === 'confirmed') confirmed++
        else tentative++
        if (i.teachesWing) wing++
      }
      return { confirmed, tentative, wing }
    }

    /** Instructor name lookup (across all rows so assigned names always resolve). */
    const instructorName = (id) =>
      instructors.find((i) => i.id === id)?.name ?? null

    /**
     * Lessons that overlap any of `instructorIds` at the given date/time,
     * excluding lesson `ignoreId` (when editing). Empty array = no conflict.
     */
    const conflictsFor = ({ instructorIds, date, startTime, durationMin, ignoreId }) => {
      const ids = instructorIds ?? []
      if (!ids.length) return []
      const start = toMinutes(startTime)
      const end = start + durationMin
      return lessons.filter(
        (l) =>
          l.id !== ignoreId &&
          l.date === date &&
          (l.instructorIds ?? []).some((iid) => ids.includes(iid)) &&
          rangesOverlap(start, end, toMinutes(l.startTime), toMinutes(l.startTime) + l.durationMin),
      )
    }

    /**
     * Charging conflicts for an efoil rental. Each efoil booking occupies its
     * rental time plus a charging cooldown of `EFOIL_CHARGE_FACTOR ×` its
     * length, so the blocked window is [start, start + durationMin × (1+factor)].
     * Two bookings of the *same* efoil conflict if their windows overlap. Red
     * and brown are independent (matched by exact `type`). Empty = free.
     */
    const efoilConflictFor = ({ type, date, startTime, durationMin, ignoreId }) => {
      if (!isEfoil(type) || !date || !startTime || !durationMin) return []
      const span = (min) => min * (1 + EFOIL_CHARGE_FACTOR)
      const start = toMinutes(startTime)
      const end = start + span(durationMin)
      return lessons.filter(
        (l) =>
          l.id !== ignoreId &&
          l.kind === 'rental' &&
          l.type === type &&
          l.date === date &&
          rangesOverlap(start, end, toMinutes(l.startTime), toMinutes(l.startTime) + span(l.durationMin)),
      )
    }

    /**
     * Conflicts for a course's selected instructors across all its days/blocks.
     * Checks against existing lessons and other courses. Pass `ignoreId` so a
     * course being edited doesn't collide with itself. Empty array = no conflict.
     */
    const courseConflictsFor = (course, ignoreId) => {
      const ids = course.instructorIds ?? []
      if (!ids.length || !course.startDate || !course.blocks?.length) return []
      const out = []
      for (const date of courseDays(course)) {
        course.blocks.forEach((b, idx) => {
          const ov = course.overrides?.[date]?.[idx]
          if (ov?.deleted) return
          const startStr = ov?.start ?? b.start
          const start = toMinutes(startStr)
          const end = toMinutes(ov?.end ?? b.end)
          if (end <= start) return
          for (const instId of courseInstructorsOnDate(course, date)) {
            lessons.forEach((l) => {
              if (
                (l.instructorIds ?? []).includes(instId) &&
                l.date === date &&
                rangesOverlap(start, end, toMinutes(l.startTime), toMinutes(l.startTime) + l.durationMin)
              )
                out.push({ instructorId: instId, date, startTime: startStr, with: `${l.type} v ${l.startTime}` })
            })
            courses.forEach((c) => {
              if (c.id === ignoreId) return
              if (!courseDays(c).includes(date)) return
              if (!courseInstructorsOnDate(c, date).includes(instId)) return
              c.blocks.forEach((cb, cidx) => {
                const cov = c.overrides?.[date]?.[cidx]
                if (cov?.deleted) return
                const cStart = cov?.start ?? cb.start
                if (rangesOverlap(start, end, toMinutes(cStart), toMinutes(cov?.end ?? cb.end)))
                  out.push({
                    instructorId: instId, date, startTime: startStr,
                    with: `kurz ${c.title || c.type} v ${cStart}`,
                  })
              })
            })
          }
        })
      }
      return out
    }

    const addLesson = async (data) => {
      const { data: row } = await supabase
        .from('lessons').insert({ ...lessonToRow(data), school_id: activeSchoolId }).select().single()
      if (row) upsertById(setLessons, rowToLesson(row))
      return row?.id
    }
    const updateLesson = async (id, data) => {
      const existing = lessons.find((l) => l.id === id)
      if (existing) upsertById(setLessons, { ...existing, ...data }) // optimistic
      const { data: row } = await supabase
        .from('lessons').update(lessonToRow(data)).eq('id', id).select().single()
      if (row) upsertById(setLessons, rowToLesson(row))
    }
    const deleteLesson = async (id) => {
      removeById(setLessons, id)
      await supabase.from('lessons').delete().eq('id', id)
    }

    /* ---- Cabin cleaning stays (Merkur only) ---- */
    const addStay = async (data) => {
      const { data: row } = await supabase
        .from('cabin_stays')
        .insert({ ...stayToRow(data), school_id: activeSchoolId })
        .select().single()
      if (row) upsertById(setCabinStays, rowToStay(row))
      return row?.id
    }
    const updateStay = async (id, data) => {
      const existing = cabinStays.find((s) => s.id === id)
      if (existing) upsertById(setCabinStays, { ...existing, ...data }) // optimistic
      const { data: row } = await supabase
        .from('cabin_stays').update(stayToRow(data)).eq('id', id).select().single()
      if (row) upsertById(setCabinStays, rowToStay(row))
    }
    const deleteStay = async (id) => {
      removeById(setCabinStays, id)
      await supabase.from('cabin_stays').delete().eq('id', id)
    }
    /** Mark a stay cleaned / not-cleaned; stamps cleaned_at when set. */
    const setStayCleaned = async (id, cleaned) =>
      updateStay(id, { cleaned, cleanedAt: cleaned ? new Date().toISOString() : null })

    const addRequest = async (data) => {
      const { data: row } = await supabase
        .from('requests').insert({ ...requestToRow(data), school_id: activeSchoolId }).select().single()
      if (row) upsertById(setRequests, rowToRequest(row))
      return row?.id
    }
    const deleteRequest = async (id) => {
      removeById(setRequests, id)
      await supabase.from('requests').delete().eq('id', id)
    }

    /** Schedule a request into a lesson, removing it from the inbox. */
    const scheduleRequest = async (requestId, lessonData) => {
      await addLesson(lessonData)
      await deleteRequest(requestId)
    }

    const updateInstructor = async (id, data) => {
      const { data: row } = await supabase
        .from('instructors').update(instructorToRow(data)).eq('id', id).select().single()
      if (row) upsertById(setInstructors, rowToInstructor(row))
    }

    /* ---- Availability grid (admin writes) ---- */

    const availStamp = (instructorId, date, status) => ({
      school_id: activeSchoolId, instructor_id: instructorId, date, status,
      updated_at: new Date().toISOString(),
    })

    /**
     * Admin write for a set of grid cells. `status` = 'tentative' | 'confirmed'
     * upserts; `null` clears the cells. Batched so drag-to-paint and one-click
     * "confirm all" are a single round-trip. `cells` = [{ instructorId, date }].
     */
    const paintAvailability = async (cells, status) => {
      if (!cells.length) return
      if (!status) {
        const keys = new Set(cells.map((c) => `${c.instructorId}:${c.date}`))
        setAvailability((prev) => prev.filter((a) => !keys.has(`${a.instructorId}:${a.date}`)))
        await Promise.all(
          cells.map((c) =>
            supabase.from('instructor_availability').delete()
              .eq('instructor_id', c.instructorId).eq('date', c.date),
          ),
        )
        return
      }
      const { data: rows } = await supabase
        .from('instructor_availability')
        .upsert(cells.map((c) => availStamp(c.instructorId, c.date, status)), {
          onConflict: 'instructor_id,date',
        })
        .select()
      if (rows) rows.forEach((r) => upsertById(setAvailability, rowToAvailability(r)))
    }

    /** Admin sets or clears one cell. `status` null = remove the day. */
    const setAvailabilityCell = (instructorId, date, status) =>
      paintAvailability([{ instructorId, date }], status)

    /** Admin adds an instructor with no auth account (name only). Approved instantly. */
    const addInstructor = async ({ name }) => {
      const today = todayStr()
      const { data: row } = await supabase
        .from('instructors')
        .insert({
          ...instructorToRow({
            name, origin: 'manual', status: 'approved', workFrom: today, workTo: today,
          }),
          school_id: activeSchoolId,
        })
        .select().single()
      if (row) upsertById(setInstructors, rowToInstructor(row))
      return row?.id
    }

    /**
     * Merge a manually-added placeholder instructor into a real signup account.
     * All history (work logs, payouts, teaching overrides, admin-tuned rates) and
     * schedule assignments move to the signup row, which is then approved; the
     * manual row is deleted. Admin-guarded RPC in one txn; realtime converges the
     * touched tables. `sourceId` = manual instructor, `targetId` = signup account.
     */
    const mergeInstructor = async (sourceId, targetId) => {
      const { error } = await supabase.rpc('merge_instructor', {
        p_source: sourceId,
        p_target: targetId,
      })
      return error
    }

    /** Move a pending self-signup into the schedulable roster. */
    const approveInstructor = async (id) => {
      const existing = instructors.find((i) => i.id === id)
      if (existing) upsertById(setInstructors, { ...existing, status: 'approved' }) // optimistic
      const { data: row } = await supabase
        .from('instructors').update({ status: 'approved' }).eq('id', id).select().single()
      if (row) upsertById(setInstructors, rowToInstructor(row))
    }

    /** Delete an instructor. Only manually-added rows may be removed. */
    const deleteInstructor = async (id) => {
      const existing = instructors.find((i) => i.id === id)
      if (existing && existing.origin !== 'manual') return

      // Pull the id from every referencing row so calendar status/color flips
      // back to "unassigned" immediately. Both lessons and courses store
      // instructor_ids as a uuid[] with no FK, so remove explicitly in DB + local.
      const affectedLessons = lessons.filter((l) => l.instructorIds?.includes(id))
      affectedLessons.forEach((l) =>
        upsertById(setLessons, {
          ...l,
          instructorIds: l.instructorIds.filter((x) => x !== id),
        }),
      )

      const dropDay = (map, iid) => {
        if (!map || !(iid in map)) return map ?? {}
        const { [iid]: _drop, ...rest } = map
        return rest
      }
      const affectedCourses = courses.filter((c) => c.instructorIds?.includes(id))
      affectedCourses.forEach((c) =>
        upsertById(setCourses, {
          ...c,
          instructorIds: c.instructorIds.filter((x) => x !== id),
          instructorDays: dropDay(c.instructorDays, id),
        }),
      )

      removeById(setInstructors, id)

      for (const l of affectedLessons) {
        await supabase
          .from('lessons')
          .update({ instructor_ids: l.instructorIds.filter((x) => x !== id) })
          .eq('id', l.id)
      }
      for (const c of affectedCourses) {
        await supabase
          .from('courses')
          .update({
            instructor_ids: c.instructorIds.filter((x) => x !== id),
            instructor_days: dropDay(c.instructorDays, id),
          })
          .eq('id', c.id)
      }
      await supabase.from('instructors').delete().eq('id', id)
    }

    const lessonsForDate = (dateStr) =>
      lessons.filter((l) => l.date === dateStr)

    /* ---- Work logs (výkazy) ---- */

    /** Instructor row linked to an auth profile (self-service pages). */
    const instructorByProfile = (profileId) =>
      instructors.find((i) => i.profileId === profileId) ?? null

    /** Lessons assigned to a single instructor, newest first. */
    const lessonsForInstructor = (instructorId) =>
      lessons
        .filter((l) => (l.instructorIds ?? []).includes(instructorId))
        .sort((a, b) => (a.date + a.startTime < b.date + b.startTime ? 1 : -1))

    /** Instructor logs a non-teaching worked day. Starts unpaid (paid_at null). */
    const addWorkLog = async ({ instructorId, workDate, hours, note }) => {
      const { data: row } = await supabase
        .from('work_logs')
        .insert({ ...workLogToRow({ instructorId, workDate, hours, note }), school_id: activeSchoolId })
        .select().single()
      if (row) upsertById(setWorkLogs, rowToWorkLog(row))
      return row?.id
    }
    /** Instructor removes an own still-unpaid log. */
    const deleteWorkLog = async (id) => {
      removeById(setWorkLogs, id)
      await supabase.from('work_logs').delete().eq('id', id)
    }

    const today = todayStr()

    /** An instructor's rate row, falling back to system defaults. */
    const ratesFor = (instructorId) =>
      rates.find((r) => r.instructorId === instructorId) ??
      { instructorId, workRate: 200, teachRate: 200, wgBonus: 50 }

    /**
     * Per-day, per-discipline auto-counted teaching hours for an instructor:
     * assigned lessons + course blocks whose date is already past (<= today),
     * bucketed by discipline (wingfoil/windsurf/paddleboard). Admin
     * `teaching_overrides` replace the derived value for a given day+discipline.
     * `sinceExclusive` (a payout cutoff date) restricts to days strictly after it.
     * Returns `{ 'YYYY-MM-DD': { wingfoil, windsurf, paddleboard } }` (hours).
     */
    const teachingByDayForInstructor = (instructorId, sinceExclusive) => {
      // Auto-derived lessons are also suppressed up to the global reset baseline;
      // admin manual overrides ignore the baseline (only respect payout cutoff).
      const derivedFrom = [resetThrough, sinceExclusive].filter(Boolean).sort().pop() || null
      const inDerived = (d) => d <= today && (!derivedFrom || d > derivedFrom)
      const inOverride = (d) => d <= today && (!sinceExclusive || d > sinceExclusive)
      const byDay = {}
      const add = (date, bucket, minutes) => {
        if (!bucket) return
        byDay[date] ??= { wingfoil: 0, windsurf: 0, paddleboard: 0 }
        byDay[date][bucket] += minutes
      }
      for (const l of lessons) {
        if (l.kind === 'rental') continue
        if (!(l.instructorIds ?? []).includes(instructorId)) continue
        if (inDerived(l.date)) add(l.date, TYPE_BUCKET[l.type], l.durationMin)
      }
      for (const c of courses) {
        if (!(c.instructorIds ?? []).includes(instructorId)) continue
        const bucket = TYPE_BUCKET[c.type]
        for (const d of courseDays(c)) {
          if (!inDerived(d)) continue
          if (!courseInstructorsOnDate(c, d).includes(instructorId)) continue
          c.blocks.forEach((b, idx) => {
            const ov = c.overrides?.[d]?.[idx]
            if (ov?.deleted) return
            add(d, bucket, toMinutes(ov?.end ?? b.end) - toMinutes(ov?.start ?? b.start))
          })
        }
      }
      // minutes -> hours, then apply admin overrides (they replace the cell).
      for (const date of Object.keys(byDay)) {
        for (const k of ['wingfoil', 'windsurf', 'paddleboard']) byDay[date][k] /= 60
      }
      for (const o of teachingOverrides) {
        if (o.instructorId !== instructorId) continue
        if (!inOverride(o.workDate)) continue
        byDay[o.workDate] ??= { wingfoil: 0, windsurf: 0, paddleboard: 0 }
        byDay[o.workDate][o.discipline] = o.hours
      }
      return byDay
    }

    /** Summed teaching hours by discipline for the payout amount. */
    const teachingBreakdownForInstructor = (instructorId, sinceExclusive) => {
      const byDay = teachingByDayForInstructor(instructorId, sinceExclusive)
      const out = { wg: 0, sf: 0, pb: 0 }
      for (const day of Object.values(byDay)) {
        out.wg += day.wingfoil
        out.sf += day.windsurf
        out.pb += day.paddleboard
      }
      return out
    }

    /**
     * Total teaching hours for an instructor (all disciplines), optionally after a
     * payout cutoff. Kept for existing callers that only need the scalar total.
     */
    const teachingHoursForInstructor = (instructorId, sinceExclusive) => {
      const b = teachingBreakdownForInstructor(instructorId, sinceExclusive)
      return b.wg + b.sf + b.pb
    }

    /**
     * Merged per-day timesheet rows for the Výkazy modal, newest first.
     * Each row: { date, wg, sf, pb, manual: [{id,hours,note,approvedAt,paidAt}] }.
     * `limit`/`beforeDate` support load-more paging into the past.
     */
    const daysForInstructor = (instructorId, { limit, beforeDate } = {}) => {
      const byDay = teachingByDayForInstructor(instructorId)
      const dates = new Set(Object.keys(byDay))
      const manualByDay = {}
      for (const w of workLogs) {
        if (w.instructorId !== instructorId) continue
        dates.add(w.workDate)
        ;(manualByDay[w.workDate] ??= []).push(w)
      }
      let rows = [...dates]
        .sort((a, b) => (a < b ? 1 : -1))
        .map((date) => ({
          date,
          wg: byDay[date]?.wingfoil ?? 0,
          sf: byDay[date]?.windsurf ?? 0,
          pb: byDay[date]?.paddleboard ?? 0,
          manual: manualByDay[date] ?? [],
        }))
      if (beforeDate) rows = rows.filter((r) => r.date < beforeDate)
      if (limit) rows = rows.slice(0, limit)
      return rows
    }

    /** Latest paid-through cutoff date for an instructor, or null. */
    const lastPayoutThrough = (instructorId) =>
      payouts
        .filter((p) => p.instructorId === instructorId)
        .reduce((max, p) => (!max || p.paidThrough > max ? p.paidThrough : max), null)

    /** Unpaid teaching hours = taught days after the last payout cutoff. */
    const unpaidTeachingHours = (instructorId) =>
      teachingHoursForInstructor(instructorId, lastPayoutThrough(instructorId))

    /** Lifetime total hours already paid out to an instructor. */
    const paidHoursTotal = (instructorId) =>
      payouts
        .filter((p) => p.instructorId === instructorId)
        .reduce((sum, p) => sum + p.totalHours, 0)

    /**
     * Admin settles an instructor's unpaid balance. Teaching hours (per
     * discipline) are computed here; the RPC sums *approved* unpaid manual hours
     * server-side, computes the amount from DB rates, snapshots a payout and
     * stamps the paid work_logs. Realtime refreshes payouts + work_logs.
     */
    const recordPayout = async (instructorId) => {
      const b = teachingBreakdownForInstructor(instructorId, lastPayoutThrough(instructorId))
      await supabase.rpc('record_payout', {
        p_instructor: instructorId,
        p_wg: b.wg, p_sf: b.sf, p_pb: b.pb, p_through: today,
        p_school: activeSchoolId,
      })
    }

    /**
     * DANGER: zeroes every instructor's currently-counted worked hours. The RPC
     * inserts a reset marker (paid_through=today) per instructor so derived
     * teaching collapses and recounts from tomorrow, and stamps all unpaid
     * work_logs as settled. Realtime refreshes payouts + work_logs.
     */
    const resetAllHours = async () => {
      await supabase.rpc('reset_all_hours', { p_school: activeSchoolId })
    }

    /* ---- Admin work-log + approvals + rates + overrides ---- */

    /** Admin logs manual work for any instructor (auto-approved). */
    const adminAddWorkLog = async ({ instructorId, workDate, hours, note }) => {
      const { data: row } = await supabase
        .from('work_logs')
        .insert({ ...workLogToRow({ instructorId, workDate, hours, note }), school_id: activeSchoolId, approved_at: new Date().toISOString() })
        .select().single()
      if (row) upsertById(setWorkLogs, rowToWorkLog(row))
      return row?.id
    }

    /** Admin edits a manual entry's hours/note. */
    const updateWorkLog = async (id, data) => {
      const { data: row } = await supabase
        .from('work_logs').update(workLogToRow(data)).eq('id', id).select().single()
      if (row) upsertById(setWorkLogs, rowToWorkLog(row))
    }

    /** Admin approves a single manual log so it counts toward pay. */
    const approveWorkLog = async (id) => {
      const { data: row } = await supabase
        .from('work_logs').update({ approved_at: new Date().toISOString() }).eq('id', id).select().single()
      if (row) upsertById(setWorkLogs, rowToWorkLog(row))
    }

    /** Admin approves every still-pending manual log for an instructor on a day. */
    const approveDay = async (instructorId, dateStr) => {
      const stamp = new Date().toISOString()
      const { data } = await supabase
        .from('work_logs')
        .update({ approved_at: stamp })
        .eq('instructor_id', instructorId).eq('work_date', dateStr)
        .is('approved_at', null).is('paid_at', null)
        .select()
      ;(data ?? []).forEach((r) => upsertById(setWorkLogs, rowToWorkLog(r)))
    }

    /** Admin overrides derived teaching hours for a day+discipline (upsert). */
    const setTeachingOverride = async ({ instructorId, workDate, discipline, hours }) => {
      const { data: row } = await supabase
        .from('teaching_overrides')
        .upsert(
          { instructor_id: instructorId, work_date: workDate, discipline, hours, school_id: activeSchoolId },
          { onConflict: 'instructor_id,work_date,discipline' },
        )
        .select().single()
      if (row) upsertById(setTeachingOverrides, rowToOverride(row))
    }

    /** Admin sets an instructor's hourly rates (upsert on instructor_id). */
    const updateInstructorRates = async (instructorId, { workRate, teachRate, wgBonus }) => {
      const { data: row } = await supabase
        .from('instructor_rates')
        .upsert(
          { instructor_id: instructorId, work_rate: workRate, teach_rate: teachRate, wg_bonus: wgBonus, school_id: activeSchoolId, updated_at: new Date().toISOString() },
          { onConflict: 'instructor_id' },
        )
        .select().single()
      if (row) {
        const item = rowToRate(row)
        setRates((prev) =>
          prev.some((x) => x.instructorId === item.instructorId)
            ? prev.map((x) => (x.instructorId === item.instructorId ? item : x))
            : [...prev, item],
        )
      }
    }

    /** Pending (unpaid + unapproved) manual logs, newest first — Approvals tab. */
    const pendingWorkLogs = workLogs
      .filter((w) => !w.approvedAt && !w.paidAt)
      .sort((a, b) => (a.workDate < b.workDate ? 1 : -1))

    /** Instructor self-updates their own availability window via RPC. */
    const updateMyWorkWindow = async (workFrom, workTo) => {
      await supabase.rpc('update_my_work_window', {
        p_from: workFrom, p_to: workTo, p_school: activeSchoolId,
      })
    }

    /**
     * Instructor proposes (available=true → tentative) or withdraws (false) one of
     * their own days. Server-side the RPC never touches an admin-confirmed day, so
     * a locked (yellow) day can't be self-cancelled. Realtime converges the view.
     */
    const setMyAvailability = async (date, available) => {
      await supabase.rpc('set_my_availability', {
        p_date: date, p_available: available, p_school: activeSchoolId,
      })
    }

    /** Instructor self-renames their own instructor row via RPC. */
    const updateMyName = async (instructorId, name) => {
      const clean = name.trim()
      const existing = instructors.find((i) => i.id === instructorId)
      if (existing) upsertById(setInstructors, { ...existing, name: clean }) // optimistic
      await supabase.rpc('update_my_name', { p_name: clean })
    }

    const addCourse = async (data) => {
      const { data: row } = await supabase
        .from('courses').insert({ ...courseToRow(data), school_id: activeSchoolId }).select().single()
      if (row) upsertById(setCourses, rowToCourse(row))
      return row?.id
    }
    const updateCourse = async (id, data) => {
      const existing = courses.find((c) => c.id === id)
      if (existing) upsertById(setCourses, { ...existing, ...data }) // optimistic
      const { data: row } = await supabase
        .from('courses').update(courseToRow(data)).eq('id', id).select().single()
      if (row) upsertById(setCourses, rowToCourse(row))
    }
    const deleteCourse = async (id) => {
      removeById(setCourses, id)
      await supabase.from('courses').delete().eq('id', id)
    }

    /**
     * Course occurrences on a date as calendar items (one per time block).
     * Shaped like a lesson so Day/Week views can lay them out.
     */
    const courseItemsForDate = (dateStr) => {
      const items = []
      for (const c of courses) {
        if (!courseDays(c).includes(dateStr)) continue
        // Only count instructors that cover THIS date and still exist — a removed
        // instructor (or one not assigned to this day) must not keep the course
        // showing as "assigned" here.
        const liveInstructorIds = courseInstructorsOnDate(c, dateStr).filter((iid) =>
          instructors.some((i) => i.id === iid),
        )
        c.blocks.forEach((b, idx) => {
          // per-date override for this block wins over the shared schedule
          const ov = c.overrides?.[dateStr]?.[idx]
          if (ov?.deleted) return
          const start = ov?.start ?? b.start
          const end = ov?.end ?? b.end
          items.push({
            id: `${c.id}::${dateStr}::${idx}`,
            kind: 'course',
            courseId: c.id,
            blockIdx: idx,
            date: dateStr,
            type: c.title || c.type,
            discipline: c.type,
            level: c.level,
            startTime: start,
            durationMin: toMinutes(end) - toMinutes(start),
            people: c.people,
            customerName: c.customerName,
            instructorIds: liveInstructorIds,
          })
        })
      }
      return items
    }

    /** Lessons + course blocks for a date, merged for calendar rendering. */
    const itemsForDate = (dateStr) => [
      ...lessonsForDate(dateStr),
      ...courseItemsForDate(dateStr),
    ]

    return {
      instructors: approved,
      pendingInstructors,
      availability,
      lessons,
      requests,
      courses,
      workLogs,
      payouts,
      rates,
      teachingOverrides,
      pendingWorkLogs,
      instructorByProfile,
      lessonsForInstructor,
      addWorkLog,
      deleteWorkLog,
      adminAddWorkLog,
      updateWorkLog,
      approveWorkLog,
      approveDay,
      setTeachingOverride,
      updateInstructorRates,
      ratesFor,
      teachingHoursForInstructor,
      teachingByDayForInstructor,
      teachingBreakdownForInstructor,
      daysForInstructor,
      unpaidTeachingHours,
      lastPayoutThrough,
      paidHoursTotal,
      recordPayout,
      resetAllHours,
      updateMyWorkWindow,
      updateMyName,
      availableInstructors,
      availabilityStatusOn,
      availabilityCountsByDate,
      setMyAvailability,
      instructorName,
      conflictsFor,
      efoilConflictFor,
      courseConflictsFor,
      addLesson,
      updateLesson,
      deleteLesson,
      cabinStays,
      addStay,
      updateStay,
      deleteStay,
      setStayCleaned,
      addRequest,
      deleteRequest,
      scheduleRequest,
      updateInstructor,
      paintAvailability,
      setAvailabilityCell,
      addInstructor,
      approveInstructor,
      mergeInstructor,
      deleteInstructor,
      lessonsForDate,
      addCourse,
      updateCourse,
      deleteCourse,
      courseDays,
      itemsForDate,
    }
  }, [instructors, availability, lessons, cabinStays, requests, courses, workLogs, payouts, rates, teachingOverrides, resetThrough, activeSchoolId])

  return <SchoolContext.Provider value={api}>{children}</SchoolContext.Provider>
}

export function useSchool() {
  const ctx = useContext(SchoolContext)
  if (!ctx) throw new Error('useSchool must be used within SchoolStoreProvider')
  return ctx
}

/**
 * Colour bucket for a schedule item. Kind (lesson vs course vs rental) picks
 * the hue family; instructor assignment picks warm (needs one) vs cool (set).
 * Five buckets, five pastel hues — the whole chip is filled, no side stripe.
 */
export function chipBucket(item) {
  if (item.kind === 'rental') return 'rental'
  const assigned = !!item.instructorIds?.length
  // Wingfoil gets its own slightly-shifted blue/green tint (only when assigned,
  // so unassigned items keep the warm "needs instructor" warning colour).
  const isWing = (item.discipline ?? item.type) === 'Wingfoil'
  if (item.kind === 'course') {
    if (assigned) return isWing ? 'wingCourseAssigned' : 'courseAssigned'
    return 'courseUnassigned'
  }
  if (assigned) return isWing ? 'wingLessonAssigned' : 'lessonAssigned'
  return 'lessonUnassigned'
}

/** Back-compat 3-state helper, still used where course/lesson don't diverge. */
export function lessonState(item) {
  if (item.kind === 'rental') return 'rental'
  return item.instructorIds?.length ? 'assigned' : 'unassigned'
}

export const CHIP_STYLES = {
  lessonAssigned: {
    label: 'Lekce · má instruktora',
    chip: 'bg-mint-500 border-mint-600 text-mint-900 hover:bg-mint-400',
    dot: 'bg-mint-500',
  },
  lessonUnassigned: {
    label: 'Lekce · bez instruktora',
    chip: 'bg-salmon-500 border-salmon-600 text-salmon-900 hover:bg-salmon-400',
    dot: 'bg-salmon-500',
  },
  courseAssigned: {
    label: 'Kurz · má instruktora',
    chip: 'bg-sprout-500 border-sprout-600 text-sprout-900 hover:bg-sprout-400',
    dot: 'bg-sprout-500',
  },
  wingLessonAssigned: {
    label: 'Wing lekce · má instruktora',
    chip: 'bg-wingteal-500 border-wingteal-600 text-wingteal-900 hover:bg-wingteal-400',
    dot: 'bg-wingteal-500',
  },
  wingCourseAssigned: {
    label: 'Wing kurz · má instruktora',
    chip: 'bg-winggreen-500 border-winggreen-600 text-winggreen-900 hover:bg-winggreen-400',
    dot: 'bg-winggreen-500',
  },
  courseUnassigned: {
    label: 'Kurz · bez instruktora',
    chip: 'bg-sand-500 border-sand-600 text-sand-900 hover:bg-sand-400',
    dot: 'bg-sand-500',
  },
  rental: {
    label: 'Půjčovné',
    chip: 'bg-lilac-500 border-lilac-600 text-lilac-900 hover:bg-lilac-400',
    dot: 'bg-lilac-500',
  },
}
