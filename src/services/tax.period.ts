export interface PeriodRange {
  from: Date;
  to: Date;
}

/** `YYYY`, `YYYY-MM` or `YYYY-Qn` as an inclusive UTC range; null when malformed. */
export function periodRange(period: string): PeriodRange | null {
  const m = /^(\d{4})(?:-(0[1-9]|1[0-2])|-Q([1-4]))?$/.exec(period);
  if (!m?.[1]) return null;
  const year = Number(m[1]);
  let startMonth = 0;
  let months = 12;
  if (m[2]) {
    startMonth = Number(m[2]) - 1;
    months = 1;
  } else if (m[3]) {
    startMonth = (Number(m[3]) - 1) * 3;
    months = 3;
  }
  const from = new Date(Date.UTC(year, startMonth, 1));
  from.setUTCFullYear(year);
  const next = new Date(Date.UTC(year, startMonth + months, 1));
  next.setUTCFullYear(year + Math.floor((startMonth + months) / 12));
  return { from, to: new Date(next.getTime() - 1) };
}
