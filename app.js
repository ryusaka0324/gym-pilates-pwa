const STORAGE_KEY = "fit-log-v1";
const REWARDS_KEY = "fit-log-rewards-v1";
const ACHIEVEMENTS_KEY = "fit-log-achievements-v1";
const LAST_BACKUP_KEY = "fit-log-last-backup-v1";
const TYPE_LABELS = {
  gym: "ジム",
  pilates: "ピラティス",
  stretch: "ストレッチ",
  cardio: "有酸素",
  other: "その他",
};

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => Array.from(document.querySelectorAll(selector));

const state = {
  logs: [],
  rewards: [],
  achievements: [],
  calendarDate: new Date(),
  selectedDate: null,
  deferredInstallPrompt: null,
  pendingCelebrations: [],
};

function formatDate(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function parseLocalDate(value) {
  const [y, m, d] = value.split("-").map(Number);
  return new Date(y, m - 1, d);
}

function monthKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function weekStartKey(dateValue) {
  const d = typeof dateValue === "string" ? parseLocalDate(dateValue) : new Date(dateValue);
  const local = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  local.setDate(local.getDate() - local.getDay());
  return formatDate(local);
}

function loadAll() {
  loadLogs();
  loadRewards();
  loadAchievements();
}

function loadLogs() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    state.logs = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(state.logs)) state.logs = [];
  } catch {
    state.logs = [];
  }
}

function loadRewards() {
  try {
    const raw = localStorage.getItem(REWARDS_KEY);
    state.rewards = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(state.rewards)) state.rewards = [];
  } catch {
    state.rewards = [];
  }
}

function loadAchievements() {
  try {
    const raw = localStorage.getItem(ACHIEVEMENTS_KEY);
    state.achievements = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(state.achievements)) state.achievements = [];
  } catch {
    state.achievements = [];
  }
}

function saveLogs() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state.logs));
}

function saveRewards() {
  localStorage.setItem(REWARDS_KEY, JSON.stringify(state.rewards));
}

function saveAchievements() {
  localStorage.setItem(ACHIEVEMENTS_KEY, JSON.stringify(state.achievements));
}

function showToast(message) {
  const toast = $("#toast");
  toast.textContent = message;
  toast.classList.add("show");
  window.clearTimeout(showToast.timer);
  showToast.timer = window.setTimeout(() => toast.classList.remove("show"), 2100);
}

function resetForm() {
  $("#editingId").value = "";
  $("#dateInput").value = formatDate(new Date());
  $("#typeInput").value = "gym";
  $("#titleInput").value = "";
  $("#durationInput").value = "";
  $("#intensityInput").value = "";
  $("#memoInput").value = "";
  $(".primary-button").textContent = "保存する";
}

function sortLogs(logs = state.logs) {
  return [...logs].sort((a, b) => {
    if (a.date !== b.date) return b.date.localeCompare(a.date);
    return (b.createdAt || "").localeCompare(a.createdAt || "");
  });
}

function sameMonth(log, date) {
  return log.date.slice(0, 7) === monthKey(date);
}

function uniqueDates(logs) {
  return [...new Set(logs.map((log) => log.date))].sort();
}

function calculateWeeklyStreak() {
  const dates = uniqueDates(state.logs);
  if (!dates.length) return 0;

  const weeks = new Set(dates.map((value) => weekStartKey(value)));
  const currentWeek = weekStartKey(new Date());
  let cursor = parseLocalDate(currentWeek);

  // 今週まだ行っていないだけで継続が0に落ちると、月曜朝などに不自然。
  // 今週に記録がなければ、直近の完了週から数える。
  if (!weeks.has(currentWeek)) {
    cursor.setDate(cursor.getDate() - 7);
  }

  let streak = 0;
  while (true) {
    const key = formatDate(cursor);
    if (!weeks.has(key)) break;
    streak += 1;
    cursor.setDate(cursor.getDate() - 7);
  }
  return streak;
}

