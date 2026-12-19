"use strict";

const APP_VERSION = "5.0.0";
const STORAGE_KEY = "fit-log-v1";
const REWARDS_KEY = "fit-log-rewards-v1";
const ACHIEVEMENTS_KEY = "fit-log-achievements-v1";
const LAST_BACKUP_KEY = "fit-log-last-backup-v1";
const SETTINGS_KEY = "fit-log-settings-v1";

const TYPES = ["gym", "pilates", "stretch", "cardio", "other"];
const TYPE_LABELS = {
  gym: "ジム",
  pilates: "ピラティス",
  stretch: "ストレッチ",
  cardio: "有酸素",
  other: "その他",
};
const WEEKDAY_LABELS = ["日", "月", "火", "水", "木", "金", "土"];
const DAY_MS = 24 * 60 * 60 * 1000;
const BACKUP_INTERVAL_DAYS = 30;
const DEFAULT_SETTINGS = {
  weekStart: 0, // 0 = 日曜, 1 = 月曜
  theme: "auto",
  quickTypes: ["gym", "pilates"],
  installHintDismissed: false,
};

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => Array.from(document.querySelectorAll(selector));

const state = {
  logs: [],
  rewards: [],
  achievements: [],
  settings: { ...DEFAULT_SETTINGS },
  calendarDate: firstOfMonth(new Date()),
  selectedDate: null,
  currentView: "logView",
  deferredInstallPrompt: null,
  pendingCelebrations: [],
  modalStack: [],
};

// ====== 小さな道具 ======

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[ch]);
}

function uuid() {
  if (window.crypto && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function formatDate(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function isValidDateString(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const date = new Date(y, m - 1, d);
  return date.getFullYear() === y && date.getMonth() === m - 1 && date.getDate() === d;
}

function parseLocalDate(value) {
  const [y, m, d] = value.split("-").map(Number);
  return new Date(y, m - 1, d);
}

function firstOfMonth(date) {
  return new Date(date.getFullYear(), date.getMonth(), 1);
}

// 月の加減算は必ず1日を基準にする（31日から翌月へ進めると月が飛ぶのを防ぐ）
function addMonths(date, delta) {
  return new Date(date.getFullYear(), date.getMonth() + delta, 1);
}

function addDays(value, delta) {
  const d = parseLocalDate(value);
  d.setDate(d.getDate() + delta);
  return formatDate(d);
}

function monthKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function dayDiff(a, b) {
  return Math.round((parseLocalDate(a) - parseLocalDate(b)) / DAY_MS);
}

// 例: "12/19(土)"、withYear で "2026/12/19(土)"
function formatDisplayDate(value, { withYear = false } = {}) {
  if (!isValidDateString(value)) return value;
  const d = parseLocalDate(value);
  const md = `${d.getMonth() + 1}/${d.getDate()}`;
  const prefix = withYear ? `${d.getFullYear()}/` : "";
  return `${prefix}${md}(${WEEKDAY_LABELS[d.getDay()]})`;
}

function relativeDayLabel(value) {
  const diff = dayDiff(formatDate(new Date()), value);
  if (diff === 0) return "今日";
  if (diff === 1) return "昨日";
  return "";
}

function weekStartKey(dateValue) {
  const d = typeof dateValue === "string" ? parseLocalDate(dateValue) : new Date(dateValue);
  const local = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const offset = (local.getDay() - state.settings.weekStart + 7) % 7;
  local.setDate(local.getDate() - offset);
  return formatDate(local);
}

function formatMinutes(total) {
  if (!total) return "0分";
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (!h) return `${m}分`;
  return m ? `${h}時間${m}分` : `${h}時間`;
}

function targetTypeLabel(targetType) {
  return targetType === "any" ? "トレーニング" : TYPE_LABELS[targetType] || "トレーニング";
}

function clampInt(value, min, max) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n) || n < min) return null;
  return Math.min(max, n);
}

function cleanString(value, maxLength) {
  return typeof value === "string" ? value.slice(0, maxLength) : "";
}

function cleanIso(value, fallback = new Date().toISOString()) {
  return typeof value === "string" && !Number.isNaN(Date.parse(value)) ? value : fallback;
}

function cleanId(value) {
  return typeof value === "string" && value && value.length <= 80 ? value : uuid();
}

// ====== データの正規化（読み込み時・インポート時に必ず通す） ======

function normalizeLog(item) {
  if (!item || typeof item !== "object" || !isValidDateString(item.date)) return null;
  const now = new Date().toISOString();
  return {
    id: cleanId(item.id),
    date: item.date,
    type: TYPES.includes(item.type) ? item.type : "other",
    title: cleanString(item.title, 40),
    duration: clampInt(item.duration, 1, 600),
    intensity: (() => {
      const n = clampInt(item.intensity, 1, 5);
      return n && n <= 5 ? n : null;
    })(),
    memo: cleanString(item.memo, 500),
    createdAt: cleanIso(item.createdAt, now),
    updatedAt: cleanIso(item.updatedAt, now),
  };
}

function normalizeReward(item) {
  if (!item || typeof item !== "object") return null;
  const name = cleanString(item.name, 60).trim();
  const condition = item.condition || {};
  const targetCount = clampInt(condition.targetCount, 1, 14);
  if (!name || !targetCount) return null;
  return {
    id: cleanId(item.id),
    name,
    condition: {
      type: "weekly_count",
      targetType: condition.targetType === "any" || TYPES.includes(condition.targetType) ? condition.targetType : "any",
      targetCount,
    },
    active: item.active !== false,
    createdAt: cleanIso(item.createdAt),
  };
}

function normalizeAchievement(item) {
  if (!item || typeof item !== "object") return null;
  if (typeof item.rewardId !== "string" || !item.rewardId || !isValidDateString(item.weekStart)) return null;
  const snap = item.rewardSnapshot || {};
  return {
    id: cleanId(item.id),
    rewardId: item.rewardId,
    weekStart: item.weekStart,
    achievedAt: cleanIso(item.achievedAt),
    claimed: item.claimed === true,
    claimedAt: item.claimed === true ? cleanIso(item.claimedAt) : null,
    rewardSnapshot: {
      name: cleanString(snap.name, 60) || "ご褒美",
      targetCount: clampInt(snap.targetCount, 1, 14) || 1,
      targetType: snap.targetType === "any" || TYPES.includes(snap.targetType) ? snap.targetType : "any",
    },
  };
}

function normalizeSettings(item) {
  const s = item && typeof item === "object" ? item : {};
  const quickTypes = Array.isArray(s.quickTypes) ? s.quickTypes.filter((t) => TYPES.includes(t)) : [];
  return {
    weekStart: s.weekStart === 1 ? 1 : 0,
    theme: ["auto", "light", "dark"].includes(s.theme) ? s.theme : "auto",
    quickTypes: quickTypes.length ? [...new Set(quickTypes)] : [...DEFAULT_SETTINGS.quickTypes],
    installHintDismissed: s.installHintDismissed === true,
  };
}

