/**
 * Where the main window reloads after its renderer process died.
 *
 * The poll loop reloads the web app when the renderer crashes, is OOM-killed
 * or is killed by the OS. Reloading the discovered app root lands on Home, so
 * a crash during a long agent run threw the user out of the conversation they
 * were watching while the run carried on in the background. Recovery instead
 * returns to the page the renderer was showing, as long as that page belongs
 * to the same app (same scheme and host as the discovered URL). Anything else
 * (an error page, the crash screen, another origin, an app that moved to a new
 * port) falls back to the app root.
 *
 * Pure: no Electron API, so the policy can be unit-tested directly.
 */
export function resolveRendererRecoveryUrl(appUrl: string, lastLocation: string | null): string {
  if (!lastLocation) return appUrl;
  let app: URL;
  let location: URL;
  try {
    app = new URL(appUrl);
    location = new URL(lastLocation);
  } catch {
    return appUrl;
  }
  // Compare scheme and host rather than `origin`: a custom scheme such as the
  // packaged `openpixo://app/` has the opaque origin "null" for every URL.
  if (location.protocol !== app.protocol || location.host !== app.host || app.host === "") return appUrl;
  return location.href;
}
