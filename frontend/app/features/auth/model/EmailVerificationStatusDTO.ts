export interface EmailVerificationStatusDTO {
  emailVerified: boolean;
  codePending: boolean;
  resendAvailableAt: string | null;
  lockedUntil: string | null;
  resendAfterSeconds: number;
  lockedForSeconds: number;
}