function normalizeList(list, normalizer) {
  if (!Array.isArray(list)) return [];
  return list.map(normalizer).filter(Boolean);
}

// ====== 保存と読み込み ======

function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    showToast("保存に失敗しました。端末の空き容量を確認してください");
    return false;
  }
}

function loadAll() {
  state.logs = normalizeList(readJson(STORAGE_KEY, []), normalizeLog);
  state.rewards = normalizeList(readJson(REWARDS_KEY, []), normalizeReward);
  state.achievements = normalizeList(readJson(ACHIEVEMENTS_KEY, []), normalizeAchievement);
  state.settings = normalizeSettings(readJson(SETTINGS_KEY, {}));
}

const saveLogs = () => writeJson(STORAGE_KEY, state.logs);
const saveRewards = () => writeJson(REWARDS_KEY, state.rewards);
const saveAchievements = () => writeJson(ACHIEVEMENTS_KEY, state.achievements);
const saveSettings = () => writeJson(SETTINGS_KEY, state.settings);

// ブラウザの容量整理でデータが消されないよう、永続化を頼む
async function requestPersistentStorage() {
  if (!navigator.storage || !navigator.storage.persist) return;
  try {
    const already = await navigator.storage.persisted();
    if (!already) await navigator.storage.persist();
  } catch {
    // 非対応・拒否でも動作は続ける
  }
  updatePersistStatus();
}

async function updatePersistStatus() {
  const el = $("#persistStatus");
  if (!el || !navigator.storage || !navigator.storage.persisted) return;
  try {
    const persisted = await navigator.storage.persisted();
    el.textContent = persisted ? "データ保護：有効" : "データ保護：未設定（空き容量不足時に消える可能性）";
    el.className = `status-pill ${persisted ? "ok" : "warn"}`;
  } catch {
    el.classList.add("hidden");
  }
}

// ====== トースト（「元に戻す」などの操作付き） ======

function showToast(message, { action = null, duration = 2600 } = {}) {
  const toast = $("#toast");
  const actionButton = $("#toastAction");
  $("#toastMessage").textContent = message;
  if (action) {
    actionButton.textContent = action.label;
    actionButton.onclick = () => {
      hideToast();
      action.handler();
    };
    actionButton.classList.remove("hidden");
  } else {
    actionButton.onclick = null;
    actionButton.classList.add("hidden");
  }
  toast.classList.add("show");
  window.clearTimeout(showToast.timer);
  if (duration > 0) {
    showToast.timer = window.setTimeout(hideToast, action ? Math.max(duration, 5000) : duration);
  }
}

function hideToast() {
  $("#toast").classList.remove("show");
}

// ====== テーマ ======

