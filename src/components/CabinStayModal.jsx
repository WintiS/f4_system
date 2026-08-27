import { useState } from 'react'
import { useSchool } from '../context/SchoolStore'
import { BOOKABLE_CABINS } from '../data/cabins'
import { addDays } from '../lib/time'

function Field({ label, children }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-slate-500">{label}</span>
      {children}
    </label>
  )
}

const inputCls =
  'w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 focus:border-coral-400 focus:outline-none focus:ring-2 focus:ring-coral-100'

/**
 * Create / edit a cabin stay (Merkur cleaning planner). Dates only — a stay is
 * a check-in → check-out range on one cabin. On the check-out day the cabin
 * flips to "needs cleaning" (derived in cleaning.js, not stored here).
 */
export default function CabinStayModal({ initial, editId, onClose }) {
  const { addStay, updateStay, deleteStay } = useSchool()
  const [confirmDelete, setConfirmDelete] = useState(false)

  const [form, setForm] = useState(() => {
    const i = initial ?? {}
    const checkIn = i.checkIn ?? ''
    return {
      cabin: i.cabin ?? BOOKABLE_CABINS[0]?.id ?? '',
      checkIn,
      // Default a new stay to a one-night window so check-out > check-in.
      checkOut: i.checkOut ?? (checkIn ? addDays(checkIn, 1) : ''),
    }
  })
  const set = (patch) => setForm((f) => ({ ...f, ...patch }))

  const canSave =
    form.cabin && form.checkIn && form.checkOut && form.checkOut >= form.checkIn

  const save = () => {
    const payload = {
      cabin: form.cabin,
      checkIn: form.checkIn,
      checkOut: form.checkOut,
    }
    if (editId) updateStay(editId, payload)
    else addStay(payload)
    onClose()
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <h3 className="text-base font-semibold text-slate-800">
            {editId ? 'Upravit pobyt' : 'Nový pobyt'}
          </h3>
          <button
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100"
            aria-label="Zavřít"
          >
            ✕
          </button>
        </div>

        <div className="space-y-4 px-5 py-4">
          <Field label="Chatka">
            <select
              className={inputCls}
              value={form.cabin}
              onChange={(e) => set({ cabin: e.target.value })}
            >
              {BOOKABLE_CABINS.map((c) => (
                <option key={c.id} value={c.id}>
                  Chatka {c.id}
                  {c.beds ? ` · ${c.beds} lůžka` : ''}
                </option>
              ))}
            </select>
          </Field>

          <div className="grid grid-cols-2 gap-3">
            <Field label="Příjezd">
              <input
                type="date"
                className={inputCls}
                value={form.checkIn}
                onChange={(e) => {
                  const checkIn = e.target.value
                  // Keep check-out at/after check-in.
                  set({
                    checkIn,
                    checkOut:
                      form.checkOut && form.checkOut >= checkIn
                        ? form.checkOut
                        : addDays(checkIn, 1),
                  })
                }}
              />
            </Field>

            <Field label="Odjezd">
              <input
                type="date"
                className={inputCls}
                min={form.checkIn || undefined}
                value={form.checkOut}
                onChange={(e) => set({ checkOut: e.target.value })}
              />
            </Field>
          </div>

          <p className="text-xs text-slate-400">
            V den odjezdu se chatka automaticky označí „K úklidu".
          </p>
        </div>

        <div className="flex items-center justify-between border-t border-slate-100 px-5 py-4">
          {editId ? (
            confirmDelete ? (
              <div className="flex items-center gap-2 text-sm">
                <span className="font-medium text-slate-600">Opravdu smazat?</span>
                <button
                  onClick={() => {
                    deleteStay(editId)
                    onClose()
                  }}
                  className="font-medium text-red-600 hover:text-red-700"
                >
                  Ano
                </button>
                <button
                  onClick={() => setConfirmDelete(false)}
                  className="font-medium text-slate-500 hover:text-slate-700"
                >
                  Ne
                </button>
              </div>
            ) : (
              <button
                onClick={() => setConfirmDelete(true)}
                className="text-sm font-medium text-red-600 hover:text-red-700"
              >
                Smazat
              </button>
            )
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <button
              onClick={onClose}
              className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50"
            >
              Zrušit
            </button>
            <button
              onClick={save}
              disabled={!canSave}
              className="rounded-lg bg-coral-500 px-4 py-2 text-sm font-medium text-white hover:bg-coral-600 disabled:opacity-40"
            >
              {editId ? 'Uložit' : 'Vytvořit'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
