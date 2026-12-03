export const ANALYSIS_STALE_AFTER_MS = 5 * 60 * 1000;

export function isAnalysisStale(
  status: string,
  heartbeatAt: string | null,
  startedAt: string | null,
  createdAt: string,
): boolean {
  if (status !== "queued" && status !== "running") {
    return false;
  }

  const timestamp = Date.parse(heartbeatAt ?? startedAt ?? createdAt);
  return (
    Number.isFinite(timestamp) &&
    Date.now() - timestamp > ANALYSIS_STALE_AFTER_MS
  );
}
