// Cabin cleaning status — pure derivation from a cabin's stays and a date.
// ISO 'YYYY-MM-DD' strings compare correctly with </===/>, so no Date objects
// are needed here.

/**
 * Status of one cabin on a given date, derived from that cabin's stays.
 *
 * - `occupied`  — a stay covers the date (check_in ≤ D < check_out). The guest
 *   is still in; badge shows the check-out date.
 * - `toclean`   — a stay has ended (check_out ≤ D) and hasn't been cleaned. This
 *   fires on the check-out day itself (guest leaves → cabin needs cleaning) and
 *   carries over each following day until someone marks it cleaned.
 * - `free`      — nothing covering the date, nothing left to clean.
 *
 * Occupied wins the badge on a same-day turnover; the un-cleaned prior stay is
 * still returned as `toCleanStay` so the úklid control stays available.
 *
 * @returns {{ state:'free'|'occupied'|'toclean', occupiedStay:object|null,
 *   toCleanStay:object|null, checkout:string|null, leavingToday:boolean }}
 */
export function cabinStatusForDate(cabinId, stays, date) {
  const mine = stays.filter((s) => s.cabin === cabinId)

  const occupiedStay =
    mine.find((s) => s.checkIn <= date && date < s.checkOut) ?? null

  // Earliest still-dirty stay whose checkout has arrived/passed.
  const toCleanStay =
    mine
      .filter((s) => s.checkOut <= date && !s.cleaned)
      .sort((a, b) => (a.checkOut < b.checkOut ? -1 : 1))[0] ?? null

  const state = occupiedStay ? 'occupied' : toCleanStay ? 'toclean' : 'free'

  return {
    state,
    occupiedStay,
    toCleanStay,
    checkout: occupiedStay?.checkOut ?? null,
    leavingToday: Boolean(toCleanStay && toCleanStay.checkOut === date),
  }
}

/** The stay a cabin row should open when clicked (occupied first, else dirty). */
export function primaryStay(status) {
  return status.occupiedStay ?? status.toCleanStay ?? null
}

/** Badge label + Tailwind classes per state, so the page stays declarative. */
export const STATE_META = {
  free: { label: 'Volno', badge: 'bg-emerald-100 text-emerald-700', accent: 'border-l-emerald-400' },
  occupied: { label: 'Obsazeno', badge: 'bg-amber-100 text-amber-700', accent: 'border-l-amber-400' },
  toclean: { label: 'K úklidu', badge: 'bg-rose-500 text-white', accent: 'border-l-rose-500' },
}

/** Short 'D.M.' label for a 'YYYY-MM-DD' date (drops the year, no leading zeros). */
export function shortDate(dateStr) {
  if (!dateStr) return ''
  const [, m, d] = dateStr.split('-')
  return `${Number(d)}. ${Number(m)}.`
}
