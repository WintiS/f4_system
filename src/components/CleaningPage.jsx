import { useMemo, useState } from 'react'
import { useSchool } from '../context/SchoolStore'
import { addDays, todayStr, formatLongDate } from '../lib/time'
import { CABINS } from '../data/cabins'
import { cabinStatusForDate, primaryStay, STATE_META, shortDate } from '../lib/cleaning'
import CabinStayModal from './CabinStayModal'

function IconBtn({ children, onClick, label }) {
  return (
    <button
      onClick={onClick}
      aria-label={label}
      className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
    >
      {children}
    </button>
  )
}

export default function CleaningPage() {
  const { cabinStays, setStayCleaned } = useSchool()
  const [date, setDate] = useState(todayStr())
  const [modal, setModal] = useState(null) // { initial, editId? } | null

  // Status per cabin for the selected date, plus day counts for the summary.
  const rows = useMemo(
    () =>
      CABINS.map((cabin) => ({
        cabin,
        status: cabin.outOfService
          ? null
          : cabinStatusForDate(cabin.id, cabinStays, date),
      })),
    [cabinStays, date],
  )
  const counts = useMemo(() => {
    let occupied = 0
    let toClean = 0
    for (const { status } of rows) {
      if (status?.state === 'occupied') occupied++
      if (status?.state === 'toclean') toClean++
    }
    return { occupied, toClean }
  }, [rows])

  const openRow = (cabin, status) => {
    const stay = status && primaryStay(status)
    if (stay) setModal({ initial: stay, editId: stay.id })
    else setModal({ initial: { cabin: cabin.id, checkIn: date } })
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <IconBtn label="Předchozí den" onClick={() => setDate(addDays(date, -1))}>
            &#8249;
          </IconBtn>
          <IconBtn label="Další den" onClick={() => setDate(addDays(date, 1))}>
            &#8250;
          </IconBtn>
          <button
            onClick={() => setDate(todayStr())}
            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm font-medium text-slate-600 hover:bg-slate-50"
          >
            Dnes
          </button>
          <h2 className="ml-2 font-display text-lg font-semibold tracking-tight text-sea-900">
            {formatLongDate(date)}
          </h2>
        </div>

        <div className="flex items-center gap-3">
          <div className="hidden items-center gap-2 text-xs font-medium sm:flex">
            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-amber-700">
              Obsazeno {counts.occupied}
            </span>
            <span className="rounded-full bg-rose-500 px-2 py-0.5 text-white">
              K úklidu {counts.toClean}
            </span>
          </div>
          <button
            onClick={() => setModal({ initial: { checkIn: date } })}
            className="rounded-xl bg-gradient-to-br from-coral-500 to-coral-600 px-3.5 py-2 text-sm font-semibold text-white shadow-sm shadow-coral-500/25 transition hover:from-coral-600 hover:to-coral-700"
          >
            + Nový pobyt
          </button>
        </div>
      </div>

      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-card">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
              <th className="px-4 py-2.5">Chatka</th>
              <th className="px-4 py-2.5">Lůžka</th>
              <th className="px-4 py-2.5">Stav</th>
              <th className="px-4 py-2.5">Odjezd</th>
              <th className="px-4 py-2.5 text-right">Úklid</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ cabin, status }) => {
              if (cabin.outOfService) {
                return (
                  <tr key={cabin.id} className="border-b border-slate-50 text-slate-300">
                    <td className="px-4 py-3 font-medium">Chatka {cabin.id}</td>
                    <td className="px-4 py-3">—</td>
                    <td className="px-4 py-3 italic" colSpan={3}>
                      Mimo provoz
                    </td>
                  </tr>
                )
              }
              const meta = STATE_META[status.state]
              const odjezd =
                status.state === 'occupied'
                  ? shortDate(status.checkout)
                  : status.state === 'toclean'
                    ? status.leavingToday
                      ? 'dnes'
                      : shortDate(status.toCleanStay.checkOut)
                    : '—'
              return (
                <tr
                  key={cabin.id}
                  onClick={() => openRow(cabin, status)}
                  className={`cursor-pointer border-b border-slate-50 border-l-4 ${meta.accent} transition hover:bg-slate-50`}
                >
                  <td className="px-4 py-3 font-semibold text-sea-900">Chatka {cabin.id}</td>
                  <td className="px-4 py-3 tabular-nums text-slate-500">{cabin.beds}</td>
                  <td className="px-4 py-3">
                    <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${meta.badge}`}>
                      {meta.label}
                    </span>
                  </td>
                  <td className="px-4 py-3 tabular-nums text-slate-600">{odjezd}</td>
                  <td className="px-4 py-3 text-right">
                    {status.state === 'toclean' && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation()
                          setStayCleaned(status.toCleanStay.id, true)
                        }}
                        className="rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-emerald-600"
                      >
                        Uklizeno
                      </button>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      {modal && (
        <CabinStayModal
          initial={modal.initial}
          editId={modal.editId}
          onClose={() => setModal(null)}
        />
      )}
    </div>
  )
}
