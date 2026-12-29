const FIREBASE_CONFIG = {
  projectId: "tiger-gym-sync",
  apiKey: "AIzaSyBbK3cWXtK4hXIqLU1divPq5aOQRspIidU",
  membersCollection: "members",
  memberPassesCollection: "member_passes",
  checkInsCollection: "checkins",
  configCollection: "app_config",
  pinDocId: "system_pin",
  landingPageUrl: "https://tigergam288-commits.github.io/tiger-gem/member.html"
};

const STORAGE_KEYS = {
  members: "tiger_gym_members_v1",
  checkIns: "tiger_gym_checkins_v1",
  pinMeta: "tiger_gym_pin_meta_v1"
};

let idToken = null;
let tokenExpiryMs = 0;
let isSyncing = false;
let isAuthenticatedSession = false;
let currentFilter = "ALL";
let lastSavedMember = null;

const $ = (id) => document.getElementById(id);

function loadJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function saveJson(key, val) {
  localStorage.setItem(key, JSON.stringify(val));
}

function showToast(msg) {
  const el = $("toast");
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.add("hidden"), 2800);
}

function setSyncStatus(text, color = "#9e9ea8") {
  const el = $("syncStatus");
  el.textContent = text;
  el.style.color = color;
}

function normalizeArabic(str = "") {
  return str
    .trim()
    .toLowerCase()
    .replace(/[أإآ]/g, "ا")
    .replace(/[ىئ]/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/ؤ/g, "و")
    .replace(/[\u064B-\u065F]/g, "")
    .replace(/\s+/g, " ");
}

function digitsOnly(str = "") {
  return (str.match(/\d+/g) || []).join("");
}

function todayStr() {
  return new Date().toISOString().slice(0, 10);
}

async function sha256Hex(text) {
  const buf = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", buf);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function computeMemberState(m) {
  const today = new Date(todayStr());
  const end = new Date((m.endDate || todayStr()).slice(0, 10));
  const diffDays = Math.round((end - today) / 86400000);
  const isActive = !m.isPaused && diffDays >= 0;
  const isExpiringSoon = isActive && diffDays <= 5;
  return { diffDays, isActive, isExpiringSoon };
}

function getMembers() {
  return loadJson(STORAGE_KEYS.members, []);
}

function saveMembers(list) {
  saveJson(STORAGE_KEYS.members, list);
}

function getCheckIns() {
  return loadJson(STORAGE_KEYS.checkIns, []);
}

function saveCheckIns(list) {
  saveJson(STORAGE_KEYS.checkIns, list);
}

function setAppLocked(locked, message = "") {
  isAuthenticatedSession = !locked;
  $("loginScreen").classList.toggle("hidden", !locked);
  $("appShell").classList.toggle("hidden", locked);
  $("loginError").textContent = message;
}

function showPage(pageId, btnId) {
  ["pageBoard", "pageRegister", "pageCheckIn"].forEach((id) => {
    $(id).classList.toggle("active", id === pageId);
  });
  ["btnNavBoard", "btnNavRegister", "btnNavCheckIn"].forEach((id) => {
    const b = $(id);
    b.classList.toggle("btn-gold", id === btnId);
    b.classList.toggle("btn-dark", id !== btnId);
  });
  if (pageId === "pageBoard") renderBoard();
  if (pageId === "pageCheckIn") renderCheckInsTable();
}

