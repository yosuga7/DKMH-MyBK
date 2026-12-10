/**
 * Content script injected on https://mybk.hcmut.edu.vn/dkmh/*
 * Adds a discreet floating button to open the assistant dashboard and reads live DOM hints.
 */

(() => {
  if (window.__mybkDkmhHelperInjected) return;
  window.__mybkDkmhHelperInjected = true;

  const extApi = globalThis.browser || globalThis.chrome;

  function injectFloatingButton() {
    if (!document.body || document.getElementById("mybk-dkmh-helper-fab")) return;

    const btn = document.createElement("button");
    btn.id = "mybk-dkmh-helper-fab";
    btn.type = "button";
    btn.textContent = "⚡ Trợ lý ĐKMH";
    btn.title = "Mở bảng điều khiển Soạn lịch & Tự động canh slot";
    Object.assign(btn.style, {
      position: "fixed",
      right: "18px",
      bottom: "18px",
      zIndex: "2147483647",
      padding: "10px 16px",
      borderRadius: "999px",
      border: "1px solid rgba(56, 189, 248, 0.7)",
      background: "linear-gradient(135deg, #0284c7, #0f172a)",
      color: "#ffffff",
      fontFamily: "system-ui, -apple-system, sans-serif",
      fontSize: "13px",
      fontWeight: "600",
      boxShadow: "0 8px 20px rgba(2, 132, 199, 0.35)",
      cursor: "pointer",
    });

    btn.addEventListener("click", () => {
      try {
        extApi.runtime.sendMessage({ type: "OPEN_DASHBOARD" });
      } catch {
        // Ignore if extension context reloaded
      }
    });

    document.body.appendChild(btn);
  }

  function readPageState() {
    const activeDotEl = document.querySelector("#hdDotDKId, input[name='hdDotDKId']");
    const activeDotId = activeDotEl ? String(activeDotEl.value || "").trim() : "";

    const semesters = [];
    const seenHk = new Set();
    for (const tr of document.querySelectorAll("tr[onclick*='ketQuaDangKyView']")) {
      const onclick = tr.getAttribute("onclick") || "";
      const m = /ketQuaDangKyView\s*\(\s*['"]?(\d+)['"]?/i.exec(onclick);
      if (!m || seenHk.has(m[1])) continue;
      seenHk.add(m[1]);
      const cells = [...tr.querySelectorAll("td")].map((td) =>
        String(td.textContent || "").replace(/\s+/g, " ").trim()
      );
      const code = cells[1] || "";
      const title = cells[2] || tr.textContent.trim();
      semesters.push({
        hocKyId: m[1],
        label: code ? `[${code}] ${title}` : title,
        selected: false,
      });
    }

    if (semesters.length === 0) {
      const selects = [...document.querySelectorAll("select")];
      const hkSelect =
        selects.find((s) =>
          /hocky|hoc_ky|getdanhsachdotdk/i.test(
            `${s.id} ${s.name} ${s.getAttribute("onchange") || ""}`
          )
        ) || null;

      if (hkSelect) {
        for (const opt of hkSelect.options) {
          if (!opt.value) continue;
          semesters.push({
            hocKyId: String(opt.value).trim(),
            label: String(opt.textContent || opt.value).trim(),
            selected: Boolean(opt.selected),
          });
        }
      }
    }

    return {
      ok: true,
      url: location.href,
      activeDotId,
      semesters,
    };
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", injectFloatingButton);
  } else {
    injectFloatingButton();
  }

  extApi.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg && msg.type === "READ_PAGE_STATE") {
      sendResponse(readPageState());
      return false;
    }
    return false;
  });
})();
