/**
 * Unified Chrome & Firefox MV3 browser API wrapper.
 */

function getApi() {
  return globalThis.browser || globalThis.chrome;
}

function hasBrowserNamespace() {
  return typeof globalThis.browser !== "undefined";
}

function callApi(target, method, ...args) {
  if (!target || typeof target[method] !== "function") {
    return Promise.resolve(undefined);
  }
  if (hasBrowserNamespace()) {
    try {
      return Promise.resolve(target[method](...args));
    } catch (err) {
      return Promise.reject(err);
    }
  }
  return new Promise((resolve, reject) => {
    try {
      let settled = false;
      const maybePromise = target[method](...args, (result) => {
        if (settled) return;
        settled = true;
        const err = getApi()?.runtime?.lastError;
        if (err) reject(new Error(err.message || String(err)));
        else resolve(result);
      });
      if (maybePromise && typeof maybePromise.then === "function") {
        maybePromise.then(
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
      } catch (innerErr) {
        reject(innerErr);
      }
    }
  });
}

export const MYBK_ORIGIN_PATTERN = "https://mybk.hcmut.edu.vn/*";
export const TELEGRAM_ORIGIN_PATTERN = "https://api.telegram.org/*";
export const GOOGLE_CALENDAR_ORIGIN_PATTERN = "https://www.googleapis.com/*";
export const MYBK_DKMH_URL = "https://mybk.hcmut.edu.vn/dkmh/dangKyMonHocForm.action";

export const ext = {
  getUrl(path) {
    const api = getApi();
    return api?.runtime?.getURL ? api.runtime.getURL(path) : path;
  },

  async storageGet(defaults) {
    const api = getApi();
    if (!api?.storage?.local) return { ...defaults };
    try {
      const data = await callApi(api.storage.local, "get", defaults);
      return { ...defaults, ...(data || {}) };
    } catch {
      return { ...defaults };
    }
  },

  async storageSet(items) {
    const api = getApi();
    if (!api?.storage?.local) return;
    await callApi(api.storage.local, "set", items);
  },

  async hasHostPermission(origin = MYBK_ORIGIN_PATTERN) {
    const api = getApi();
    if (!api?.permissions) return true;
    try {
      return Boolean(
        await callApi(api.permissions, "contains", { origins: [origin] })
      );
    } catch {
      return true;
    }
  },

  async requestHostPermission(origin = MYBK_ORIGIN_PATTERN) {
    const api = getApi();
    if (!api?.permissions) return true;
    try {
      return Boolean(
        await callApi(api.permissions, "request", { origins: [origin] })
      );
    } catch {
      return false;
    }
  },

  async requestTelegramPermission() {
    return this.requestHostPermission(TELEGRAM_ORIGIN_PATTERN);
  },

  async requestGoogleCalendarPermission() {
    return this.requestHostPermission(GOOGLE_CALENDAR_ORIGIN_PATTERN);
  },

  getOAuthRedirectUrl() {
    const api = getApi();
    if (!api?.identity?.getRedirectURL) return "";
    return api.identity.getRedirectURL("oauth2");
  },

  async launchWebAuthFlow(authUrl, expectedRedirectUri = "") {
    const api = getApi();
    const redirectBase = (expectedRedirectUri || this.getOAuthRedirectUrl()).split(
      /[?#]/
    )[0];
    if (!redirectBase) {
      throw new Error("Không xác định được Redirect URI cho trình duyệt này.");
    }
    if (!api?.tabs) {
      throw new Error("Thiếu quyền tabs để mở cửa sổ đăng nhập Google.");
    }

    let authTabId = null;
    if (api.windows?.create) {
      try {
        const win = await callApi(api.windows, "create", {
          url: authUrl,
          type: "popup",
          width: 520,
          height: 680,
        });
        authTabId = win?.tabs?.[0]?.id ?? null;
      } catch {
        // Fallback to regular tab below
      }
    }
    if (authTabId == null) {
      const tab = await callApi(api.tabs, "create", { url: authUrl });
      authTabId = tab?.id ?? null;
    }
    if (authTabId == null) {
      throw new Error("Không mở được cửa sổ đăng nhập Google.");
    }

    return new Promise((resolve, reject) => {
      let settled = false;
      let pollTimer = null;
      let timeoutTimer = null;
      let bareMatchTimer = null;

      function cleanup() {
        if (pollTimer) clearInterval(pollTimer);
        if (timeoutTimer) clearTimeout(timeoutTimer);
        if (bareMatchTimer) clearTimeout(bareMatchTimer);
        try {
          api.tabs.onUpdated?.removeListener(onUpdated);
        } catch {
          // ignore
        }
        try {
          api.tabs.onRemoved?.removeListener(onRemoved);
        } catch {
          // ignore
        }
      }

      function finishSuccess(finalUrl) {
        if (settled) return;
        settled = true;
        cleanup();
        callApi(api.tabs, "remove", authTabId).catch(() => {});
        resolve(finalUrl);
      }

      function finishError(err) {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      }

      function checkCandidateUrl(candidateUrl) {
        if (!candidateUrl || !candidateUrl.startsWith(redirectBase)) return;
        if (
          candidateUrl.includes("access_token=") ||
          candidateUrl.includes("error=") ||
          candidateUrl.includes("code=")
        ) {
          finishSuccess(candidateUrl);
          return;
        }
        if (!bareMatchTimer) {
          bareMatchTimer = setTimeout(() => finishSuccess(candidateUrl), 500);
        }
      }

      function onUpdated(tabId, changeInfo, tab) {
        if (tabId !== authTabId) return;
        checkCandidateUrl(changeInfo?.url || tab?.url || "");
      }

      function onRemoved(tabId) {
        if (tabId !== authTabId) return;
        finishError(new Error("Bạn đã đóng cửa sổ đăng nhập Google."));
      }

      api.tabs.onUpdated?.addListener(onUpdated);
      api.tabs.onRemoved?.addListener(onRemoved);

      const pollOnce = () => {
        if (settled) return;
        callApi(api.tabs, "get", authTabId)
          .then((tab) => {
            if (tab?.url) checkCandidateUrl(tab.url);
          })
          .catch(() => {});
      };

      pollOnce();
      pollTimer = setInterval(pollOnce, 400);
      timeoutTimer = setTimeout(() => {
        callApi(api.tabs, "remove", authTabId).catch(() => {});
        finishError(new Error("Quá thời gian chờ đăng nhập Google."));
      }, 300000);
    });
  },

  async hasMyBKSessionCookie() {
    const api = getApi();
    if (!api?.cookies) return false;
    try {
      const list = await callApi(api.cookies, "getAll", {
        domain: "mybk.hcmut.edu.vn",
      });
      if (!Array.isArray(list) || list.length === 0) return false;
      return list.some(
        (c) => /jsessionid/i.test(c.name) || Boolean(c.value)
      );
    } catch {
      return false;
    }
  },

  async notify(title, message) {
    const api = getApi();
    if (!api?.notifications) return;
    try {
      await callApi(api.notifications, "create", {
        type: "basic",
        iconUrl: this.getUrl("icons/icon128.png"),
        title,
        message,
      });
    } catch {
      // Ignore notification errors (e.g. OS-level muted permissions)
    }
  },

  async openOrFocusTab(url) {
    const api = getApi();
    const base = url.split("#")[0];
    if (!api?.tabs) {
      if (typeof globalThis.open === "function") {
        globalThis.open(url, "_blank");
      }
      return;
    }
    try {
      const tabs = await callApi(api.tabs, "query", {});
      if (Array.isArray(tabs)) {
        const target = tabs.find((t) => t?.url && t.url.startsWith(base));
        if (target) {
          await callApi(api.tabs, "update", target.id, { active: true });
          if (target.windowId != null && api.windows) {
            await callApi(api.windows, "update", target.windowId, {
              focused: true,
            }).catch(() => {});
          }
          return;
        }
      }
    } catch {
      // Fall through to creating a new tab
    }
    try {
      await callApi(api.tabs, "create", { url });
    } catch (err) {
      if (typeof globalThis.open === "function") {
        globalThis.open(url, "_blank");
      } else {
        throw err;
      }
    }
  },

  async openDashboard() {
    const api = getApi();
    if (api?.tabs) {
      await this.openOrFocusTab(this.getUrl("app.html"));
      return;
    }
    const resp = await callApi(api?.runtime, "sendMessage", {
      type: "OPEN_DASHBOARD",
    });
    if (!resp || resp.ok === false) {
      throw new Error(resp?.error || "Không thể mở Bảng điều khiển.");
    }
  },

  async setBadge(text, color = "#0284c7") {
    const api = getApi();
    try {
      await callApi(api?.runtime, "sendMessage", {
        type: "SET_BADGE",
        text,
        color,
      });
    } catch {
      // Non-critical
    }
  },

  connectKeepalive(name = "watcher-keepalive") {
    const api = getApi();
    if (!api?.runtime?.connect) return null;
    try {
      return api.runtime.connect({ name });
    } catch {
      return null;
    }
  },

  async sendTelegram(botToken, chatId, text) {
    if (!botToken || !chatId) return false;
    try {
      const resp = await fetch(
        `https://api.telegram.org/bot${encodeURIComponent(botToken.trim())}/sendMessage`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ chat_id: chatId.trim(), text }),
        }
      );
      return resp.ok;
    } catch {
      return false;
    }
  },

  playChime(kind = "success") {
    try {
      const AudioCtx = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const now = ctx.currentTime;
      const notes = kind === "alert" ? [440, 330, 440] : [587.33, 880];
      notes.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = kind === "alert" ? "triangle" : "sine";
        osc.frequency.setValueAtTime(freq, now + idx * 0.14);
        gain.gain.setValueAtTime(0.08, now + idx * 0.14);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.14 + 0.18);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.14);
        osc.stop(now + idx * 0.14 + 0.19);
      });
    } catch {
      // Ignore if audio context is unavailable
    }
  },
};
