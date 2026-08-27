// Merkur cabin (chatka) roster — fixed list from the paper/Excel sheet
// (`F4 Chatky 3.xlsx`). Cleaning is only tracked for Merkur, and the cabins
// never change, so they live here as a constant rather than in the DB.
// `beds` is the bed count; `outOfService` cabins (e.g. #7) are shown greyed
// and can't take a stay.
export const CABINS = [
  { id: '1', beds: 4 },
  { id: '2', beds: 4 },
  { id: '3', beds: 4 },
  { id: '3.5', beds: 2 },
  { id: '4', beds: 4 },
  { id: '5', beds: 4 },
  { id: '6', beds: 4 },
  { id: '7', outOfService: true },
  { id: '8', beds: 5 },
  { id: '9', beds: 5 },
  { id: '10', beds: 4 },
  { id: '11', beds: 4 },
]

/** Cabins that can take a stay (everything not out of service). */
export const BOOKABLE_CABINS = CABINS.filter((c) => !c.outOfService)