function renderSummary() {
  const currentMonthLogs = state.logs.filter((log) => sameMonth(log, state.calendarDate));
  const today = new Date();
  const isCurrentMonth = monthKey(state.calendarDate) === monthKey(today);
  const monthLabel = $("#monthLabel");
  if (monthLabel) monthLabel.textContent = isCurrentMonth ? "今月" : "表示月";
  $("#monthCount").textContent = currentMonthLogs.length;
  $("#gymCount").textContent = currentMonthLogs.filter((log) => log.type === "gym").length;
  $("#pilatesCount").textContent = currentMonthLogs.filter((log) => log.type === "pilates").length;
  $("#streakCount").textContent = calculateWeeklyStreak();
}

function renderLogCard(log) {
  const title = log.title?.trim() || TYPE_LABELS[log.type] || "記録";
  const meta = [];
  if (log.duration) meta.push(`${log.duration}分`);
  if (log.intensity) meta.push(`強度 ${log.intensity}/5`);

  const card = document.createElement("article");
  card.className = "log-card";
  card.innerHTML = `
    <div class="log-top">
      <div>
        <div class="log-date">${log.date}</div>
        <div class="log-title"></div>
      </div>
      <span class="badge ${log.type}">${TYPE_LABELS[log.type] || "その他"}</span>
    </div>
    ${meta.length ? `<div class="log-meta">${meta.map((item) => `<span>${item}</span>`).join("")}</div>` : ""}
    ${log.memo ? `<p class="log-memo"></p>` : ""}
    <div class="log-actions">
      <button class="mini-button edit" type="button">編集</button>
      <button class="mini-button delete" type="button">削除</button>
    </div>
  `;
  card.querySelector(".log-title").textContent = title;
  const memo = card.querySelector(".log-memo");
  if (memo) memo.textContent = log.memo;
  card.querySelector(".edit").addEventListener("click", () => editLog(log.id));
  card.querySelector(".delete").addEventListener("click", () => deleteLog(log.id));
  return card;
}

function renderHistory() {
  const list = $("#historyList");
  const filter = $("#historyFilter").value;
  const logs = sortLogs(filter === "all" ? state.logs : state.logs.filter((log) => log.type === filter));
  list.innerHTML = "";
  if (!logs.length) {
    list.innerHTML = `<div class="empty-state">まだ記録がありません。<br>まずは「記録」から1件保存してください。</div>`;
    return;
  }
  logs.forEach((log) => list.appendChild(renderLogCard(log)));
}