function resolveTheme() {
  if (state.settings.theme !== "auto") return state.settings.theme;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function applyTheme() {
  const theme = resolveTheme();
  document.documentElement.setAttribute("data-theme", theme);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", theme === "dark" ? "#1b161c" : "#fbf6f3");
}

// ====== 画面切替 ======

function switchView(viewId, { focus = false, scroll = true } = {}) {
  state.currentView = viewId;
  document.body.dataset.view = viewId;
  $$(".view").forEach((view) => view.classList.toggle("active", view.id === viewId));
  $$(".tab").forEach((tab) => {
    const active = tab.dataset.view === viewId;
    tab.classList.toggle("active", active);
    tab.setAttribute("aria-selected", String(active));
    tab.tabIndex = active ? 0 : -1;
  });
  if (scroll) window.scrollTo({ top: 0 });
  if (focus) $(`#${viewId}`).focus({ preventScroll: true });
}

function handleTabKeydown(event) {
  const tabs = $$(".tab");
  const index = tabs.indexOf(event.currentTarget);
  let next = null;
  if (event.key === "ArrowRight") next = (index + 1) % tabs.length;
  if (event.key === "ArrowLeft") next = (index - 1 + tabs.length) % tabs.length;
  if (event.key === "Home") next = 0;
  if (event.key === "End") next = tabs.length - 1;
  if (next === null) return;
  event.preventDefault();
  tabs[next].focus();
  switchView(tabs[next].dataset.view);
}

// ====== モーダル（フォーカス管理・Escで閉じる） ======

function focusableIn(el) {
  return Array.from(el.querySelectorAll(
    'button:not([disabled]), [href], input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
  )).filter((node) => node.offsetParent !== null);
}

function openModal(el, { initialFocus = null, onDismiss } = {}) {
  state.modalStack.push({ el, onDismiss, returnFocus: document.activeElement });
  el.classList.remove("hidden");
  $("#appShell").inert = true;
  $("#tabbar").inert = true;
  window.setTimeout(() => (initialFocus || focusableIn(el)[0])?.focus(), 50);
}

function closeModal(el) {
  const index = state.modalStack.findIndex((entry) => entry.el === el);
  if (index === -1) return;
  const [entry] = state.modalStack.splice(index, 1);
  el.classList.add("hidden");
  if (!state.modalStack.length) {
    $("#appShell").inert = false;
    $("#tabbar").inert = false;
  }
  if (entry.returnFocus && document.contains(entry.returnFocus)) entry.returnFocus.focus({ preventScroll: true });
}

function handleModalKeydown(event) {
  const top = state.modalStack[state.modalStack.length - 1];
  if (!top) return;
  if (event.key === "Escape") {
    event.preventDefault();
    top.onDismiss?.();
    return;
  }
  if (event.key !== "Tab") return;
  const items = focusableIn(top.el);
  if (!items.length) return;
  const first = items[0];
  const last = items[items.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

// ====== 集計 ======

function sortLogs(logs = state.logs) {
  return [...logs].sort((a, b) => {
    if (a.date !== b.date) return b.date.localeCompare(a.date);
    return (b.createdAt || "").localeCompare(a.createdAt || "");
  });
}

function logsInMonth(date) {
  const key = monthKey(date);
  return state.logs.filter((log) => log.date.slice(0, 7) === key);
}

function calculateWeeklyStreak() {
  if (!state.logs.length) return 0;
  const weeks = new Set(state.logs.map((log) => weekStartKey(log.date)));
  let cursor = weekStartKey(new Date());
  // 今週まだ行っていないだけで継続が0に落ちないよう、今週に記録がなければ先週から数える
  if (!weeks.has(cursor)) cursor = addDays(cursor, -7);
  let streak = 0;
  while (weeks.has(cursor)) {
    streak += 1;
    cursor = addDays(cursor, -7);
  }
  return streak;
}

function countLogsInWeek(weekStart, targetType) {
  const end = addDays(weekStart, 7);
  return state.logs.filter((log) => (
    log.date >= weekStart && log.date < end && (targetType === "any" || log.type === targetType)
  )).length;
}

// ====== 描画 ======

function renderSummary() {
  const logs = logsInMonth(new Date());
  $("#monthCount").textContent = logs.length;
  $("#gymCount").textContent = logs.filter((log) => log.type === "gym").length;
  $("#pilatesCount").textContent = logs.filter((log) => log.type === "pilates").length;
  $("#streakCount").textContent = calculateWeeklyStreak();
}

function renderQuickButtons() {
  const grid = $("#quickGrid");
  grid.innerHTML = "";
  // 1行 = 1種別（左が今日、右が昨日）。種別が増えても文字が潰れない
  state.settings.quickTypes.forEach((type) => {
    [0, -1].forEach((offset) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = `quick-button type-${type}${offset ? " soft" : ""}`;
      button.innerHTML = `<span class="quick-day">${offset ? "昨日" : "今日"}</span><span class="quick-type">${escapeHtml(TYPE_LABELS[type])}</span>`;
      button.setAttribute("aria-label", `${offset ? "昨日" : "今日"}の${TYPE_LABELS[type]}を記録`);
      button.addEventListener("click", () => quickSave(type, offset));
      grid.appendChild(button);
    });
  });
}

function typeBadge(type) {
  const label = TYPE_LABELS[type] || TYPE_LABELS.other;
  return `<span class="badge type-${escapeHtml(TYPES.includes(type) ? type : "other")}"><span class="badge-dot" aria-hidden="true"></span>${escapeHtml(label)}</span>`;
}

function renderLogCard(log, { showYear = true } = {}) {
  const title = log.title.trim() || TYPE_LABELS[log.type];
  const meta = [];
  if (log.duration) meta.push(`${log.duration}分`);
  if (log.intensity) meta.push(`強度 ${log.intensity}/5`);
  const relative = relativeDayLabel(log.date);

  const card = document.createElement("article");
  card.className = "log-card";
  card.innerHTML = `
    <div class="log-top">
      <div>
        <div class="log-date">${escapeHtml(formatDisplayDate(log.date, { withYear: showYear }))}${relative ? `<span class="relative">${relative}</span>` : ""}</div>
        <div class="log-title">${escapeHtml(title)}</div>
      </div>
      ${typeBadge(log.type)}
    </div>
    ${meta.length ? `<div class="log-meta">${meta.map((item) => `<span>${escapeHtml(item)}</span>`).join("")}</div>` : ""}
    ${log.memo ? `<p class="log-memo">${escapeHtml(log.memo)}</p>` : ""}
    <div class="log-actions">
      <button class="mini-button edit" type="button">編集</button>
      <button class="mini-button delete" type="button">削除</button>
    </div>
  `;
  const dateLabel = formatDisplayDate(log.date, { withYear: true });
  card.querySelector(".edit").setAttribute("aria-label", `${dateLabel}の${title}を編集`);
  card.querySelector(".delete").setAttribute("aria-label", `${dateLabel}の${title}を削除`);
  card.querySelector(".edit").addEventListener("click", () => editLog(log.id));
  card.querySelector(".delete").addEventListener("click", () => deleteLog(log.id));
  return card;
}

function emptyState(html) {
  const div = document.createElement("div");
  div.className = "empty-state";
  div.innerHTML = html;
  return div;
}

function renderHistory() {
  const list = $("#historyList");
  const filter = $("#historyFilter").value;
  const query = $("#historySearch").value.trim().toLowerCase();
  list.innerHTML = "";

  if (!state.logs.length) {
    list.appendChild(emptyState("まだ記録がありません。<br>まずは「記録」タブから1件保存してください。"));
    $("#historyLead").textContent = "新しい順。編集・削除できます。";
    return;
  }

  const logs = sortLogs(state.logs.filter((log) => {
    if (filter !== "all" && log.type !== filter) return false;
    if (!query) return true;
    return `${log.title} ${log.memo} ${TYPE_LABELS[log.type]}`.toLowerCase().includes(query);
  }));

  $("#historyLead").textContent = filter === "all" && !query
    ? `全${state.logs.length}件。新しい順に表示しています。`
    : `${logs.length}件見つかりました。`;

  if (!logs.length) {
    list.appendChild(emptyState("条件に合う記録がありません。"));
    return;
  }

  const groups = new Map();
  logs.forEach((log) => {
    const key = log.date.slice(0, 7);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(log);
  });

  groups.forEach((items, key) => {
    const [y, m] = key.split("-").map(Number);
    const section = document.createElement("section");
    section.className = "history-group";
    section.innerHTML = `<h3 class="group-heading"><span>${y}年${m}月</span><span class="group-count">${items.length}回</span></h3>`;
    const inner = document.createElement("div");
    inner.className = "log-list";
    items.forEach((log) => inner.appendChild(renderLogCard(log, { showYear: false })));
    section.appendChild(inner);
    list.appendChild(section);
  });
}

function renderSelectedDateLogs() {
  const container = $("#selectedDateLogs");
  const title = $("#selectedDateTitle");
  const addButton = $("#addForSelectedDate");
  container.innerHTML = "";
  $("#clearSelectedDate").classList.toggle("hidden", !state.selectedDate);
  addButton.classList.toggle("hidden", !state.selectedDate);

  if (!state.selectedDate) {
    title.textContent = "選択日の記録";
    container.appendChild(emptyState("カレンダーの日付を選ぶと、その日の記録が表示されます。"));
    return;
  }
  title.textContent = `${formatDisplayDate(state.selectedDate, { withYear: true })} の記録`;
  const logs = sortLogs(state.logs.filter((log) => log.date === state.selectedDate));
  if (!logs.length) {
    container.appendChild(emptyState("この日の記録はありません。"));
    return;
  }
  logs.forEach((log) => container.appendChild(renderLogCard(log)));
}

function renderCalendar() {
  const grid = $("#calendarGrid");
  grid.innerHTML = "";

  const year = state.calendarDate.getFullYear();
  const month = state.calendarDate.getMonth();
  $("#calendarTitle").textContent = `${year}年 ${month + 1}月`;
  $("#thisMonthButton").classList.toggle("hidden", monthKey(state.calendarDate) === monthKey(new Date()));

  const weekStart = state.settings.weekStart;
  const weekdayOrder = Array.from({ length: 7 }, (_, i) => (weekStart + i) % 7);
  $("#calendarWeekdays").innerHTML = weekdayOrder
    .map((day) => `<span class="${day === 0 ? "sun" : day === 6 ? "sat" : ""}">${WEEKDAY_LABELS[day]}</span>`)
    .join("");

  const first = new Date(year, month, 1);
  const lead = (first.getDay() - weekStart + 7) % 7;
  const today = formatDate(new Date());

  const logsByDate = state.logs.reduce((acc, log) => {
    (acc[log.date] ||= []).push(log);
    return acc;
  }, {});

  for (let i = 0; i < 42; i += 1) {
    const date = new Date(year, month, 1 - lead + i);
    const value = formatDate(date);
    const logs = logsByDate[value] || [];
    const button = document.createElement("button");
    button.type = "button";
    button.className = "day-cell";
    const typesText = logs.length ? `、${[...new Set(logs.map((log) => TYPE_LABELS[log.type]))].join("・")}` : "";
    button.setAttribute("aria-label", `${month + 1 === date.getMonth() + 1 ? "" : `${date.getMonth() + 1}月`}${date.getDate()}日(${WEEKDAY_LABELS[date.getDay()]})、記録${logs.length}件${typesText}${value === today ? "、今日" : ""}`);
    button.setAttribute("aria-pressed", String(value === state.selectedDate));
    if (date.getMonth() !== month) button.classList.add("outside");
    if (value === today) button.classList.add("today");
    if (value === state.selectedDate) button.classList.add("selected");
    if (date.getDay() === 0) button.classList.add("sun");
    if (date.getDay() === 6) button.classList.add("sat");
    const dots = logs.slice(0, 4).map((log) => `<span class="dot type-${log.type}"></span>`).join("");
    const more = logs.length > 4 ? `<span class="dot-more">+${logs.length - 4}</span>` : "";
    button.innerHTML = `<span class="day-number">${date.getDate()}</span><span class="dot-row" aria-hidden="true">${dots}${more}</span>`;
    button.addEventListener("click", () => selectDate(value));
    grid.appendChild(button);
  }
}

function renderLegend() {
  const usedTypes = new Set(state.logs.map((log) => log.type));
  const types = TYPES.filter((type) => usedTypes.has(type) || state.settings.quickTypes.includes(type));
  $("#calendarLegend").innerHTML = types
    .map((type) => `<li><span class="dot type-${type}" aria-hidden="true"></span>${escapeHtml(TYPE_LABELS[type])}</li>`)
    .join("");
}

function selectDate(value) {
  state.selectedDate = value;
  const date = parseLocalDate(value);
  if (monthKey(date) !== monthKey(state.calendarDate)) state.calendarDate = firstOfMonth(date);
  renderCalendarView();
}

function renderStats() {
  const date = state.calendarDate;
  const logs = logsInMonth(date);
  const isCurrent = monthKey(date) === monthKey(new Date());
  $("#statsTitle").textContent = isCurrent ? "今月の統計" : `${date.getMonth() + 1}月の統計`;

  const totalMinutes = logs.reduce((sum, log) => sum + (log.duration || 0), 0);
  const withIntensity = logs.filter((log) => log.intensity);
  const avgIntensity = withIntensity.length
    ? (withIntensity.reduce((sum, log) => sum + log.intensity, 0) / withIntensity.length).toFixed(1)
    : "—";
  const activeDays = new Set(logs.map((log) => log.date)).size;

  $("#statsTiles").innerHTML = [
    ["回数", `${logs.length}<small>回</small>`],
    ["行った日", `${activeDays}<small>日</small>`],
    ["合計時間", escapeHtml(formatMinutes(totalMinutes))],
    ["平均強度", avgIntensity === "—" ? "—" : `${avgIntensity}<small>/5</small>`],
  ].map(([label, value]) => `<div class="stats-tile"><span>${label}</span><strong>${value}</strong></div>`).join("");

  // 種別の内訳（固定順。色は種別ごとに固定）
  const breakdown = $("#typeBreakdown");
  if (!logs.length) {
    breakdown.innerHTML = `<div class="empty-state">この月の記録はありません。</div>`;
  } else {
    const counts = TYPES.map((type) => ({ type, count: logs.filter((log) => log.type === type).length }))
      .filter((row) => row.count > 0);
    const max = Math.max(...counts.map((row) => row.count));
    breakdown.innerHTML = counts.map(({ type, count }) => {
      const pct = Math.round((count / logs.length) * 100);
      return `
        <div class="breakdown-row">
          <span class="breakdown-label">${escapeHtml(TYPE_LABELS[type])}</span>
          <span class="breakdown-track"><span class="breakdown-bar type-${type}" style="width:${(count / max) * 100}%"></span></span>
          <span class="breakdown-value">${count}回<small>${pct}%</small></span>
        </div>`;
    }).join("");
  }

  renderWeeklyChart();
}

function renderWeeklyChart() {
  const container = $("#weeklyChart");
  const current = weekStartKey(new Date());
  const weeks = Array.from({ length: 8 }, (_, i) => addDays(current, (i - 7) * 7));
  const data = weeks.map((week) => ({ week, count: countLogsInWeek(week, "any") }));
  // 目盛りが整数になるよう、上限は4以上の偶数にそろえる
  const rawMax = Math.max(4, ...data.map((d) => d.count));
  const max = rawMax % 2 ? rawMax + 1 : rawMax;
  const peak = Math.max(...data.map((d) => d.count));
  const peakIndex = peak > 0 ? data.map((d) => d.count).lastIndexOf(peak) : -1;

  const label = (week) => {
    const d = parseLocalDate(week);
    return `${d.getMonth() + 1}/${d.getDate()}`;
  };

  container.innerHTML = `
    <div class="chart-plot" role="img" aria-label="直近8週の回数。今週は${data[7].count}回。">
      <div class="chart-grid-area" aria-hidden="true">
        <div class="chart-gridline" style="bottom:100%"><span>${max}</span></div>
        <div class="chart-gridline" style="bottom:50%"><span>${max / 2}</span></div>
      </div>
      <div class="chart-columns">
        ${data.map((d, i) => {
          const isCurrent = i === 7;
          const showValue = isCurrent || i === peakIndex;
          const tip = `${label(d.week)}〜 の週：${d.count}回`;
          return `
            <div class="chart-col${isCurrent ? " current" : ""}" tabindex="0" data-tip="${escapeHtml(tip)}" aria-label="${escapeHtml(tip)}">
              <div class="chart-bar-wrap">
                <div class="chart-bar${d.count ? "" : " zero"}" style="height:${(d.count / max) * 100}%">${showValue ? `<span class="chart-value">${d.count}</span>` : ""}</div>
              </div>
              <span class="chart-label">${isCurrent ? "今週" : label(d.week)}</span>
            </div>`;
        }).join("")}
      </div>
      <div class="chart-tooltip hidden" aria-hidden="true"></div>
    </div>
    <table class="sr-only">
      <caption>直近8週の回数</caption>
      <thead><tr><th scope="col">週の始まり</th><th scope="col">回数</th></tr></thead>
      <tbody>${data.map((d) => `<tr><td>${escapeHtml(formatDisplayDate(d.week, { withYear: true }))}</td><td>${d.count}</td></tr>`).join("")}</tbody>
    </table>`;

  const plot = container.querySelector(".chart-plot");
  const tooltip = container.querySelector(".chart-tooltip");
  const show = (col) => {
    tooltip.textContent = col.dataset.tip;
    tooltip.classList.remove("hidden");
    const plotRect = plot.getBoundingClientRect();
    const colRect = col.getBoundingClientRect();
    const center = colRect.left - plotRect.left + colRect.width / 2;
    const half = tooltip.offsetWidth / 2;
    tooltip.style.left = `${Math.min(Math.max(center, half), plotRect.width - half)}px`;
    container.querySelectorAll(".chart-col").forEach((c) => c.classList.toggle("hover", c === col));
  };
  const hide = () => {
    tooltip.classList.add("hidden");
    container.querySelectorAll(".chart-col").forEach((c) => c.classList.remove("hover"));
  };
  container.querySelectorAll(".chart-col").forEach((col) => {
    col.addEventListener("pointerenter", () => show(col));
    col.addEventListener("focus", () => show(col));
    col.addEventListener("click", () => show(col));
    col.addEventListener("blur", hide);
  });
  plot.addEventListener("pointerleave", hide);
}

function renderCalendarView() {
  renderCalendar();
  renderLegend();
  renderSelectedDateLogs();
  renderStats();
}

function renderAll() {
  renderSummary();
  renderQuickButtons();
  renderCalendarView();
  renderHistory();
  renderRewards();
  renderAchievements();
  renderSettings();
  updateBackupStatus();
}

// ====== ご褒美 ======

// 週の始まり設定を変えても同じ週を二重に達成扱いしないよう、1日のずれまでは同じ週とみなす
function findAchievement(rewardId, weekStart) {
  return state.achievements.find((a) => a.rewardId === rewardId && Math.abs(dayDiff(a.weekStart, weekStart)) <= 1);
}

/**
 * 指定した週について、ご褒美の達成状態を記録と一致させる。
 * - 条件を満たしていて未達成 → 達成を追加（celebrate なら祝う）
 * - 条件を満たさなくなった未受領の達成 → 取り消す（受領済みは残す）
 */
function syncAchievements(weeks, { celebrate = false } = {}) {
  const targetWeeks = [...new Set(weeks.filter(Boolean))];
  const created = [];
  let changed = false;

  state.rewards.forEach((reward) => {
    if (!reward.active) return;
    const { targetType, targetCount } = reward.condition;
    targetWeeks.forEach((weekStart) => {
      const count = countLogsInWeek(weekStart, targetType);
      const existing = findAchievement(reward.id, weekStart);
      if (count >= targetCount && !existing) {
        const achievement = {
          id: uuid(),
          rewardId: reward.id,
          weekStart,
          achievedAt: new Date().toISOString(),
          claimed: false,
          claimedAt: null,
          rewardSnapshot: { name: reward.name, targetCount, targetType },
        };
        state.achievements.push(achievement);
        created.push(achievement);
        changed = true;
      } else if (count < targetCount && existing && !existing.claimed) {
        state.achievements = state.achievements.filter((a) => a.id !== existing.id);
        state.pendingCelebrations = state.pendingCelebrations.filter((a) => a.id !== existing.id);
        changed = true;
      }
    });
  });

  if (changed) saveAchievements();
  if (celebrate && created.length) {
    state.pendingCelebrations.push(...created);
    window.setTimeout(showNextCelebration, 350);
  }
  return created.length;
}

function showNextCelebration() {
  const modal = $("#celebrationModal");
  if (!state.pendingCelebrations.length || !modal.classList.contains("hidden")) return;
  const snap = state.pendingCelebrations[0].rewardSnapshot;
  $("#celebrationCondition").textContent = `週${snap.targetCount}回の${targetTypeLabel(snap.targetType)}を達成`;
  $("#celebrationReward").textContent = snap.name;
  openModal(modal, { initialFocus: $("#celebrationCloseButton"), onDismiss: () => closeCelebration(false) });
}

function claimAchievement(id) {
  const target = state.achievements.find((a) => a.id === id);
  if (!target || target.claimed) return;
  target.claimed = true;
  target.claimedAt = new Date().toISOString();
  saveAchievements();
}

// claim=false（「あとで」・Esc・背景タップ）は未受領のまま残し、達成履歴から受け取れる
function closeCelebration(claim) {
  const current = state.pendingCelebrations.shift();
  if (current && claim) claimAchievement(current.id);
  closeModal($("#celebrationModal"));
  renderAchievements();
  renderRewards();
  if (state.pendingCelebrations.length) window.setTimeout(showNextCelebration, 250);
  else if (current && !claim) showToast("「ご褒美」タブの達成履歴から、あとで受け取れます");
}

function updateRewardWeekNote() {
  $("#rewardWeekNote").textContent = `週は${state.settings.weekStart === 1 ? "月曜" : "日曜"}始まりで集計されます（設定で変更できます）。`;
}

function openRewardModal(rewardId = null) {
  const reward = rewardId ? state.rewards.find((r) => r.id === rewardId) : null;
  if (rewardId && !reward) return;
  $("#rewardModalTitle").textContent = reward ? "ご褒美を編集" : "ご褒美を追加";
  $("#rewardEditingId").value = reward ? reward.id : "";
  $("#rewardName").value = reward ? reward.name : "";
  $("#rewardTargetType").value = reward ? reward.condition.targetType : "any";
  $("#rewardTargetCount").value = reward ? reward.condition.targetCount : "3";
  updateRewardWeekNote();
  openModal($("#rewardModal"), { initialFocus: $("#rewardName"), onDismiss: closeRewardModal });
}

function closeRewardModal() {
  closeModal($("#rewardModal"));
}

function submitReward(event) {
  event.preventDefault();
  const editingId = $("#rewardEditingId").value;
  const name = $("#rewardName").value.trim();
  const targetType = $("#rewardTargetType").value;
  const targetCount = clampInt($("#rewardTargetCount").value, 1, 14);

  if (!name) {
    showToast("ご褒美の内容を入力してください");
    $("#rewardName").focus();
    return;
  }
  if (!targetCount) {
    showToast("回数は1〜14で入力してください");
    $("#rewardTargetCount").focus();
    return;
  }

  const condition = { type: "weekly_count", targetType, targetCount };
  if (editingId) {
    state.rewards = state.rewards.map((r) => (r.id === editingId ? { ...r, name, condition } : r));
    showToast("ご褒美を更新しました");
  } else {
    state.rewards.push({ id: uuid(), name, condition, active: true, createdAt: new Date().toISOString() });
    showToast("ご褒美を追加しました");
  }
  saveRewards();
  closeRewardModal();
  // 今週すでに条件を満たしていれば、その場で達成にする
  syncAchievements([weekStartKey(new Date())], { celebrate: true });
  renderRewards();
  renderAchievements();
}

function deleteReward(id) {
  const reward = state.rewards.find((r) => r.id === id);
  if (!reward) return;
  if (!confirm(`「${reward.name}」を削除しますか？\n（達成履歴は残ります）`)) return;
  state.rewards = state.rewards.filter((r) => r.id !== id);
  saveRewards();
  showToast("ご褒美を削除しました");
  renderRewards();
}

function toggleRewardActive(id) {
  state.rewards = state.rewards.map((r) => (r.id === id ? { ...r, active: !r.active } : r));
  saveRewards();
  const reward = state.rewards.find((r) => r.id === id);
  if (reward?.active) syncAchievements([weekStartKey(new Date())], { celebrate: true });
  renderRewards();
  renderAchievements();
}

function renderRewards() {
  const list = $("#rewardList");
  list.innerHTML = "";
  if (!state.rewards.length) {
    list.appendChild(emptyState("ご褒美が未設定です。<br>「＋ 追加」から最初の一つを作ってください。"));
    return;
  }

  const currentWeek = weekStartKey(new Date());
  state.rewards.forEach((reward) => {
    const { targetType, targetCount } = reward.condition;
    const count = countLogsInWeek(currentWeek, targetType);
    const achieved = findAchievement(reward.id, currentWeek);
    const progress = Math.min(100, Math.round((count / targetCount) * 100));
    let status = "停止中";
    if (achieved) status = "今週達成";
    else if (reward.active) status = count >= targetCount ? "達成ライン到達" : `あと${targetCount - count}回`;

    const card = document.createElement("article");
    card.className = `reward-card${reward.active ? "" : " inactive"}${achieved ? " achieved" : ""}`;
    card.innerHTML = `
      <div class="reward-top">
        <div class="reward-name">${escapeHtml(reward.name)}</div>
        <span class="reward-status">${escapeHtml(status)}</span>
      </div>
      <div class="reward-condition">週${targetCount}回 / ${escapeHtml(targetTypeLabel(targetType))}</div>
      <div class="reward-progress">
        <div class="reward-progress-bar" role="progressbar" aria-label="今週の進み具合" aria-valuemin="0" aria-valuemax="${targetCount}" aria-valuenow="${Math.min(count, targetCount)}">
          <div class="reward-progress-fill" style="width:${progress}%"></div>
        </div>
        <span class="reward-progress-text">今週 ${count} / ${targetCount}</span>
      </div>
      <div class="reward-actions">
        <button class="mini-button toggle" type="button">${reward.active ? "停止" : "再開"}</button>
        <button class="mini-button edit" type="button">編集</button>
        <button class="mini-button delete" type="button">削除</button>
      </div>
    `;
    card.querySelector(".toggle").addEventListener("click", () => toggleRewardActive(reward.id));
    card.querySelector(".edit").addEventListener("click", () => openRewardModal(reward.id));
    card.querySelector(".delete").addEventListener("click", () => deleteReward(reward.id));
    list.appendChild(card);
  });
}

function renderAchievements() {
  const list = $("#achievementList");
  list.innerHTML = "";
  const sorted = [...state.achievements].sort((a, b) => (b.achievedAt || "").localeCompare(a.achievedAt || ""));
  if (!sorted.length) {
    list.appendChild(emptyState("まだ達成履歴がありません。"));
    return;
  }
  sorted.slice(0, 30).forEach((ach) => {
    const snap = ach.rewardSnapshot;
    const card = document.createElement("article");
    card.className = "log-card achievement";
    card.innerHTML = `
      <div class="log-top">
        <div>
          <div class="log-date">${escapeHtml(formatDisplayDate(ach.weekStart, { withYear: true }))} からの週</div>
          <div class="log-title">🎉 ${escapeHtml(snap.name)}</div>
        </div>
        <span class="status-pill ${ach.claimed ? "ok" : "warn"}">${ach.claimed ? "受領済" : "未受領"}</span>
      </div>
      <div class="log-meta"><span>週${snap.targetCount}回 / ${escapeHtml(targetTypeLabel(snap.targetType))}</span></div>
      ${ach.claimed ? "" : `<div class="log-actions"><button class="mini-button claim" type="button">受け取る</button></div>`}
    `;
    card.querySelector(".claim")?.addEventListener("click", () => {
      claimAchievement(ach.id);
      showToast(`「${snap.name}」を受け取りました`);
      renderAchievements();
    });
    list.appendChild(card);
  });
}

// ====== 記録の追加・編集・削除 ======

function createLog({ date, type, title = "", duration = null, intensity = null, memo = "" }) {
  const now = new Date().toISOString();
  return { id: uuid(), date, type, title, duration, intensity, memo, createdAt: now, updatedAt: now };
}

function focusDate(value) {
  state.calendarDate = firstOfMonth(parseLocalDate(value));
  state.selectedDate = value;
}

function afterFirstSave() {
  if (state.logs.length === 1) requestPersistentStorage();
}

function quickSave(type, offsetDays = 0) {
  const value = addDays(formatDate(new Date()), Number(offsetDays));
  const typeLabel = TYPE_LABELS[type];
  const sameDay = state.logs.filter((log) => log.date === value && log.type === type).length;

  const log = createLog({ date: value, type });
  state.logs.push(log);
  if (!saveLogs()) {
    state.logs = state.logs.filter((item) => item.id !== log.id);
    return;
  }
  afterFirstSave();
  focusDate(value);
  renderAll();
  switchView("calendarView");

  const note = sameDay ? `（この日${sameDay + 1}件目）` : "";
  showToast(`${formatDisplayDate(value)} の${typeLabel}を記録しました${note}`, {
    action: { label: "元に戻す", handler: () => undoAdd(log.id) },
  });
  syncAchievements([weekStartKey(value)], { celebrate: true });
  renderRewards();
  renderAchievements();
}

function undoAdd(id) {
  const log = state.logs.find((item) => item.id === id);
  if (!log) return;
  state.logs = state.logs.filter((item) => item.id !== id);
  saveLogs();
  syncAchievements([weekStartKey(log.date)]);
  renderAll();
  showToast("記録を取り消しました");
}

function readForm() {
  return {
    date: $("#dateInput").value,
    type: $("#typeInput").value,
    title: $("#titleInput").value.trim().slice(0, 40),
    duration: clampInt($("#durationInput").value, 1, 600),
    intensity: $("#intensityInput").value ? Number($("#intensityInput").value) : null,
    memo: $("#memoInput").value.trim().slice(0, 500),
  };
}

function upsertLog(event) {
  event.preventDefault();
  const editingId = $("#editingId").value;
  const values = readForm();

  if (!isValidDateString(values.date)) {
    showToast("日付を入力してください");
    $("#dateInput").focus();
    return;
  }
  if (!TYPES.includes(values.type)) {
    showToast("種別を選んでください");
    return;
  }
  const rawDuration = $("#durationInput").value;
  if (rawDuration && !values.duration) {
    showToast("時間は1〜600分で入力してください");
    $("#durationInput").focus();
    return;
  }

  let affectedWeeks;
  if (editingId) {
    const original = state.logs.find((item) => item.id === editingId);
    if (!original) {
      showToast("編集中の記録が見つかりません");
      resetForm();
      return;
    }
    const updated = { ...original, ...values, updatedAt: new Date().toISOString() };
    state.logs = state.logs.map((item) => (item.id === editingId ? updated : item));
    affectedWeeks = [weekStartKey(original.date), weekStartKey(updated.date)];
  } else {
    state.logs.push(createLog(values));
    affectedWeeks = [weekStartKey(values.date)];
  }
  if (!saveLogs()) return;
  afterFirstSave();

  showToast(editingId ? "記録を更新しました" : "記録を保存しました");
  focusDate(values.date);
  resetForm();
  renderAll();
  switchView("calendarView");
  syncAchievements(affectedWeeks, { celebrate: true });
  renderRewards();
  renderAchievements();
}

function setFormMode(editing) {
  $("#formTitle").textContent = editing ? "記録を編集" : "記録する";
  $("#formLead").textContent = editing ? "内容を直して「更新する」を押してください。" : "最低限、日付と種別だけで保存できます。";
  $("#submitButton").textContent = editing ? "更新する" : "保存する";
  $("#cancelEditButton").classList.toggle("hidden", !editing);
  $("#resetFormButton").classList.toggle("hidden", editing);
  $("#logForm").classList.toggle("editing", editing);
}

function resetForm({ date = formatDate(new Date()) } = {}) {
  $("#editingId").value = "";
  $("#dateInput").value = date;
  $("#typeInput").value = state.settings.quickTypes[0] || "gym";
  $("#titleInput").value = "";
  $("#durationInput").value = "";
  $("#intensityInput").value = "";
  $("#memoInput").value = "";
  setFormMode(false);
}

function scrollToForm(focusEl) {
  switchView("logView", { scroll: false });
  $("#logForm").scrollIntoView({ behavior: "smooth", block: "start" });
  window.setTimeout(() => focusEl?.focus({ preventScroll: true }), 350);
}

function editLog(id) {
  const log = state.logs.find((item) => item.id === id);
  if (!log) return;
  $("#editingId").value = log.id;
  $("#dateInput").value = log.date;
  $("#typeInput").value = log.type;
  $("#titleInput").value = log.title || "";
  $("#durationInput").value = log.duration || "";
  $("#intensityInput").value = log.intensity || "";
  $("#memoInput").value = log.memo || "";
  setFormMode(true);
  scrollToForm($("#titleInput"));
}

function addForSelectedDate() {
  if (!state.selectedDate) return;
  resetForm({ date: state.selectedDate });
  scrollToForm($("#typeInput"));
}

function deleteLog(id) {
  const index = state.logs.findIndex((item) => item.id === id);
  if (index === -1) return;
  const [removed] = state.logs.splice(index, 1);
  saveLogs();
  if ($("#editingId").value === id) resetForm();
  syncAchievements([weekStartKey(removed.date)]);
  renderAll();
  showToast(`${formatDisplayDate(removed.date)} の記録を削除しました`, {
    action: {
      label: "元に戻す",
      handler: () => {
        state.logs.push(removed);
        saveLogs();
        syncAchievements([weekStartKey(removed.date)]);
        renderAll();
        showToast("削除を取り消しました");
      },
    },
  });
}

// ====== バックアップ ======

async function exportJson() {
  const data = {
    app: "fit-log",
    version: 3,
    exportedAt: new Date().toISOString(),
    logs: sortLogs(state.logs),
    rewards: state.rewards,
    achievements: state.achievements,
    settings: { weekStart: state.settings.weekStart, quickTypes: state.settings.quickTypes },
  };
  const fileName = `fit-log-${formatDate(new Date())}.json`;
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });

  // Web Share API（iOS Safari 15+ / Android Chrome）: 共有シートから iCloud Drive などへ保存できる
  try {
    const file = new File([blob], fileName, { type: "application/json" });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: "Fit Log バックアップ" });
      markBackupCompleted();
      showToast("共有先に書き出しました");
      return;
    }
  } catch (err) {
    if (err && err.name === "AbortError") return; // 共有シートを閉じただけ
    // それ以外はダウンロードに切り替える
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  markBackupCompleted();
  showToast("JSONを書き出しました");
}

