import { MYBK_DKMH_URL, ext } from "./lib/browser-api.js";
import { MyBKApiClient } from "./lib/mybk-api.js";
import { createDefaultSamplePlan } from "./lib/planner.js";

const permBox = document.getElementById("permBox");
const btnGrantPerm = document.getElementById("btnGrantPerm");
const sessionDot = document.getElementById("sessionDot");
const sessionText = document.getElementById("sessionText");
const planSummary = document.getElementById("planSummary");
const btnOpenDashboard = document.getElementById("btnOpenDashboard");
const btnOpenMyBK = document.getElementById("btnOpenMyBK");

const api = new MyBKApiClient();

async function refreshStatus() {
  const hasPerm = await ext.hasHostPermission();
  if (!hasPerm) {
    permBox.classList.remove("hidden");
    sessionDot.className = "dot err";
    sessionText.textContent = "Chưa cấp quyền kết nối MyBK";
    return;
  }
  permBox.classList.add("hidden");

  sessionDot.className = "dot checking";
  sessionText.textContent = "Đang kiểm tra phiên MyBK...";
  try {
    await api.checkSession();
    sessionDot.className = "dot ok";
    sessionText.textContent = "Đã đăng nhập MyBK (sẵn sàng)";
  } catch {
    const hasCookie = await ext.hasMyBKSessionCookie();
    sessionDot.className = "dot err";
    sessionText.textContent = hasCookie
      ? "Phiên MyBK đã hết hạn — hãy tải lại trang MyBK"
      : "Chưa đăng nhập MyBK";
  }
}

async function loadPlanSummary() {
  const stored = await ext.storageGet({ planConfig: null });
  const plan = stored.planConfig || createDefaultSamplePlan();
  const total = (plan.courses || []).length;
  const enabled = (plan.courses || []).filter((c) => c.enabled !== false).length;
  planSummary.textContent = `Kế hoạch hiện tại: ${enabled}/${total} môn đang bật canh slot.`;
}

btnGrantPerm.addEventListener("click", async () => {
  await ext.requestHostPermission();
  await refreshStatus();
});

btnOpenDashboard.addEventListener("click", async () => {
  try {
    await ext.openDashboard();
    window.close();
  } catch (err) {
    planSummary.textContent = `Lỗi mở bảng điều khiển: ${err.message}`;
  }
});

btnOpenMyBK.addEventListener("click", async () => {
  try {
    await ext.openOrFocusTab(MYBK_DKMH_URL);
    window.close();
  } catch (err) {
    planSummary.textContent = `Lỗi mở trang MyBK: ${err.message}`;
  }
});

refreshStatus();
loadPlanSummary();