function renderSelectedDateLogs() {
  const container = $("#selectedDateLogs");
  container.innerHTML = "";
  const title = $("#selectedDateTitle");
  if (!state.selectedDate) {
    title.textContent = "選択日の記録";
    return;
  }
  title.textContent = `${state.selectedDate} の記録`;
  const logs = sortLogs(state.logs.filter((log) => log.date === state.selectedDate));
  if (!logs.length) {
    container.innerHTML = `<div class="empty-state">この日の記録はありません。</div>`;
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

  const first = new Date(year, month, 1);
  const start = new Date(year, month, 1 - first.getDay());
  const today = formatDate(new Date());

  const logsByDate = state.logs.reduce((acc, log) => {
    if (!acc[log.date]) acc[log.date] = [];
    acc[log.date].push(log);
    return acc;
  }, {});

  for (let i = 0; i < 42; i += 1) {
    const date = new Date(start);
    date.setDate(start.getDate() + i);
    const value = formatDate(date);
    const logs = logsByDate[value] || [];
    const button = document.createElement("button");
    button.type = "button";
    button.className = "day-cell";
    button.setAttribute("aria-label", `${value}、記録${logs.length}件`);
    if (date.getMonth() !== month) button.classList.add("outside");
    if (value === today) button.classList.add("today");
    if (value === state.selectedDate) button.classList.add("selected");
    button.innerHTML = `
      <span class="day-number">${date.getDate()}</span>
      <span class="dot-row">
        ${logs.slice(0, 5).map((log) => `<span class="dot ${log.type}" title="${TYPE_LABELS[log.type] || "その他"}"></span>`).join("")}
      </span>
    `;
    button.addEventListener("click", () => {
      state.selectedDate = value;
      renderAll();
      switchView("calendarView");
    });
    grid.appendChild(button);
  }
}

function switchView(viewId) {
  $$(".view").forEach((view) => view.classList.toggle("active", view.id === viewId));
  $$(".tab").forEach((tab) => tab.classList.toggle("active", tab.dataset.view === viewId));
}

function renderAll() {
  renderSummary();
  renderCalendar();
  renderSelectedDateLogs();
  renderHistory();
  renderRewards();
  renderAchievements();
  updateBackupStatus();
}

// ====== ご褒美機能 ======

function countLogsInWeek(weekStart, targetType) {
  const weekStartDate = parseLocalDate(weekStart);
  const weekEndDate = new Date(weekStartDate);
  weekEndDate.setDate(weekEndDate.getDate() + 7);
  return state.logs.filter((log) => {
    const d = parseLocalDate(log.date);
    if (d < weekStartDate || d >= weekEndDate) return false;
    if (targetType === "any") return true;
    return log.type === targetType;
  }).length;
}

function findAchievement(rewardId, weekStart) {
  return state.achievements.find(
    (a) => a.rewardId === rewardId && a.weekStart === weekStart
  );
}

// 記録保存後に呼ぶ。新規達成があれば pendingCelebrations にpushして返す
function checkRewardAchievements(savedLog) {
  const weekStart = weekStartKey(savedLog.date);
  const newCelebrations = [];

  state.rewards.forEach((reward) => {
    if (!reward.active) return;
    if (reward.condition.type !== "weekly_count") return;

    const count = countLogsInWeek(weekStart, reward.condition.targetType);
    const target = reward.condition.targetCount;
    const existing = findAchievement(reward.id, weekStart);

    if (count >= target && !existing) {
      const achievement = {
        id: crypto.randomUUID(),
        rewardId: reward.id,
        weekStart,
        achievedAt: new Date().toISOString(),
        claimed: false,
        claimedAt: null,
        // 削除されたreward参照に備えてsnapshot保持
        rewardSnapshot: {
          name: reward.name,
          targetCount: target,
          targetType: reward.condition.targetType,
        },
      };
      state.achievements.push(achievement);
      newCelebrations.push({ reward, achievement });
    }
  });

  if (newCelebrations.length) {
    saveAchievements();
    state.pendingCelebrations.push(...newCelebrations);
  }
  return newCelebrations.length > 0;
}

function showNextCelebration() {
  if (!state.pendingCelebrations.length) return;
  const { reward, achievement } = state.pendingCelebrations[0];
  const targetTypeLabel =
    reward.condition.targetType === "any"
      ? "トレーニング"
      : TYPE_LABELS[reward.condition.targetType];
  $("#celebrationCondition").textContent =
    `週${reward.condition.targetCount}回の${targetTypeLabel}を達成`;
  $("#celebrationReward").textContent = reward.name;
  $("#celebrationModal").classList.remove("hidden");
}

function closeCelebration() {
  const current = state.pendingCelebrations.shift();
  if (current) {
    // 受領済みにする
    const target = state.achievements.find((a) => a.id === current.achievement.id);
    if (target) {
      target.claimed = true;
      target.claimedAt = new Date().toISOString();
      saveAchievements();
    }
  }
  $("#celebrationModal").classList.add("hidden");
  if (state.pendingCelebrations.length) {
    setTimeout(showNextCelebration, 250);
  } else {
    renderAchievements();
    renderRewards();
  }
}

function openRewardModal(rewardId = null) {
  const modal = $("#rewardModal");
  const titleEl = $("#rewardModalTitle");
  if (rewardId) {
    const reward = state.rewards.find((r) => r.id === rewardId);
    if (!reward) return;
    titleEl.textContent = "ご褒美を編集";
    $("#rewardEditingId").value = reward.id;
    $("#rewardName").value = reward.name;
    $("#rewardTargetType").value = reward.condition.targetType;
    $("#rewardTargetCount").value = reward.condition.targetCount;
  } else {
    titleEl.textContent = "ご褒美を追加";
    $("#rewardEditingId").value = "";
    $("#rewardName").value = "";
    $("#rewardTargetType").value = "any";
    $("#rewardTargetCount").value = "3";
  }
  modal.classList.remove("hidden");
  setTimeout(() => $("#rewardName").focus(), 100);
}

function closeRewardModal() {
  $("#rewardModal").classList.add("hidden");
}

function submitReward(event) {
  event.preventDefault();
  const editingId = $("#rewardEditingId").value;
  const name = $("#rewardName").value.trim();
  const targetType = $("#rewardTargetType").value;
  const targetCount = Number($("#rewardTargetCount").value);

  if (!name || !targetCount || targetCount < 1) {
    showToast("内容と回数を入力してください");
    return;
  }

  if (editingId) {
    state.rewards = state.rewards.map((r) =>
      r.id === editingId
        ? { ...r, name, condition: { type: "weekly_count", targetType, targetCount } }
        : r
    );
    showToast("ご褒美を更新しました");
  } else {
    state.rewards.push({
      id: crypto.randomUUID(),
      name,
      condition: { type: "weekly_count", targetType, targetCount },
      active: true,
      createdAt: new Date().toISOString(),
    });
    showToast("ご褒美を追加しました");
  }
  saveRewards();
  closeRewardModal();
  renderRewards();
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
  state.rewards = state.rewards.map((r) =>
    r.id === id ? { ...r, active: !r.active } : r
  );
  saveRewards();
  renderRewards();
}

function renderRewards() {
  const list = $("#rewardList");
  list.innerHTML = "";
  if (!state.rewards.length) {
    list.innerHTML = `<div class="empty-state">ご褒美が未設定です。<br>「＋ 追加」から最初の一つを作ってください。</div>`;
    return;
  }

  const currentWeek = weekStartKey(new Date());

  state.rewards.forEach((reward) => {
    const targetTypeLabel =
      reward.condition.targetType === "any"
        ? "トレーニング"
        : TYPE_LABELS[reward.condition.targetType];
    const target = reward.condition.targetCount;
    const currentCount = countLogsInWeek(currentWeek, reward.condition.targetType);
    const achievedThisWeek = findAchievement(reward.id, currentWeek);
    const progress = Math.min(100, Math.round((currentCount / target) * 100));

    const card = document.createElement("article");
    card.className = `reward-card ${reward.active ? "" : "inactive"} ${achievedThisWeek ? "achieved" : ""}`;
    card.innerHTML = `
      <div class="reward-top">
        <div class="reward-name"></div>
        <span class="reward-status">${achievedThisWeek ? "今週達成済" : reward.active ? "進行中" : "停止中"}</span>
      </div>
      <div class="reward-condition">週${target}回 / ${targetTypeLabel}</div>
      <div class="reward-progress">
        <div class="reward-progress-bar">
          <div class="reward-progress-fill" style="width: ${progress}%"></div>
        </div>
        <span class="reward-progress-text">${currentCount} / ${target}</span>
      </div>
      <div class="reward-actions">
        <button class="mini-button toggle" type="button">${reward.active ? "停止" : "再開"}</button>
        <button class="mini-button edit" type="button">編集</button>
        <button class="mini-button delete" type="button">削除</button>
      </div>
    `;
    card.querySelector(".reward-name").textContent = reward.name;
    card.querySelector(".toggle").addEventListener("click", () => toggleRewardActive(reward.id));
    card.querySelector(".edit").addEventListener("click", () => openRewardModal(reward.id));
    card.querySelector(".delete").addEventListener("click", () => deleteReward(reward.id));
    list.appendChild(card);
  });
}

function renderAchievements() {
  const list = $("#achievementList");
  list.innerHTML = "";
  const sorted = [...state.achievements].sort(
    (a, b) => (b.achievedAt || "").localeCompare(a.achievedAt || "")
  );
  if (!sorted.length) {
    list.innerHTML = `<div class="empty-state">まだ達成履歴がありません。</div>`;
    return;
  }
  sorted.slice(0, 20).forEach((ach) => {
    const card = document.createElement("article");
    card.className = "log-card achievement";
    const snap = ach.rewardSnapshot || {};
    const targetTypeLabel =
      snap.targetType === "any"
        ? "トレーニング"
        : TYPE_LABELS[snap.targetType] || "トレーニング";
    card.innerHTML = `
      <div class="log-top">
        <div>
          <div class="log-date">${ach.weekStart} の週</div>
          <div class="log-title"></div>
        </div>
        <span class="badge ${ach.claimed ? "claimed" : "unclaimed"}">${ach.claimed ? "受領済" : "未受領"}</span>
      </div>
      <div class="log-meta">
        <span>週${snap.targetCount}回 / ${targetTypeLabel}</span>
      </div>
    `;
    card.querySelector(".log-title").textContent = `🎉 ${snap.name || "ご褒美"}`;
    list.appendChild(card);
  });
}

// ====== /ご褒美機能 ======

function createLog({ date, type, title = "", duration = null, intensity = null, memo = "" }) {
  const now = new Date().toISOString();
  return {
    id: crypto.randomUUID(),
    date,
    type,
    title,
    duration,
    intensity,
    memo,
    createdAt: now,
    updatedAt: now,
  };
}

function quickSave(type, offsetDays = 0) {
  const date = new Date();
  date.setDate(date.getDate() + Number(offsetDays));
  const value = formatDate(date);
  const typeLabel = TYPE_LABELS[type] || "記録";
  const duplicated = state.logs.some((log) => log.date === value && log.type === type);
  if (duplicated && !confirm(`${value} の${typeLabel}は既にあります。追加でもう1件保存しますか？`)) {
    return;
  }

  const log = createLog({ date: value, type });
  state.logs.push(log);
  saveLogs();
  state.calendarDate = parseLocalDate(value);
  state.selectedDate = value;

  const hasNewCelebration = checkRewardAchievements(log);
  renderAll();
  showToast(`${value} の${typeLabel}を保存しました`);
  switchView("calendarView");
  if (hasNewCelebration) setTimeout(showNextCelebration, 300);
}

function upsertLog(event) {
  event.preventDefault();
  const editingId = $("#editingId").value;
  const log = {
    id: editingId || crypto.randomUUID(),
    date: $("#dateInput").value,
    type: $("#typeInput").value,
    title: $("#titleInput").value.trim(),
    duration: $("#durationInput").value ? Number($("#durationInput").value) : null,
    intensity: $("#intensityInput").value ? Number($("#intensityInput").value) : null,
    memo: $("#memoInput").value.trim(),
    createdAt: editingId ? (state.logs.find((item) => item.id === editingId)?.createdAt || new Date().toISOString()) : new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  if (!log.date || !log.type) {
    showToast("日付と種別を入力してください");
    return;
  }

  if (editingId) {
    state.logs = state.logs.map((item) => item.id === editingId ? log : item);
    showToast("記録を更新しました");
  } else {
    state.logs.push(log);
    showToast("記録を保存しました");
  }
  saveLogs();
  state.calendarDate = parseLocalDate(log.date);
  state.selectedDate = log.date;
  resetForm();
  renderAll();

  // 新規追加時のみ達成判定（編集は二重達成を避けて見送り）
  if (!editingId) {
    const hasNewCelebration = checkRewardAchievements(log);
    if (hasNewCelebration) {
      renderAll();
      setTimeout(showNextCelebration, 300);
      return;
    }
  }
  switchView("calendarView");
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
  $(".primary-button").textContent = "更新する";
  switchView("logView");
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function deleteLog(id) {
  const log = state.logs.find((item) => item.id === id);
  if (!log) return;
  if (!confirm(`${log.date} の記録を削除しますか？`)) return;
  state.logs = state.logs.filter((item) => item.id !== id);
  saveLogs();
  showToast("記録を削除しました");
  renderAll();
}

async function exportJson() {
  const data = {
    app: "fit-log",
    version: 2,
    exportedAt: new Date().toISOString(),
    logs: sortLogs(state.logs),
    rewards: state.rewards,
    achievements: state.achievements,
  };
  const fileName = `fit-log-${formatDate(new Date())}.json`;
  const jsonString = JSON.stringify(data, null, 2);
  const blob = new Blob([jsonString], { type: "application/json" });

  // Web Share API（iOS Safari 16.4+, Chrome on Android）
  // → iOSの共有シートが直接開き、「ファイルに保存」→ iCloud Drive まで2タップ
  try {
    const file = new File([blob], fileName, { type: "application/json" });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({
        files: [file],
        title: "Fit Log バックアップ",
        text: `Fit Log の記録 (${formatDate(new Date())})`,
      });
      markBackupCompleted();
      showToast("共有先に書き出しました");
      return;
    }
  } catch (err) {
    // ユーザーが共有シートをキャンセルした場合（AbortError）はそのまま終了
    if (err && err.name === "AbortError") {
      return;
    }
    // それ以外のエラー（NotAllowedError等）はダウンロードにフォールバック
  }

  // フォールバック：従来通りダウンロード（PC、Web Share非対応端末）
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  markBackupCompleted();
  showToast("JSONを書き出しました");
}

function markBackupCompleted() {
  localStorage.setItem(LAST_BACKUP_KEY, new Date().toISOString());
  updateBackupStatus();
}

function getDaysSinceLastBackup() {
  const last = localStorage.getItem(LAST_BACKUP_KEY);
  if (!last) return null;
  const ms = Date.now() - new Date(last).getTime();
  return Math.floor(ms / (1000 * 60 * 60 * 24));
}

function updateBackupStatus() {
  const statusEl = $("#backupStatus");
  if (!statusEl) return;
  const days = getDaysSinceLastBackup();
  const hasData = state.logs.length > 0;

  if (!hasData) {
    statusEl.textContent = "記録がまだありません";
    statusEl.className = "backup-status muted";
    return;
  }
  if (days === null) {
    statusEl.textContent = "まだ書き出していません";
    statusEl.className = "backup-status warn";
    return;
  }
  if (days === 0) {
    statusEl.textContent = "今日 書き出し済み";
    statusEl.className = "backup-status ok";
  } else if (days <= 30) {
    statusEl.textContent = `${days}日前に書き出し`;
    statusEl.className = "backup-status ok";
  } else {
    statusEl.textContent = `${days}日前に書き出し（推奨間隔を超過）`;
    statusEl.className = "backup-status warn";
  }
}

function checkBackupReminderOnLaunch() {
  const days = getDaysSinceLastBackup();
  if (state.logs.length === 0) return;
  // 一度も書き出していない、または30日超過 → 起動時にトースト
  if (days === null && state.logs.length >= 5) {
    setTimeout(() => showToast("バックアップ未実施。「保存」タブから書き出しを推奨"), 1500);
  } else if (days !== null && days > 30) {
    setTimeout(() => showToast(`最後の書き出しから${days}日経過。バックアップを推奨`), 1500);
  }
}

function importJson(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const parsed = JSON.parse(reader.result);
      const incoming = Array.isArray(parsed) ? parsed : parsed.logs;
      if (!Array.isArray(incoming)) throw new Error("invalid format");
      const normalized = incoming
        .filter((item) => item.date && item.type)
        .map((item) => ({
          id: item.id || crypto.randomUUID(),
          date: item.date,
          type: item.type,
          title: item.title || "",
          duration: item.duration || null,
          intensity: item.intensity || null,
          memo: item.memo || "",
          createdAt: item.createdAt || new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        }));
      const merged = new Map(state.logs.map((item) => [item.id, item]));
      normalized.forEach((item) => merged.set(item.id, item));
      state.logs = [...merged.values()];
      saveLogs();

      // ご褒美と達成履歴もインポート（あれば）
      let importedRewards = 0;
      let importedAchievements = 0;
      if (Array.isArray(parsed.rewards)) {
        const rewardMap = new Map(state.rewards.map((r) => [r.id, r]));
        parsed.rewards.forEach((r) => {
          if (r.id && r.name && r.condition) {
            rewardMap.set(r.id, r);
            importedRewards += 1;
          }
        });
        state.rewards = [...rewardMap.values()];
        saveRewards();
      }
      if (Array.isArray(parsed.achievements)) {
        const achMap = new Map(state.achievements.map((a) => [a.id, a]));
        parsed.achievements.forEach((a) => {
          if (a.id && a.rewardId && a.weekStart) {
            achMap.set(a.id, a);
            importedAchievements += 1;
          }
        });
        state.achievements = [...achMap.values()];
        saveAchievements();
      }

      renderAll();
      const parts = [`記録${normalized.length}件`];
      if (importedRewards) parts.push(`ご褒美${importedRewards}件`);
      if (importedAchievements) parts.push(`達成${importedAchievements}件`);
      showToast(parts.join(" / ") + " を読み込みました");
    } catch {
      showToast("読み込みに失敗しました");
    } finally {
      $("#importInput").value = "";
    }
  };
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
  saveLogs();
  saveRewards();
  saveAchievements();
  localStorage.removeItem(LAST_BACKUP_KEY);
  state.selectedDate = null;
  renderAll();
  showToast("全記録を削除しました");
}