function markBackupCompleted() {
  try {
    localStorage.setItem(LAST_BACKUP_KEY, new Date().toISOString());
  } catch { /* 無視 */ }
  updateBackupStatus();
}

function getDaysSinceLastBackup() {
  const last = localStorage.getItem(LAST_BACKUP_KEY);
  if (!last || Number.isNaN(Date.parse(last))) return null;
  return Math.floor((Date.now() - Date.parse(last)) / DAY_MS);
}

function updateBackupStatus() {
  const el = $("#backupStatus");
  const days = getDaysSinceLastBackup();
  let text;
  let tone;
  if (!state.logs.length) {
    [text, tone] = ["記録がまだありません", "neutral"];
  } else if (days === null) {
    [text, tone] = ["まだ書き出していません", "warn"];
  } else if (days === 0) {
    [text, tone] = ["今日 書き出し済み", "ok"];
  } else if (days <= BACKUP_INTERVAL_DAYS) {
    [text, tone] = [`${days}日前に書き出し`, "ok"];
  } else {
    [text, tone] = [`${days}日前に書き出し（そろそろ書き出しを）`, "warn"];
  }
  el.textContent = text;
  el.className = `status-pill ${tone}`;
}

function checkBackupReminderOnLaunch() {
  const days = getDaysSinceLastBackup();
  const goToSettings = { label: "設定を開く", handler: () => switchView("settingsView") };
  let message = null;
  if (days === null && state.logs.length >= 5) message = "まだバックアップしていません。「設定」タブから書き出せます";
  else if (days !== null && days > BACKUP_INTERVAL_DAYS && state.logs.length) message = `最後の書き出しから${days}日経ちました`;
  if (message) window.setTimeout(() => showToast(message, { action: goToSettings, duration: 6000 }), 1500);
}

