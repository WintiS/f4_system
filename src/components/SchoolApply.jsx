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