function setupInstallPrompt() {
  const button = $("#installButton");
  const hint = $("#iosInstallHint");
  const isStandalone = window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone;
  const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);

  if (hint && isIOS && !isStandalone) {
    hint.classList.remove("hidden");
  }

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    state.deferredInstallPrompt = event;
    button.classList.remove("hidden");
  });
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
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {
      // GitHub Pages上では通常登録できます。ローカルfile://では失敗します。
    });
  });
}

function bindEvents() {
  $$(".tab").forEach((tab) => tab.addEventListener("click", () => switchView(tab.dataset.view)));
  $$(".quick-button").forEach((button) => {
    button.addEventListener("click", () => quickSave(button.dataset.quickType, button.dataset.quickOffset || 0));
  });
  $("#logForm").addEventListener("submit", upsertLog);
  $("#resetFormButton").addEventListener("click", resetForm);
  $("#prevMonth").addEventListener("click", () => {
    state.calendarDate.setMonth(state.calendarDate.getMonth() - 1);
    renderAll();
  });
  $("#nextMonth").addEventListener("click", () => {
    state.calendarDate.setMonth(state.calendarDate.getMonth() + 1);
    renderAll();
  });
  $("#clearSelectedDate").addEventListener("click", () => {
    state.selectedDate = null;
    renderAll();
  });
  $("#historyFilter").addEventListener("change", renderHistory);
  $("#exportButton").addEventListener("click", exportJson);
  $("#importInput").addEventListener("change", (event) => importJson(event.target.files[0]));
  $("#deleteAllButton").addEventListener("click", deleteAll);

  // ご褒美機能
  $("#addRewardButton").addEventListener("click", () => openRewardModal());
  $("#rewardForm").addEventListener("submit", submitReward);
  $("#rewardCancelButton").addEventListener("click", closeRewardModal);
  $("#rewardModal").addEventListener("click", (event) => {
    if (event.target.id === "rewardModal") closeRewardModal();
  });
  $("#celebrationCloseButton").addEventListener("click", closeCelebration);
  $("#celebrationModal").addEventListener("click", (event) => {
    if (event.target.id === "celebrationModal") closeCelebration();
  });
}

function init() {
  loadAll();
  resetForm();
  bindEvents();
  renderAll();
  setupInstallPrompt();
  registerServiceWorker();
  checkBackupReminderOnLaunch();
}

init();
