import { auth, db } from "./firebase-config.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import { collection, onSnapshot } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";

let unsubscribers = [];
let notificationsInitialized = false;
let activeShell = null;
let activeUid = null;
let timeRefreshTimer = null;

const sourceAlerts = new Map();
const sourceErrors = new Set();
const readAlerts = new Map();
const READ_STORAGE_PREFIX = "riversight:read-notifications:";
const READ_RETENTION_DAYS = 30;

// Admin and Monitoring Personnel are separate user pools with separate workflows.
// Admin gets incident/detection oversight only; cleanup verification and dispatched
// LGU notices stay in the monitoring feed and never link into/over the admin area.
const MONITORING_SOURCES = ["reports", "detections", "incidents", "cleanup_requests", "notifications"];
const ADMIN_SOURCES = ["reports", "detections", "incidents"];

function getAlertSources() {
  return isAdminPage() ? ADMIN_SOURCES : MONITORING_SOURCES;
}

const HIDDEN_STATUSES = new Set(["resolved", "closed", "completed", "cleaned", "dismissed"]);
const HIDDEN_NOTIFICATION_STATUSES = new Set(["read", "resolved", "closed", "dismissed"]);
const SOURCE_PRIORITY = { reports: 0, incidents: 1, detections: 2 };
const MAX_DROPDOWN_ITEMS = 5;

const LOCATION_CODE_LABELS = {
  "PH-MNL-QC": "Quezon City",
  "PH-MNL": "Manila",
  "PH-MNL-MKT": "Makati",
  "QC": "Quezon City",
  "MNL": "Manila",
};

function normalizeStatus(value) {
  return String(value || "").trim().toLowerCase();
}

function parseDate(value) {
  if (!value) return null;
  if (typeof value.toDate === "function") {
    const date = value.toDate();
    return Number.isNaN(date.getTime()) ? null : date;
  }
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function pickDate(...values) {
  for (const value of values) {
    const date = parseDate(value);
    if (date) return date;
  }
  return null;
}

function formatNotificationTime(date) {
  if (!date) return "Time unavailable";

  const diffMinutes = Math.floor((Date.now() - date.getTime()) / 60000);
  if (Number.isNaN(diffMinutes)) return "Time unavailable";
  if (diffMinutes < 1) return "Just now";
  if (diffMinutes < 60) return `${diffMinutes} min ago`;

  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) return `${diffHours} hr${diffHours === 1 ? "" : "s"} ago`;

  const diffDays = Math.floor(diffHours / 24);
  if (diffDays === 1) return "Yesterday";
  if (diffDays < 7) return `${diffDays} days ago`;

  const sameYear = date.getFullYear() === new Date().getFullYear();
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: sameYear ? undefined : "numeric",
  });
}

