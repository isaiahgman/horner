import type { Page } from "@playwright/test";

// Replace only the lazy cloud module in the built app. Playwright blocks service
// workers for these tests, and every request must stay on the local test origin.
// The UI, account transitions, journals and IndexedDB are the production code.
export async function installSyntheticAccount(page: Page, baseURL: string) {
  const origin = new URL(baseURL).origin;
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (!/^\/assets\/cloud-[\w-]+\.js$/.test(url.pathname)) return route.continue();
    await route.fulfill({ contentType: "text/javascript", body: adapter });
  });
}

const adapter = `
const user = { uid: "synthetic", email: "reader@example.test", emailVerified: true,
  providerData: [{providerId: "google.com"}] };
let notify;
const current = () => JSON.parse(localStorage.getItem("test-cloud"));
function checkUser(uid) {
  if (uid !== user.uid || !sessionStorage.getItem("signed-in")) throw Error("Unexpected account");
}
export function observeCloudAccount(listener) {
  notify = listener;
  queueMicrotask(() => listener(sessionStorage.getItem("signed-in") ? user : null));
  return () => { notify = undefined; };
}
export async function signInToCloud() {
  sessionStorage.setItem("signed-in", "yes");
  notify(user);
  return user;
}
export async function signOutOfCloud() {
  sessionStorage.removeItem("signed-in");
  notify(null);
}
export async function waitForCloudWrites() {}
export async function loadCloudState(uid) {
  checkUser(uid);
  const state = current();
  if (sessionStorage.getItem("hold-cloud")) {
    sessionStorage.setItem("cloud-waiting", "yes");
    while (sessionStorage.getItem("hold-cloud")) await new Promise(r => setTimeout(r, 10));
    sessionStorage.removeItem("cloud-waiting");
  }
  return state ? { state, needsMigration: false } : undefined;
}
export async function createCloudStateIfAbsent(uid, state) {
  checkUser(uid);
  if (current()) return false;
  localStorage.setItem("test-cloud", JSON.stringify(state));
  return true;
}
export async function saveCloudState(uid, state) {
  checkUser(uid);
  sessionStorage.setItem("cloud-saves", Number(sessionStorage.getItem("cloud-saves")) + 1);
  if (current()?.revision >= state.revision) throw {code: "permission-denied"};
  localStorage.setItem("test-cloud", JSON.stringify(state));
}
`;
