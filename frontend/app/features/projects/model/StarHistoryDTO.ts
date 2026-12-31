export type StarHistoryGrouping = "DAY" | "WEEK" | "MONTH";

export interface StarHistoryPointDTO {
  from: string;
  to: string;
  added: number;
  total: number;
}

export interface StarHistoryDTO {
  grouping: StarHistoryGrouping;
  recentStars: number;
  firstStarDate: string | null;
  points: StarHistoryPointDTO[];
}