function importJson(file) {
  if (!file) return;
  if (file.size > 5 * 1024 * 1024) {
    showToast("ファイルが大きすぎます（5MBまで）");
    $("#importInput").value = "";
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const parsed = JSON.parse(reader.result);
      const incoming = Array.isArray(parsed) ? parsed : parsed?.logs;
      if (!Array.isArray(incoming)) throw new Error("invalid format");

      const logs = normalizeList(incoming, normalizeLog);
      const skipped = incoming.length - logs.length;
      const logMap = new Map(state.logs.map((item) => [item.id, item]));
      logs.forEach((item) => logMap.set(item.id, item));
      state.logs = [...logMap.values()];

      const rewards = normalizeList(parsed?.rewards, normalizeReward);
      if (rewards.length) {
        const map = new Map(state.rewards.map((r) => [r.id, r]));
        rewards.forEach((r) => map.set(r.id, r));
        state.rewards = [...map.values()];
      }
      const achievements = normalizeList(parsed?.achievements, normalizeAchievement);
      if (achievements.length) {
        const map = new Map(state.achievements.map((a) => [a.id, a]));
        achievements.forEach((a) => map.set(a.id, a));
        state.achievements = [...map.values()];
      }
      if (parsed?.settings) {
        const incomingSettings = normalizeSettings({ ...state.settings, ...parsed.settings });
        state.settings = { ...state.settings, weekStart: incomingSettings.weekStart, quickTypes: incomingSettings.quickTypes };
      }

      if (!saveLogs() || !saveRewards() || !saveAchievements() || !saveSettings()) return;
      afterFirstSave();
      syncAchievements([weekStartKey(new Date())]);
      renderAll();
      const parts = [`記録${logs.length}件`];
      if (rewards.length) parts.push(`ご褒美${rewards.length}件`);
      if (achievements.length) parts.push(`達成${achievements.length}件`);
      showToast(`${parts.join(" / ")} を読み込みました${skipped ? `（${skipped}件は形式不正のため除外）` : ""}`);
    } catch {
      showToast("読み込みに失敗しました。Fit Logで書き出したJSONか確認してください");
    } finally {
      $("#importInput").value = "";
    }
  };
  reader.onerror = () => showToast("ファイルを読めませんでした");
  reader.readAsText(file);
}