function renderBoard() {
  if (!isAuthenticatedSession) return;

  const query = $("txtSearch").value.trim();
  const qNorm = normalizeArabic(query);
  const qDigits = digitsOnly(query);

  const members = getMembers()
    .filter((m) => !m.isDeleted)
    .filter((m) => {
      const st = computeMemberState(m);
      if (currentFilter === "ACTIVE") return st.isActive;
      if (currentFilter === "EXPIRED") return !m.isPaused && st.diffDays < 0;
      if (currentFilter === "SOON") return st.isExpiringSoon;
      if (currentFilter === "UNPAID") return Number(m.remainingAmount || 0) > 0;
      if (currentFilter === "PAUSED") return !!m.isPaused;
      return true;
    })
    .filter((m) => {
      if (!query) return true;
      const nameOk = normalizeArabic(m.fullName).includes(qNorm);
      const qrOk = normalizeArabic(m.qrCodeValue).includes(qNorm);
      const phoneOk = qDigits && digitsOnly(m.phone).includes(qDigits);
      const idOk = String(m.id || "") === query;
      return nameOk || qrOk || phoneOk || idOk;
    })
    .sort((a, b) => (b.id || 0) - (a.id || 0));

  $("lblVisibleCount").textContent = String(members.length);

  document.querySelectorAll("#filterButtons button").forEach((btn) => {
    const active = btn.dataset.filter === currentFilter;
    btn.classList.toggle("btn-gold", active);
    btn.classList.toggle("btn-dark", !active);
  });

  const panel = $("cardsPanel");
  panel.innerHTML = "";

  members.forEach((m) => {
    const st = computeMemberState(m);
    const stripe = m.isPaused ? "#6d7280"
      : !st.isActive ? "#cf3b3b"
      : st.isExpiringSoon ? "#d99b06"
      : "#22a06b";

    const statusText = m.isPaused ? "موقوف مؤقتاً ⏸"
      : !st.isActive ? "منتهي ✕"
      : st.isExpiringSoon ? `تنبيه! (${st.diffDays} أيام) ⚠`
      : "ساري ✓";

    const daysLabel = m.isPaused
      ? "موقوف مؤقتاً ⏸"
      : st.diffDays >= 0 ? `باقي ${st.diffDays} يوم` : `منتهي منذ ${Math.abs(st.diffDays)} يوم`;

    const card = document.createElement("div");
    card.className = "member-card";
    card.style.setProperty("--stripe-color", stripe);

    card.innerHTML = `
      <div class="card-top">
        <div class="member-title">#${m.id} | ${escapeHtml(m.fullName)} (${escapeHtml(m.phone)})</div>
        <label><input type="checkbox" class="chk-edit" /> وضع التعديل</label>
      </div>
      <div class="member-dates">من ${m.startDate} إلى ${m.endDate} | ${daysLabel}</div>
      <div class="member-money">واصل (${Number(m.paidAmount || 0)}) باقي (${Number(m.remainingAmount || 0)})</div>
      <div class="member-status">الحالة: ${statusText} | ${escapeHtml(m.qrCodeValue)} ${m.isSynced ? "☁️" : "⏳"}</div>

      <div class="edit-grid" style="display:none">
        <input class="input-box edit-name" value="${escapeAttr(m.fullName)}" placeholder="الاسم" />
        <input class="input-box edit-phone" value="${escapeAttr(m.phone)}" placeholder="رقم الموبايل" />
        <input type="date" class="input-box edit-start" value="${m.startDate}" />
        <input type="date" class="input-box edit-end" value="${m.endDate}" />
        <input type="number" class="input-box edit-paid" value="${Number(m.paidAmount || 0)}" placeholder="واصل" />
        <input type="number" class="input-box edit-rem" value="${Number(m.remainingAmount || 0)}" placeholder="باقي" />
      </div>

      <div class="card-actions">
        <button class="btn btn-green btn-renew" type="button">تجديد شهر</button>
        <button class="btn btn-gold btn-save" type="button">حفظ التعديل</button>
        <button class="btn btn-green btn-whatsapp" type="button">إرسال واتساب</button>
        <button class="btn btn-dark btn-outline-gold btn-pause" type="button">${m.isPaused ? "استئناف" : "إيقاف مؤقت"}</button>
        <button class="btn btn-red btn-delete" type="button">حذف</button>
      </div>
    `;

    const chkEdit = card.querySelector(".chk-edit");
    const editGrid = card.querySelector(".edit-grid");
    chkEdit.addEventListener("change", () => {
      editGrid.style.display = chkEdit.checked ? "grid" : "none";
    });

    card.querySelector(".btn-renew").addEventListener("click", async () => {
      const list = getMembers();
      const target = list.find((x) => x.qrCodeValue === m.qrCodeValue);
      if (!target) return;
      const base = new Date(target.endDate) >= new Date(todayStr()) ? new Date(target.endDate) : new Date(todayStr());
      base.setMonth(base.getMonth() + 1);
      target.endDate = base.toISOString().slice(0, 10);
      target.isPaused = false;
      target.isSynced = false;
      target.updatedAtUtc = new Date().toISOString();
      saveMembers(list);
      renderBoard();
      await syncAll(false);
    });

    card.querySelector(".btn-save").addEventListener("click", async () => {
      const list = getMembers();
      const target = list.find((x) => x.qrCodeValue === m.qrCodeValue);
      if (!target) return;
      target.fullName = card.querySelector(".edit-name").value.trim() || target.fullName;
      target.phone = card.querySelector(".edit-phone").value.trim() || target.phone;
      target.startDate = card.querySelector(".edit-start").value || target.startDate;
      target.endDate = card.querySelector(".edit-end").value || target.endDate;
      target.paidAmount = Number(card.querySelector(".edit-paid").value || 0);
      target.remainingAmount = Number(card.querySelector(".edit-rem").value || 0);
      target.isSynced = false;
      target.updatedAtUtc = new Date().toISOString();
      saveMembers(list);
      renderBoard();
      await syncAll(false);
    });

    card.querySelector(".btn-whatsapp").addEventListener("click", () => {
      sendMemberWhatsApp(m);
    });

    card.querySelector(".btn-pause").addEventListener("click", async () => {
      const list = getMembers();
      const target = list.find((x) => x.qrCodeValue === m.qrCodeValue);
      if (!target) return;
      target.isPaused = !target.isPaused;
      target.isSynced = false;
      target.updatedAtUtc = new Date().toISOString();
      saveMembers(list);
      renderBoard();
      await syncAll(false);
    });

    card.querySelector(".btn-delete").addEventListener("click", async () => {
      if (!confirm(`حذف المشترك ${m.fullName}؟`)) return;
      const list = getMembers();
      const target = list.find((x) => x.qrCodeValue === m.qrCodeValue);
      if (!target) return;
      const now = new Date().toISOString();
      target.isDeleted = true;
      target.deletedAtUtc = now;
      target.updatedAtUtc = now;
      target.isSynced = false;
      saveMembers(list);
      renderBoard();
      await syncAll(false);
    });

    panel.appendChild(card);
  });
}

