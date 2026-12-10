/**
 * Cross-browser MV3 background script (service worker on Chrome, event page on Firefox).
 */

const extApi = globalThis.browser || globalThis.chrome;
const isFirefoxBrowser = typeof globalThis.browser !== "undefined";

function callApi(target, method, ...args) {
  if (!target || typeof target[method] !== "function") {
    return Promise.resolve(undefined);
  }
  if (isFirefoxBrowser) {
    try {
      return Promise.resolve(target[method](...args));
    } catch (err) {
      return Promise.reject(err);
    }
  }
  return new Promise((resolve, reject) => {
    try {
      let settled = false;
      const maybe = target[method](...args, (res) => {
        if (settled) return;
        settled = true;
        const err = extApi?.runtime?.lastError;
        if (err) reject(new Error(err.message || String(err)));
        else resolve(res);
      });
      if (maybe && typeof maybe.then === "function") {
        maybe.then(
          (res) => {
            if (!settled) {
              settled = true;
              resolve(res);
            }
          },
          (err) => {
            if (!settled) {
              settled = true;
              reject(err);
            }
          }
        );
      }
    } catch (err) {
      try {
        const res = target[method](...args);
        if (res && typeof res.then === "function") res.then(resolve, reject);
        else resolve(res);
      } catch (inner) {
        reject(inner);
      }
    }
  });
}

async function openOrFocusDashboard() {
  const url = extApi.runtime.getURL("app.html");
  try {
    const tabs = await callApi(extApi.tabs, "query", {});
    if (Array.isArray(tabs)) {
      const tab = tabs.find((t) => t?.url && t.url.startsWith(url));
      if (tab) {
        await callApi(extApi.tabs, "update", tab.id, { active: true });
        if (tab.windowId != null && extApi.windows) {
          await callApi(extApi.windows, "update", tab.windowId, {
            focused: true,
          }).catch(() => {});
        }
        return;
      }
    }
  } catch {
    // Fallback to creating a new tab
  }
  await callApi(extApi.tabs, "create", { url });
}

async function getMyBKPageState() {
  try {
    const tabs = await callApi(extApi.tabs, "query", {});
    const target = Array.isArray(tabs)
      ? tabs.find((t) => t?.url && t.url.startsWith("https://mybk.hcmut.edu.vn/dkmh/"))
      : null;
    if (!target) {
      return { ok: false, reason: "no_tab" };
    }
    const resp = await callApi(extApi.tabs, "sendMessage", target.id, {
      type: "READ_PAGE_STATE",
    });
    return resp || { ok: false };
  } catch (err) {
    return { ok: false, reason: err?.message || "error" };
  }
}

async function setBadge(msg) {
  if (extApi.action?.setBadgeText) {
    await callApi(extApi.action, "setBadgeText", { text: String(msg.text || "") });
  }
  if (msg.color && extApi.action?.setBadgeBackgroundColor) {
    await callApi(extApi.action, "setBadgeBackgroundColor", {
      color: String(msg.color),
    });
  }
  return { ok: true };
}

extApi.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || !msg.type) return false;

  if (msg.type === "OPEN_DASHBOARD") {
    const promise = openOrFocusDashboard()
      .then(() => ({ ok: true }))
      .catch((err) => ({ ok: false, error: err.message }));
    if (isFirefoxBrowser) return promise;
    promise.then(sendResponse);
    return true;
  }

  if (msg.type === "SET_BADGE") {
    const promise = setBadge(msg).catch((err) => ({
      ok: false,
      error: err.message,
    }));
    if (isFirefoxBrowser) return promise;
    promise.then(sendResponse);
    return true;
  }

  if (msg.type === "GET_MYBK_PAGE_STATE") {
    const promise = getMyBKPageState().catch(() => ({ ok: false }));
    if (isFirefoxBrowser) return promise;
    promise.then(sendResponse);
    return true;
  }

  return false;
});

extApi.runtime.onConnect.addListener((port) => {
  if (port.name !== "watcher-keepalive") return;
  port.onMessage.addListener((msg) => {
    if (msg?.type === "PING") {
      try {
        port.postMessage({ type: "PONG", ts: Date.now() });
      } catch {
        // Port closed
      }
    }
  });
});
