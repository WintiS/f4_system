import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useActiveSchool } from '../context/ActiveSchool'
import SchoolApply from './SchoolApply'

/**
 * Admin user management, scoped to the active school. Lists that school's
 * members (from `memberships`) and lets an admin promote/demote them between
 * administrator and instructor. New members join via signup or the owner's
 * Školy tab; here their in-school role is tuned.
 */
export default function UsersAdmin() {
  const { activeSchoolId } = useActiveSchool()
  const [rows, setRows] = useState([])
  const [apps, setApps] = useState([]) // pending applications: [{ id, email }]
  const [error, setError] = useState('')
  const [busyId, setBusyId] = useState(null)

  const load = useCallback(async () => {
    if (!activeSchoolId) return setRows([])
    const { data, error } = await supabase
      .from('memberships')
      .select('id, role, user_id, created_at, profiles ( email )')
      .eq('school_id', activeSchoolId)
      .order('created_at', { ascending: true })
    if (error) setError(error.message)
    else
      setRows(
        (data ?? []).map((m) => ({
          id: m.id,
          role: m.role,
          email: m.profiles?.email ?? m.user_id,
        })),
      )
  }, [activeSchoolId])

  const loadApps = useCallback(async () => {
    if (!activeSchoolId) return setApps([])
    const { data, error } = await supabase
      .from('school_applications')
      .select('id, user_id, created_at, profiles!school_applications_user_id_fkey ( email )')
      .eq('school_id', activeSchoolId)
      .eq('status', 'pending')
      .order('created_at', { ascending: true })
    if (error) setError(error.message)
    else
      setApps(
        (data ?? []).map((a) => ({ id: a.id, email: a.profiles?.email ?? a.user_id })),
      )
  }, [activeSchoolId])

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

  const setRole = async (id, role) => {
    setBusyId(id)
    setError('')
    const { error } = await supabase.from('memberships').update({ role }).eq('id', id)
    setBusyId(null)
    if (error) setError(error.message)
    else load()
  }

  return (
    <div className="space-y-6">
      {apps.length > 0 && (
        <div className="overflow-hidden rounded-2xl border border-amber-200 bg-amber-50/60 shadow-sm">
          <div className="border-b border-amber-100 px-4 py-3">
            <h3 className="text-sm font-semibold text-slate-800">Žádosti o přístup</h3>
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

      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
            <th className="px-4 py-3 font-semibold">Uživatel</th>
            <th className="px-4 py-3 font-semibold">Role</th>
            <th className="px-4 py-3 text-right font-semibold">Přístup</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((u) => (
            <tr key={u.id} className="border-b border-slate-100 last:border-0">
              <td className="px-4 py-3">
                <span className="font-medium text-slate-800">{u.email}</span>
              </td>
              <td className="px-4 py-3">
                <span
                  className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                    u.role === 'admin'
                      ? 'bg-emerald-50 text-emerald-700'
                      : 'bg-amber-50 text-amber-700'
                  }`}
                >
                  {u.role === 'admin' ? 'administrátor' : 'instruktor'}
                </span>
              </td>
              <td className="px-4 py-3 text-right">
                {u.role === 'admin' ? (
                  <button
                    disabled={busyId === u.id}
                    onClick={() => setRole(u.id, 'instructor')}
                    className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-600 transition hover:bg-slate-50 disabled:opacity-60"
                  >
                    Odebrat práva
                  </button>
                ) : (
                  <button
                    disabled={busyId === u.id}
                    onClick={() => setRole(u.id, 'admin')}
                    className="rounded-lg bg-coral-500 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-coral-600 disabled:opacity-60"
                  >
                    Udělit práva
                  </button>
                )}
              </td>
            </tr>
          ))}
          {rows.length === 0 && (
            <tr>
              <td colSpan={3} className="px-4 py-8 text-center text-sm text-slate-400">
                Tato škola zatím nemá žádné uživatele.
              </td>
            </tr>
          )}
        </tbody>
      </table>
      {error && <p className="px-4 py-3 text-sm text-coral-600">{error}</p>}
      </div>

      <div>
        <h3 className="mb-2 text-sm font-semibold text-slate-800">
          Požádat o přístup do další školy
        </h3>
        <SchoolApply />
      </div>
    </div>
  )
}
