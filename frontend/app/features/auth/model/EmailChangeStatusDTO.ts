export type EmailChangeStatusDTO = {
  pendingEmail: string | null;
  codePending: boolean;
  resendAvailableAt: string | null;
  lockedUntil: string | null;
  resendAfterSeconds: number;
  lockedForSeconds: number;
};
