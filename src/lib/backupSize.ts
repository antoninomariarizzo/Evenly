export const maxBackupBytes = 1_500_000;
export function checkBackupSize(size: number) {
  if (size > maxBackupBytes)
    throw new Error("Backup exceeds the 1.5 MB limit.");
}
