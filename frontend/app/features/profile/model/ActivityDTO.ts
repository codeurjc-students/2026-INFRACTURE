export interface ActivityDayDTO {
  // A calendar day of the asked time zone, such as "2026-12-22".
  date: string;
  projects: number;
  scenarios: number;
  runs: number;
}

export interface ActivityDTO {
  // A Monday.
  from: string;
  to: string;
  // Only the days with something in them.
  days: ActivityDayDTO[];
}