function deleteAll() {
  if (!state.logs.length && !state.rewards.length && !state.achievements.length) {
    showToast("削除する記録がありません");
    return;
  }
  const ok = confirm("全記録を削除します。\n（ご褒美設定・達成履歴も削除されます）\nバックアップしていない場合、戻せません。削除しますか？");
  if (!ok) return;
  state.logs = [];
  state.rewards = [];
  state.achievements = [];
  state.pendingCelebrations = [];
  saveLogs();
  saveRewards();
  saveAchievements();
  localStorage.removeItem(LAST_BACKUP_KEY);
  state.selectedDate = null;
  resetForm();
  renderAll();
  showToast("全記録を削除しました");
}

// ====== 設定 ======

function renderSettings() {
  $("#weekStartSelect").value = String(state.settings.weekStart);
  $("#themeSelect").value = state.settings.theme;
  const options = $("#quickTypeOptions");
  options.innerHTML = TYPES.map((type) => `
    <label class="chip">
      <input type="checkbox" value="${type}" ${state.settings.quickTypes.includes(type) ? "checked" : ""} />
      <span>${escapeHtml(TYPE_LABELS[type])}</span>
    </label>`).join("");
  options.querySelectorAll("input").forEach((input) => input.addEventListener("change", onQuickTypeChange));
}