function renderQr(text) {
  const container = $("qrContainer");
  container.innerHTML = "";
  if (!window.QRCode) return;
  new QRCode(container, {
    text,
    width: 200,
    height: 200,
    correctLevel: QRCode.CorrectLevel.M
  });
}

function buildLandingUrl(qrCodeValue) {
  const code = encodeURIComponent(qrCodeValue.trim());
  return `${FIREBASE_CONFIG.landingPageUrl}?code=${code}`;
}

function handleCreateMember() {
  const fullName = $("txtName").value.trim();
  const phone = $("txtPhone").value.trim();
  if (!fullName || !phone) {
    showToast("اكتب اسم المشترك ورقم الموبايل.");
    return;
  }

  const startDate = $("dtpStartDate").value || todayStr();
  const days = Math.max(1, Number($("numDays").value || 30));
  const end = new Date(startDate);
  end.setDate(end.getDate() + days);
  const endDate = end.toISOString().slice(0, 10);

  const qrCodeValue = "GYM-" + crypto.randomUUID().replace(/-/g, "").slice(0, 10).toUpperCase();
  const list = getMembers();
  const nextId = list.reduce((max, x) => Math.max(max, Number(x.id || 0)), 0) + 1;
  const now = new Date().toISOString();

  const member = {
    id: nextId,
    fullName,
    phone,
    qrCodeValue,
    startDate,
    endDate,
    paidAmount: Number($("txtPaid").value || 0),
    remainingAmount: Number($("txtRemaining").value || 0),
    isPaused: false,
    isDeleted: false,
    deletedAtUtc: null,
    isSynced: false,
    updatedAtUtc: now
  };

  list.push(member);
  saveMembers(list);
  lastSavedMember = member;

  renderQr(qrCodeValue);
  $("lblStatus").textContent = `تم الحفظ #${member.id}\nالاسم: ${member.fullName}\nالكود: ${member.qrCodeValue}\nينتهي: ${member.endDate}`;

  $("txtName").value = "";
  $("txtPhone").value = "";
  $("txtPaid").value = "0";
  $("txtRemaining").value = "0";

  syncAll(false);
}

