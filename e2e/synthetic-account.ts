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
const userFor = (uid) => ({ uid, email: (uid === "synthetic" ? "reader" : uid) + "@example.test",
  emailVerified: true, providerData: [{providerId: "google.com"}] });
let notify;
const cloudKey = uid => uid === "synthetic" ? "test-cloud" : "test-cloud:" + uid;
const current = uid => JSON.parse(localStorage.getItem(cloudKey(uid)));
function checkUser(uid) {
  if (!uid || uid !== sessionStorage.getItem("signed-in")) {
    sessionStorage.setItem("unexpected-account", String(uid));
    throw Error("Unexpected account");
  }
}
export function observeCloudAccount(listener) {
  notify = listener;
  const uid = sessionStorage.getItem("signed-in");
  queueMicrotask(() => listener(uid ? userFor(uid) : null));
  return () => { notify = undefined; };
}
export async function signInToCloud() {
  const user = userFor(sessionStorage.getItem("next-user") || "synthetic");
  sessionStorage.setItem("signed-in", user.uid);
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
  if (sessionStorage.getItem("fail-cloud-read")) throw {code: "unavailable"};
  const state = current(uid);
  if (sessionStorage.getItem("hold-cloud")) {
    sessionStorage.setItem("cloud-waiting", "yes");
    while (sessionStorage.getItem("hold-cloud")) await new Promise(r => setTimeout(r, 10));
    sessionStorage.removeItem("cloud-waiting");
  }
  return state ? { state, needsMigration: false } : undefined;
}
export async function createCloudStateIfAbsent(uid, state) {
  checkUser(uid);
  if (current(uid)) return false;
  localStorage.setItem(cloudKey(uid), JSON.stringify(state));
  return true;
}
export async function saveCloudState(uid, state) {
  checkUser(uid);
  sessionStorage.setItem("cloud-saves", Number(sessionStorage.getItem("cloud-saves")) + 1);
  if (sessionStorage.getItem("fail-cloud-write")) throw {code: "resource-exhausted"};
  if (sessionStorage.getItem("reject-late") === uid) {
    sessionStorage.setItem("save-waiting", uid);
    while (sessionStorage.getItem("reject-late") === uid) await new Promise(r => setTimeout(r, 10));
    sessionStorage.removeItem("save-waiting");
    throw {code: "permission-denied"};
  }
  if (current(uid)?.revision >= state.revision) throw {code: "permission-denied"};
  localStorage.setItem(cloudKey(uid), JSON.stringify(state));
}
`;