function onQuickTypeChange(event) {
  const checked = $$("#quickTypeOptions input:checked").map((input) => input.value);
  if (!checked.length) {
    event.target.checked = true;
    showToast("最低1つは選んでください");
    return;
  }
  if (checked.length > 3) {
    event.target.checked = false;
    showToast("クイック記録は3種類まで選べます");
    return;
  }
  state.settings.quickTypes = TYPES.filter((type) => checked.includes(type));
  saveSettings();
  renderQuickButtons();
  renderLegend();
}

function onWeekStartChange(event) {
  state.settings.weekStart = event.target.value === "1" ? 1 : 0;
  saveSettings();
  renderAll();
  showToast(`週の始まりを${state.settings.weekStart === 1 ? "月曜" : "日曜"}にしました`);
}

function onThemeChange(event) {
  state.settings.theme = event.target.value;
  saveSettings();
  applyTheme();
}

// ====== インストール案内・Service Worker ======

function setupInstallPrompt() {
  const button = $("#installButton");
  const hint = $("#iosInstallHint");
  const isStandalone = window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone;
  const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent)
    || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

  if (isIOS && !isStandalone && !state.settings.installHintDismissed) hint.classList.remove("hidden");
  $("#dismissInstallHint").addEventListener("click", () => {
    hint.classList.add("hidden");
    state.settings.installHintDismissed = true;
    saveSettings();
  });

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    state.deferredInstallPrompt = event;
    button.classList.remove("hidden");
  });
  window.addEventListener("appinstalled", () => button.classList.add("hidden"));
  button.addEventListener("click", async () => {
    if (!state.deferredInstallPrompt) return;
    state.deferredInstallPrompt.prompt();
    await state.deferredInstallPrompt.userChoice;
    state.deferredInstallPrompt = null;
    button.classList.add("hidden");
  });
}