function handleSaveQr() {
  const canvas = $("qrContainer").querySelector("canvas");
  const img = $("qrContainer").querySelector("img");
  const dataUrl = canvas ? canvas.toDataURL("image/png") : img?.src;
  if (!dataUrl) {
    showToast("أنشئ اشتراكاً أولاً لتوليد QR.");
    return;
  }
  const a = document.createElement("a");
  a.href = dataUrl;
  a.download = `${lastSavedMember?.qrCodeValue || "qr_member"}.png`;
  a.click();
}

function sendMemberWhatsApp(member) {
  if (!member) {
    showToast("بيانات المشترك غير متوفرة.");
    return;
  }
  let digits = digitsOnly(member.phone);
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.startsWith("0")) digits = "2" + digits;
  if (!digits) {
    showToast("رقم الموبايل غير صحيح.");
    return;
  }
  const url = buildLandingUrl(member.qrCodeValue);
  const msg = encodeURIComponent(
    `أهلاً ${member.fullName} في TIGER GYM\n` +
    `كود العضوية: ${member.qrCodeValue}\n` +
    `ينتهي الاشتراك: ${member.endDate}\n` +
    `صفحة بيانات اشتراكك: ${url}`
  );
  window.open(`https://wa.me/${digits}?text=${msg}`, "_blank", "noopener");
}

function handleWhatsApp() {
  if (!lastSavedMember) {
    showToast("أنشئ اشتراكاً أولاً.");
    return;
  }
  sendMemberWhatsApp(lastSavedMember);
}

function handleCheckIn() {
  const qr = $("txtCheckInQr").value.trim().toUpperCase();
  const resEl = $("lblCheckInResult");
  if (!qr) {
    resEl.style.color = "#d99b06";
    resEl.textContent = "أدخل أو امسح كود QR أولاً.";
    return;
  }

  const member = getMembers().find((m) => !m.isDeleted && (m.qrCodeValue || "").toUpperCase() === qr);
  if (!member) {
    resEl.style.color = "#cf3b3b";
    resEl.textContent = "الكود غير مسجل في قاعدة البيانات.";
    return;
  }

  const st = computeMemberState(member);
  if (member.isPaused) {
    resEl.style.color = "#cf3b3b";
    resEl.textContent = `اشتراك ${member.fullName} موقوف مؤقتاً.`;
    return;
  }
  if (!st.isActive) {
    resEl.style.color = "#cf3b3b";
    resEl.textContent = `اشتراك ${member.fullName} منتهي منذ ${member.endDate}.`;
    return;
  }

  const logs = getCheckIns();
  const entry = {
    id: logs.length + 1,
    fullName: member.fullName,
    qrCodeValue: member.qrCodeValue,
    checkInTime: new Date().toLocaleString("sv-SE").replace("T", " "),
    isSynced: false
  };
  logs.unshift(entry);
  saveCheckIns(logs);

  resEl.style.color = "#22a06b";
  resEl.textContent = `تم تسجيل دخول ${member.fullName} (ينتهي ${member.endDate}).`;
  $("txtCheckInQr").value = "";
  renderCheckInsTable();
  syncAll(false);
}