// Turn values such as "solid_waste" or "plasticWaste" into "Solid Waste".
function humanizeWords(value) {
  const text = String(value || "")
    .replace(/[_-]+/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return "";
  return text.replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
}

function normalizeSeverity(value) {
  const severity = normalizeStatus(value);
  if (severity === "critical" || severity === "severe") return { label: "Critical", className: "critical" };
  if (severity === "high") return { label: "High", className: "critical" };
  if (severity === "medium" || severity === "moderate") return { label: "Medium", className: "warning" };
  if (severity === "low" || severity === "normal") return { label: "Low", className: "info" };
  return { label: "Alert", className: "info" };
}

function formatDetectionType(report) {
  const text = humanizeWords(report.detectionType || report.materialType || report.type);
  return text || "Waste Activity";
}

function buildNotificationTitle(report) {
  const type = formatDetectionType(report);
  // Avoid awkward phrases like "Camera Detection detected".
  return /(detection|activity)$/i.test(type) ? type : `${type} detected`;
}

function formatLocation(report) {
  const raw = report.location ?? report.locationNode ?? report.site;

  if (raw && typeof raw === "object") {
    const parts = [raw.barangay, raw.city, raw.province].filter(Boolean);
    if (parts.length) return parts.join(", ");
    const label = String(raw.name || raw.label || raw.address || "").trim();
    if (label) return label;
  }

  const text = String(raw || "").trim();
  if (text) return LOCATION_CODE_LABELS[text.toUpperCase()] || text;

  const cameraId = String(report.cameraId || report.camId || "").trim();
  return cameraId ? `Camera ${cameraId}` : "Unknown location";
}

function formatReference(report) {
  const explicitId = String(report.reportId || "").trim();
  if (explicitId) return explicitId;
  const docId = String(report.id || "").trim();
  return docId ? `Report #${docId.slice(0, 8)}` : "";
}

function isAdminPage() {
  return window.location.pathname.includes("/lib/admin/");
}

function getReportsListPage() {
  return isAdminPage() ? "./Admin-Reports.html" : "./Incident-Reports.html";
}

function withParam(base, key, value) {
  const clean = String(value || "").trim();
  return clean ? `${base}?${key}=${encodeURIComponent(clean)}` : base;
}

// Deep-link to the exact report so the notification opens its details,
// not just the generic reports/console landing page.
function getReportDestination(id) {
  const base = isAdminPage() ? "./Admin-Reports.html" : "./Incident-Evaluation.html";
  return withParam(base, "id", id);
}

function normalizeAlert(source, docSnap) {
  const data = docSnap.data() || {};
  const id = docSnap.id;
  const base = { source, id, key: `${source}:${id}` };

  if (source === "cleanup_requests") {
    if (isAdminPage()) return null;
    const status = normalizeStatus(data.status);
    const unsuccessful = status === "verified" && normalizeStatus(data.cleanupOutcome) === "unsuccessful";
    const isActive = ["pending_acknowledgment", "acknowledged"].includes(status) || unsuccessful;
    if (!isActive) return null;

    const severity = unsuccessful
      ? { label: "Critical", className: "critical" }
      : status === "pending_acknowledgment"
        ? { label: "Action", className: "warning" }
        : { label: "Pending", className: "info" };

    return {
      ...base,
      title: unsuccessful
        ? "Cleanup verification failed"
        : status === "acknowledged" ? "Cleanup awaiting verification" : "Cleanup requested",
      severity,
      moduleLabel: "Cleanup",
      location: formatLocation(data),
      reference: `Request #${id.slice(0, 8)}`,
      date: pickDate(data.requestedAt, data.createdAt),
      url: withParam("./Waste-Management.html", "cameraId", data.cameraId || data.cameraDocId),
    };
  }

  if (source === "notifications") {
    const status = normalizeStatus(data.status);
    if (HIDDEN_NOTIFICATION_STATUSES.has(status)) return null;
    const isEscalation = normalizeStatus(data.type).includes("escalation");
    const location = formatLocation(data);

    return {
      ...base,
      title: humanizeWords(data.title) || (isEscalation ? "LGU alert dispatched" : "New alert"),
      severity: isEscalation
        ? { label: "Escalated", className: "critical" }
        : { label: "Alert", className: "info" },
      moduleLabel: isEscalation ? "LGU Alert" : "Alert",
      location: location === "Unknown location" ? "" : location,
      reference: data.detectionId ? `Ref ${String(data.detectionId).slice(0, 8)}` : "",
      message: String(data.message || "").trim(),
      date: pickDate(data.createdAt, data.timestamp),
      url: getReportDestination(data.detectionId),
    };
  }

  // reports, incidents, detections
  const status = normalizeStatus(data.status);
  if (HIDDEN_STATUSES.has(status) || normalizeStatus(data.protocolAction) === "dismiss_false_positive") return null;

  const caseKey = String(data.detectionId || data.reportId || id);
  const reference = source === "detections"
    ? String(data.detectionId || `DET-${id.slice(0, 8)}`)
    : formatReference({ ...data, id });

  return {
    ...base,
    title: buildNotificationTitle(data),
    severity: normalizeSeverity(data.severity),
    moduleLabel: source === "detections" ? "Detection" : source === "incidents" ? "Incident" : "Report",
    location: formatLocation(data),
    reference,
    date: pickDate(data.timestamp, data.dateText, data.evaluatedAt, data.createdAt, data.updatedAt),
    caseKey,
    url: getReportDestination(id),
  };
}

// Read state is per user and stored locally; dedupe by case so an alert stays read
// even if the same incident is later represented by a different source document.
function withReadKey(alert) {
  return { ...alert, readKey: alert.caseKey ? `case:${alert.caseKey}` : alert.key };
}

function loadReadAlerts(uid) {
  readAlerts.clear();
  try {
    const raw = localStorage.getItem(`${READ_STORAGE_PREFIX}${uid}`);
    const parsed = raw ? JSON.parse(raw) : {};
    const cutoff = Date.now() - READ_RETENTION_DAYS * 24 * 60 * 60 * 1000;
    Object.entries(parsed).forEach(([key, timestamp]) => {
      if (typeof timestamp === "number" && timestamp >= cutoff) readAlerts.set(key, timestamp);
    });
  } catch {
    // Storage may be unavailable in restricted browser modes.
  }
}

function saveReadAlerts() {
  if (!activeUid) return;
  try {
    localStorage.setItem(`${READ_STORAGE_PREFIX}${activeUid}`, JSON.stringify(Object.fromEntries(readAlerts)));
  } catch {
    // Storage may be unavailable in restricted browser modes.
  }
}

function markAlertRead(alert) {
  if (!alert?.readKey) return;
  readAlerts.set(alert.readKey, Date.now());
  saveReadAlerts();
}

function collectAlerts() {
  const byCase = new Map();
  const standalone = [];

  getAlertSources().forEach((source) => {
    (sourceAlerts.get(source) || []).forEach((alert) => {
      if (!alert.caseKey) {
        standalone.push(withReadKey(alert));
        return;
      }
      const existing = byCase.get(alert.caseKey);
      if (!existing || SOURCE_PRIORITY[source] < SOURCE_PRIORITY[existing.source]) {
        byCase.set(alert.caseKey, withReadKey(alert));
      }
    });
  });

  return [...byCase.values(), ...standalone].sort((left, right) =>
    (right.date?.getTime() ?? -Infinity) - (left.date?.getTime() ?? -Infinity)
  );
}

function getUnreadAlerts() {
  return collectAlerts().filter((alert) => !readAlerts.has(alert.readKey));
}

function createElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function ensureNotificationShell() {
  let toggle = document.querySelector("[data-notification-toggle], #notificationToggle");
  if (!toggle) toggle = document.querySelector(".header-right > .icon-btn");
  if (!toggle) return null;

  toggle.dataset.notificationToggle = "true";
  toggle.id = "notificationToggle";
  toggle.setAttribute("aria-haspopup", "true");
  toggle.setAttribute("aria-expanded", "false");
  toggle.setAttribute("aria-label", "Notifications");

  let wrapper = toggle.closest(".notification-wrapper");
  if (!wrapper) {
    wrapper = document.createElement("div");
    wrapper.className = "notification-wrapper";
    toggle.parentNode.insertBefore(wrapper, toggle);
    wrapper.appendChild(toggle);
  }

  let dropdown = wrapper.querySelector("#notificationDropdown");
  if (!dropdown) {
    dropdown = document.createElement("div");
    dropdown.id = "notificationDropdown";
    dropdown.className = "notification-dropdown";
    wrapper.appendChild(dropdown);
  }

  const header = createElement("div", "notification-dropdown-header");
  header.append(
    createElement("span", "notification-header-title", "Notifications"),
    createElement("span", "notification-header-count", ""),
  );

  dropdown.replaceChildren(
    header,
    createElement("div", "notification-dropdown-body"),
    createElement("a", "notification-dropdown-footer", "View all incident reports"),
  );
  dropdown.setAttribute("role", "menu");
  dropdown.setAttribute("aria-label", "Recent notifications");
  dropdown.querySelector(".notification-dropdown-footer").href = getReportsListPage();

  const badge = toggle.querySelector("[data-notification-badge], .badge") || (() => {
    const created = createElement("span", "badge");
    created.dataset.notificationBadge = "true";
    toggle.appendChild(created);
    return created;
  })();
  badge.dataset.notificationBadge = "true";
  badge.textContent = "";
  badge.style.display = "none";

  return {
    toggle,
    wrapper,
    dropdown,
    headerCount: header.querySelector(".notification-header-count"),
    body: dropdown.querySelector(".notification-dropdown-body"),
    badge,
  };
}

function closeProfileDropdown() {
  document.querySelectorAll(".profile-dropdown.show, .profile-dropdown.is-visible, .profile-dropdown.active").forEach((dropdown) => {
    dropdown.classList.remove("show", "is-visible", "active");
  });
  document.querySelectorAll(".profile-menu.open, .profile-menu.is-active, .profile-menu.active").forEach((menu) => {
    menu.classList.remove("open", "is-active", "active");
  });
}

function renderEmpty(body, message) {
  body.replaceChildren(createElement("div", "notification-empty", message));
}

function updateBadge(shell, count) {
  const hasAlerts = count > 0;
  const allSourcesFailed = sourceErrors.size >= getAlertSources().length;

  shell.badge.textContent = count > 99 ? "99+" : String(count);
  shell.badge.style.display = hasAlerts ? "inline-flex" : "none";
  shell.toggle.setAttribute(
    "aria-label",
    hasAlerts ? `Notifications (${count} active)` : "Notifications",
  );
  shell.headerCount.textContent = hasAlerts
    ? `${count} active`
    : allSourcesFailed ? "Unavailable" : "All clear";
}

function renderAlerts(shell) {
  const alerts = getUnreadAlerts();
  const allSourcesFailed = sourceErrors.size >= getAlertSources().length;
  updateBadge(shell, alerts.length);

  if (allSourcesFailed) {
    renderEmpty(shell.body, "We couldn't load your notifications. Please try again later.");
    return;
  }

  if (alerts.length === 0) {
    renderEmpty(
      shell.body,
      sourceErrors.size
        ? "You're all caught up. Some alert feeds are temporarily unavailable."
        : "You're all caught up. No active notifications right now.",
    );
    return;
  }

  shell.body.replaceChildren();
  alerts.slice(0, MAX_DROPDOWN_ITEMS).forEach((alert) => {
    const timeText = formatNotificationTime(alert.date);
    const link = createElement("a", "notification-item");
    link.href = alert.url;
    link.setAttribute("role", "menuitem");
    link.addEventListener("click", () => {
      markAlertRead(alert);
      updateBadge(shell, getUnreadAlerts().length);
      // Re-render on the next tick so the clicked link isn't detached mid-navigation.
      setTimeout(() => renderAlerts(shell), 0);
    });
    link.setAttribute("aria-label", `${alert.severity.label} alert from ${alert.moduleLabel}: ${alert.title}, ${timeText}`);

    const meta = createElement("div", "notification-item-header");
    meta.append(
      createElement("span", `notification-severity ${alert.severity.className}`, alert.severity.label),
      createElement("span", "notification-time", timeText),
    );

    const title = createElement("div", "notification-item-title", alert.title);
    title.title = alert.title;

    const description = createElement("div", "notification-description");
    description.append(createElement("span", "notification-source", alert.moduleLabel));
    if (alert.location && alert.location !== "Unknown location") {
      description.append(
        createElement("span", "notification-separator", "•"),
        createElement("span", "notification-location", alert.location),
      );
    }
    if (alert.reference) {
      description.append(
        createElement("span", "notification-separator", "•"),
        createElement("span", "notification-ref", alert.reference),
      );
    }

    link.append(meta, title, description);
    if (alert.message) {
      link.append(createElement("div", "notification-message", alert.message));
    }
    shell.body.appendChild(link);
  });
}

function unsubscribeSources() {
  unsubscribers.forEach((stop) => stop());
  unsubscribers = [];
  sourceAlerts.clear();
  sourceErrors.clear();
}

function subscribe(shell) {
  unsubscribeSources();
  activeShell = shell;

  getAlertSources().forEach((source) => {
    const stop = onSnapshot(collection(db, source), (snapshot) => {
      sourceErrors.delete(source);
      sourceAlerts.set(
        source,
        snapshot.docs.map((docSnap) => normalizeAlert(source, docSnap)).filter(Boolean),
      );
      renderAlerts(shell);
    }, (error) => {
      console.error(`Unable to load ${source} notifications.`, error);
      sourceErrors.add(source);
      sourceAlerts.set(source, []);
      renderAlerts(shell);
    });
    unsubscribers.push(stop);
  });
}

export function initNotifications() {
  if (notificationsInitialized) return;
  notificationsInitialized = true;

  const shell = ensureNotificationShell();
  if (!shell) {
    notificationsInitialized = false;
    return;
  }

  const close = () => {
    shell.dropdown.classList.remove("show");
    shell.toggle.setAttribute("aria-expanded", "false");
  };

  shell.toggle.addEventListener("click", (event) => {
    event.stopPropagation();
    closeProfileDropdown();
    const open = shell.dropdown.classList.toggle("show");
    shell.toggle.setAttribute("aria-expanded", String(open));
  });

  document.addEventListener("click", (event) => {
    if (!shell.wrapper.contains(event.target)) close();
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") close();
  });

  document.querySelectorAll("[data-profile-toggle]").forEach((profileToggle) => {
    profileToggle.addEventListener("click", close);
  });

  // Keep relative labels ("5 min ago") accurate even when no new snapshots arrive.
  timeRefreshTimer = setInterval(() => {
    if (activeShell) renderAlerts(activeShell);
  }, 60000);

  onAuthStateChanged(auth, (user) => {
    if (user) {
      activeUid = user.uid;
      loadReadAlerts(user.uid);
      subscribe(shell);
    } else {
      unsubscribeSources();
      activeShell = null;
      activeUid = null;
      readAlerts.clear();
      shell.badge.style.display = "none";
      shell.headerCount.textContent = "Signed out";
      renderEmpty(shell.body, "Sign in to view your notifications.");
    }
  });
}