function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  const hadController = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    // 初回インストール時は何もしない。更新で入れ替わったときだけ案内する
    if (!hadController) return;
    showToast("アプリを更新しました", {
      action: { label: "再読み込み", handler: () => window.location.reload() },
      duration: 0,
    });
  });
  window.addEventListener("load", async () => {
    try {
      const registration = await navigator.serviceWorker.register("./sw.js");
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") registration.update().catch(() => {});
      });
    } catch {
      // ローカルの file:// などでは登録できない
    }
  });
}

// ====== イベント ======

function bindEvents() {
  $$(".tab").forEach((tab) => {
    tab.addEventListener("click", () => switchView(tab.dataset.view));
    tab.addEventListener("keydown", handleTabKeydown);
  });
  $("#logForm").addEventListener("submit", upsertLog);
  $("#resetFormButton").addEventListener("click", () => resetForm());
  $("#cancelEditButton").addEventListener("click", () => {
    resetForm();
    showToast("編集をやめました");
  });

  $("#prevMonth").addEventListener("click", () => {
    state.calendarDate = addMonths(state.calendarDate, -1);
    renderCalendarView();
  });
  $("#nextMonth").addEventListener("click", () => {
    state.calendarDate = addMonths(state.calendarDate, 1);
    renderCalendarView();
  });
  $("#thisMonthButton").addEventListener("click", () => {
    state.calendarDate = firstOfMonth(new Date());
    renderCalendarView();
  });
  $("#clearSelectedDate").addEventListener("click", () => {
    state.selectedDate = null;
    renderCalendarView();
  });
  $("#addForSelectedDate").addEventListener("click", addForSelectedDate);

  $("#historyFilter").addEventListener("change", renderHistory);
  let searchTimer;
  $("#historySearch").addEventListener("input", () => {
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(renderHistory, 150);
  });

  $("#exportButton").addEventListener("click", exportJson);
  $("#importInput").addEventListener("change", (event) => importJson(event.target.files[0]));
  $("#deleteAllButton").addEventListener("click", deleteAll);

  $("#weekStartSelect").addEventListener("change", onWeekStartChange);
  $("#themeSelect").addEventListener("change", onThemeChange);
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener?.("change", applyTheme);

  $("#addRewardButton").addEventListener("click", () => openRewardModal());
  $("#rewardForm").addEventListener("submit", submitReward);
  $("#rewardCancelButton").addEventListener("click", closeRewardModal);
  $("#rewardModal").addEventListener("click", (event) => {
    if (event.target.id === "rewardModal") closeRewardModal();
  });
  $("#celebrationCloseButton").addEventListener("click", () => closeCelebration(true));
  $("#celebrationLaterButton").addEventListener("click", () => closeCelebration(false));
  $("#celebrationModal").addEventListener("click", (event) => {
    if (event.target.id === "celebrationModal") closeCelebration(false);
  });
  document.addEventListener("keydown", handleModalKeydown);

  // 日付が変わったまま開きっぱなしでも「今日」がずれないようにする
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    if (renderAll.lastDay !== formatDate(new Date())) {
      renderAll.lastDay = formatDate(new Date());
      if (!$("#editingId").value) $("#dateInput").value = renderAll.lastDay;
      renderAll();
    }
  });
}

function init() {
  loadAll();
  applyTheme();
  resetForm();
  bindEvents();
  // 記録とご褒美の状態がずれていたら（読み込み直後など）今週分をそろえる。未受領として残す
  syncAchievements([weekStartKey(new Date())]);
  renderAll.lastDay = formatDate(new Date());
  renderAll();
  $("#appVersion").textContent = `Fit Log v${APP_VERSION}`;
  setupInstallPrompt();
  registerServiceWorker();
  updatePersistStatus().then(() => {
    $("#persistStatus").classList.toggle("hidden", !(navigator.storage && navigator.storage.persisted));
  });
  if (state.logs.length) requestPersistentStorage();
  checkBackupReminderOnLaunch();
}

init();