function renderCheckInsTable() {
  if (!isAuthenticatedSession) return;
  const today = todayStr();
  const logs = getCheckIns().filter((x) => (x.checkInTime || "").startsWith(today));
  const tbody = $("checkInsBody");
  tbody.innerHTML = logs.map((row, idx) => `
    <tr>
      <td>${idx + 1}</td>
      <td>${escapeHtml(row.fullName)}</td>
      <td>${escapeHtml(row.qrCodeValue)}</td>
      <td>${escapeHtml(row.checkInTime)}</td>
    </tr>
  `).join("");
}

async function signInFirebase(email, password) {
  if (!navigator.onLine) return false;
  const url = `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${FIREBASE_CONFIG.apiKey}`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: email.trim(), password, returnSecureToken: true })
  });
  if (!res.ok) return false;
  const data = await res.json();
  idToken = data.idToken;
  tokenExpiryMs = Date.now() + Math.max(60, (Number(data.expiresIn || 3600) - 120)) * 1000;
  return !!idToken;
}

async function pullPinConfigFromFirestore() {
  if (!idToken) return;
  const url = `https://firestore.googleapis.com/v1/projects/${FIREBASE_CONFIG.projectId}/databases/(default)/documents/${FIREBASE_CONFIG.configCollection}/${FIREBASE_CONFIG.pinDocId}`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${idToken}` } });
  if (!res.ok) return;
  const data = await res.json();
  const fields = data.fields || {};
  const remoteHash = fields.pinHash?.stringValue;
  const remoteSalt = fields.salt?.stringValue;
  const remoteUpdated = fields.updatedAtUtc?.stringValue;
  if (!remoteHash || !remoteSalt) return;

  const localMeta = loadJson(STORAGE_KEYS.pinMeta, null);
  if (!localMeta || Date.parse(remoteUpdated || 0) >= Date.parse(localMeta.updatedAtUtc || 0)) {
    saveJson(STORAGE_KEYS.pinMeta, {
      pinHash: remoteHash,
      salt: remoteSalt,
      updatedAtUtc: remoteUpdated || new Date().toISOString()
    });
  }
}

async function pushPinConfigToFirestore(newPin) {
  if (!idToken) return false;
  const salt = crypto.randomUUID().replace(/-/g, "").slice(0, 12);
  const pinHash = await sha256Hex(`${salt}:${newPin}`);
  const updatedAtUtc = new Date().toISOString();

  const url = `https://firestore.googleapis.com/v1/projects/${FIREBASE_CONFIG.projectId}/databases/(default)/documents/${FIREBASE_CONFIG.configCollection}/${FIREBASE_CONFIG.pinDocId}`;
  const res = await fetch(url, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`
    },
    body: JSON.stringify({
      fields: {
        pinHash: { stringValue: pinHash },
        salt: { stringValue: salt },
        updatedAtUtc: { stringValue: updatedAtUtc }
      }
    })
  });
  if (!res.ok) return false;
  saveJson(STORAGE_KEYS.pinMeta, { pinHash, salt, updatedAtUtc });
  return true;
}

async function verifySystemPin(inputPin) {
  const meta = loadJson(STORAGE_KEYS.pinMeta, null);
  if (!meta?.pinHash || !meta?.salt) {
    return inputPin === "1234";
  }
  const candidate = await sha256Hex(`${meta.salt}:${inputPin}`);
  return candidate === meta.pinHash;
}

function memberToFirestoreFields(m) {
  const fields = {
    fullName: { stringValue: m.fullName || "" },
    phone: { stringValue: m.phone || "" },
    qrCodeValue: { stringValue: m.qrCodeValue || "" },
    startDate: { stringValue: m.startDate || todayStr() },
    endDate: { stringValue: m.endDate || todayStr() },
    paidAmount: { doubleValue: Number(m.paidAmount || 0) },
    remainingAmount: { doubleValue: Number(m.remainingAmount || 0) },
    isPaused: { booleanValue: !!m.isPaused },
    isDeleted: { booleanValue: !!m.isDeleted },
    updatedAtUtc: { stringValue: m.updatedAtUtc || new Date().toISOString() }
  };
  if (m.deletedAtUtc) {
    fields.deletedAtUtc = { stringValue: m.deletedAtUtc };
  }
  return { fields };
}

async function pushMemberPassToFirestore(m) {
  const docId = encodeURIComponent((m.qrCodeValue || "").trim().toUpperCase());
  const url = `https://firestore.googleapis.com/v1/projects/${FIREBASE_CONFIG.projectId}/databases/(default)/documents/${FIREBASE_CONFIG.memberPassesCollection}/${docId}`;
  const res = await fetch(url, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`
    },
    body: JSON.stringify({
      fields: {
        fullName: { stringValue: m.fullName || "" },
        qrCodeValue: { stringValue: (m.qrCodeValue || "").trim().toUpperCase() },
        startDate: { stringValue: m.startDate || todayStr() },
        endDate: { stringValue: m.endDate || todayStr() },
        paidAmount: { doubleValue: Number(m.paidAmount || 0) },
        remainingAmount: { doubleValue: Number(m.remainingAmount || 0) },
        isPaused: { booleanValue: !!m.isPaused },
        isDeleted: { booleanValue: !!m.isDeleted },
        updatedAtUtc: { stringValue: m.updatedAtUtc || new Date().toISOString() }
      }
    })
  });
  return res.ok;
}

function firestoreFieldsToMember(fields, fallbackId) {
  const getStr = (k) => fields[k]?.stringValue || "";
  const getBool = (k) => !!fields[k]?.booleanValue;
  const getNum = (k) => {
    if (fields[k]?.doubleValue !== undefined) return Number(fields[k].doubleValue);
    if (fields[k]?.integerValue !== undefined) return Number(fields[k].integerValue);
    return 0;
  };
  return {
    id: fallbackId,
    fullName: getStr("fullName"),
    phone: getStr("phone"),
    qrCodeValue: getStr("qrCodeValue"),
    startDate: getStr("startDate") || todayStr(),
    endDate: getStr("endDate") || todayStr(),
    paidAmount: getNum("paidAmount"),
    remainingAmount: getNum("remainingAmount"),
    isPaused: getBool("isPaused"),
    isDeleted: getBool("isDeleted"),
    deletedAtUtc: getStr("deletedAtUtc") || null,
    isSynced: true,
    updatedAtUtc: getStr("updatedAtUtc") || new Date().toISOString()
  };
}

async function syncAll(showToastMsg) {
  if (!isAuthenticatedSession || isSyncing) return;
  if (!navigator.onLine || !idToken || Date.now() >= tokenExpiryMs) {
    setSyncStatus("Sync: Offline", "#cd5c5c");
    setAppLocked(true, "انقطع الاتصال أو انتهت الجلسة. سجّل دخولك مرة أخرى.");
    return;
  }

  isSyncing = true;
  setSyncStatus("Sync: Syncing...", "#daa520");

  try {
    await pullPinConfigFromFirestore();

    let pushed = 0;
    let pulled = 0;
    let errors = 0;

    // 1) Push unsynced members + mirror public pass fields to member_passes
    const members = getMembers();
    for (const m of members) {
      if (m.isSynced) continue;
      const docId = encodeURIComponent((m.qrCodeValue || "").trim().toUpperCase());
      const url = `https://firestore.googleapis.com/v1/projects/${FIREBASE_CONFIG.projectId}/databases/(default)/documents/${FIREBASE_CONFIG.membersCollection}/${docId}`;
      const res = await fetch(url, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${idToken}`
        },
        body: JSON.stringify(memberToFirestoreFields(m))
      });
      if (res.ok) {
        const passOk = await pushMemberPassToFirestore(m);
        if (passOk) {
          m.isSynced = true;
          pushed++;
        } else {
          errors++;
        }
      } else {
        errors++;
      }
    }
    saveMembers(members);

    // 2) Pull remote members (Last-Write-Wins + isDeleted) and ensure member_passes stays in sync
    const listUrl = `https://firestore.googleapis.com/v1/projects/${FIREBASE_CONFIG.projectId}/databases/(default)/documents/${FIREBASE_CONFIG.membersCollection}?pageSize=500`;
    const listRes = await fetch(listUrl, { headers: { Authorization: `Bearer ${idToken}` } });
    if (listRes.ok) {
      const data = await listRes.json();
      const docs = Array.isArray(data.documents) ? data.documents : [];
      const localList = getMembers();
      let nextId = localList.reduce((max, x) => Math.max(max, Number(x.id || 0)), 0) + 1;

      for (const d of docs) {
        const fields = d.fields || {};
        const qr = (fields.qrCodeValue?.stringValue || "").trim().toUpperCase();
        if (!qr) continue;
        const remote = firestoreFieldsToMember(fields, nextId);
        await pushMemberPassToFirestore(remote);

        const idx = localList.findIndex((x) => (x.qrCodeValue || "").toUpperCase() === qr);

        if (idx === -1) {
          localList.push(remote);
          nextId++;
          pulled++;
        } else {
          const local = localList[idx];
          const rTime = Date.parse(remote.updatedAtUtc || 0);
          const lTime = Date.parse(local.updatedAtUtc || 0);
          if (!local.isSynced && lTime > rTime) continue;
          if (rTime > lTime || (remote.isDeleted && !local.isDeleted)) {
            remote.id = local.id;
            localList[idx] = remote;
            pulled++;
          }
        }
      }
      saveMembers(localList);
    } else {
      errors++;
    }

    // 3) Push unsynced check-ins
    const checkIns = getCheckIns();
    for (const c of checkIns) {
      if (c.isSynced) continue;
      const docId = `${encodeURIComponent((c.qrCodeValue || "").trim().toUpperCase())}_${c.id}`;
      const url = `https://firestore.googleapis.com/v1/projects/${FIREBASE_CONFIG.projectId}/databases/(default)/documents/${FIREBASE_CONFIG.checkInsCollection}/${docId}`;
      const res = await fetch(url, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${idToken}`
        },
        body: JSON.stringify({
          fields: {
            localId: { integerValue: String(c.id) },
            memberName: { stringValue: c.fullName || "" },
            qrCodeValue: { stringValue: c.qrCodeValue || "" },
            checkInTime: { stringValue: c.checkInTime || "" }
          }
        })
      });
      if (res.ok) c.isSynced = true;
      else errors++;
    }
    saveCheckIns(checkIns);

    renderBoard();
    renderCheckInsTable();

    if (errors > 0) setSyncStatus(`Sync: Partial (${errors})`, "#ff8c00");
    else setSyncStatus(`Sync: ${new Date().toTimeString().slice(0, 5)}`, "#2e8b57");

    if (showToastMsg) showToast(`رفع: ${pushed} | سحب: ${pulled} | أخطاء: ${errors}`);
  } catch {
    setSyncStatus("Sync: Offline", "#cd5c5c");
    setAppLocked(true, "تعذر الاتصال بـ Firebase. تحقق من الإنترنت.");
  } finally {
    isSyncing = false;
  }
}

function openAuthModal() {
  $("txtAdminEmail").value = "";
  $("txtAdminPassword").value = "";
  $("authModal").classList.remove("hidden");
}

function closeAuthModal() {
  $("authModal").classList.add("hidden");
}

function escapeHtml(s = "") {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function escapeAttr(s = "") {
  return escapeHtml(s);
}

function init() {
  $("dtpStartDate").value = todayStr();
  setAppLocked(true, navigator.onLine ? "" : "لا يوجد اتصال بالإنترنت. الويب لا يعمل بدون نت.");

  $("btnLoginSubmit").addEventListener("click", async () => {
    const email = $("loginEmail").value.trim();
    const password = $("loginPassword").value;
    if (!navigator.onLine) {
      $("loginError").textContent = "لا يوجد اتصال بالإنترنت.";
      return;
    }
    if (!email || !password) {
      $("loginError").textContent = "أدخل الإيميل وكلمة المرور.";
      return;
    }
    const ok = await signInFirebase(email, password);
    if (!ok) {
      $("loginError").textContent = "بيانات الدخول غير صحيحة أو تعذر الاتصال.";
      return;
    }
    setAppLocked(false);
    await syncAll(true);
  });

  $("btnLogout").addEventListener("click", () => {
    idToken = null;
    tokenExpiryMs = 0;
    $("loginPassword").value = "";
    setAppLocked(true, "تم تسجيل الخروج.");
  });

  window.addEventListener("offline", () => {
    idToken = null;
    setSyncStatus("Sync: Offline", "#cd5c5c");
    setAppLocked(true, "تم قطع الإنترنت. يرجى إعادة تسجيل الدخول عند عودة الشبكة.");
  });

  $("btnNavBoard").addEventListener("click", () => showPage("pageBoard", "btnNavBoard"));
  $("btnNavRegister").addEventListener("click", () => showPage("pageRegister", "btnNavRegister"));
  $("btnNavCheckIn").addEventListener("click", () => showPage("pageCheckIn", "btnNavCheckIn"));

  $("txtSearch").addEventListener("input", renderBoard);
  document.querySelectorAll("#filterButtons button").forEach((btn) => {
    btn.addEventListener("click", () => {
      currentFilter = btn.dataset.filter;
      renderBoard();
    });
  });

  $("btnCreate").addEventListener("click", handleCreateMember);
  $("btnSaveQr").addEventListener("click", handleSaveQr);
  $("btnWhatsApp").addEventListener("click", handleWhatsApp);

  $("btnChangePin").addEventListener("click", async () => {
    const oldPin = $("txtOldPin").value.trim();
    const newPin = $("txtNewPin").value.trim();
    if (!/^\d{4}$/.test(oldPin) || !/^\d{4}$/.test(newPin)) {
      showToast("اكتب الرمز القديم والجديد (4 أرقام لكل منهما).");
      return;
    }
    if (!(await verifySystemPin(oldPin))) {
      showToast("رمز الأمان القديم غير صحيح.");
      return;
    }
    const pushed = await pushPinConfigToFirestore(newPin);
    if (!pushed) {
      showToast("تعذر رفع الرمز الجديد إلى Firebase.");
      return;
    }
    $("txtOldPin").value = "";
    $("txtNewPin").value = "";
    showToast("تم تغيير رمز الأمان ومزامنته على Firebase.");
  });

  $("btnCheckIn").addEventListener("click", handleCheckIn);
  $("txtCheckInQr").addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      handleCheckIn();
    }
  });

  $("btnSyncNow").addEventListener("click", () => syncAll(true));
  $("btnSyncAuth").addEventListener("click", openAuthModal);
  $("btnCloseAuth").addEventListener("click", closeAuthModal);

  $("btnSaveAuth").addEventListener("click", async () => {
    const email = $("txtAdminEmail").value.trim();
    const password = $("txtAdminPassword").value;
    if (!email || !password) {
      showToast("أدخل الإيميل وكلمة المرور.");
      return;
    }
    const ok = await signInFirebase(email, password);
    if (!ok) {
      showToast("فشل تسجيل الدخول في Firebase.");
      return;
    }
    closeAuthModal();
    setAppLocked(false);
    showToast("تم التحقق من الحساب بنجاح.");
    await syncAll(true);
  });

  setInterval(() => syncAll(false), 2 * 60 * 1000);
}

document.addEventListener("DOMContentLoaded", init);