export function registerOfflineShell() {
  if (typeof navigator !== "undefined" && "serviceWorker" in navigator)
    void navigator.serviceWorker.register("/sw.js").catch(() => {});
}
export function requestBackgroundSync() {
  if (typeof navigator !== "undefined" && "serviceWorker" in navigator)
    void navigator.serviceWorker.ready
      .then((r) =>
        (
          r as ServiceWorkerRegistration & {
            sync?: { register: (tag: string) => Promise<void> };
          }
        ).sync?.register("evenly-outbox"),
      )
      .catch(() => {});
}
