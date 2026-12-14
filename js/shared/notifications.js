import { auth, db } from "./firebase-config.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import { collection, onSnapshot } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";

let unsubscribeReports = null;
let notificationsInitialized = false;

const HIDDEN_STATUSES = new Set(["resolved", "closed", "completed", "cleaned", "dismissed"]);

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

function parseReportDate(report) {
  const candidates = [report.timestamp, report.dateText, report.evaluatedAt, report.createdAt];
  for (const value of candidates) {
    if (!value) continue;
    if (typeof value.toDate === "function") {
      const date = value.toDate();
      if (!Number.isNaN(date.getTime())) return date;
    }
    const date = value instanceof Date ? value : new Date(value);
    if (!Number.isNaN(date.getTime())) return date;
  }
  return null;
}

function formatNotificationTime(report) {
  const date = parseReportDate(report);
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

  const cameraId = String(report.cameraId || "").trim();
  return cameraId ? `Camera ${cameraId}` : "Unknown location";
}

function formatReference(report) {
  const explicitId = String(report.reportId || "").trim();
  if (explicitId) return explicitId;
  const docId = String(report.id || "").trim();
  return docId ? `Report #${docId.slice(0, 8)}` : "";
}

function getDestination() {
  return window.location.pathname.includes("/lib/admin/")
    ? "./Admin-Reports.html"
    : "./Incident-Reports.html";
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
  dropdown.querySelector(".notification-dropdown-footer").href = getDestination();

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

function renderReports(shell, reports) {
  const activeReports = reports
    .filter((report) => !HIDDEN_STATUSES.has(normalizeStatus(report.status)))
    .sort((left, right) => {
      const leftDate = parseReportDate(left)?.getTime() ?? -Infinity;
      const rightDate = parseReportDate(right)?.getTime() ?? -Infinity;
      return rightDate - leftDate;
    });

  const hasReports = activeReports.length > 0;
  shell.badge.textContent = activeReports.length > 99 ? "99+" : String(activeReports.length);
  shell.badge.style.display = hasReports ? "inline-flex" : "none";
  shell.toggle.setAttribute(
    "aria-label",
    hasReports ? `Notifications (${activeReports.length} active)` : "Notifications",
  );
  shell.headerCount.textContent = hasReports ? `${activeReports.length} active` : "All clear";

  if (!hasReports) {
    renderEmpty(shell.body, "You're all caught up. No active notifications right now.");
    return;
  }

  shell.body.replaceChildren();
  activeReports.slice(0, 5).forEach((report) => {
    const severity = normalizeSeverity(report.severity);
    const titleText = buildNotificationTitle(report);
    const locationText = formatLocation(report);
    const reference = formatReference(report);
    const timeText = formatNotificationTime(report);

    const link = createElement("a", "notification-item");
    link.href = getDestination();
    link.setAttribute("role", "menuitem");
    link.setAttribute("aria-label", `${severity.label} alert: ${titleText} at ${locationText}, ${timeText}`);

    const meta = createElement("div", "notification-item-header");
    meta.append(
      createElement("span", `notification-severity ${severity.className}`, severity.label),
      createElement("span", "notification-time", timeText),
    );

    const title = createElement("div", "notification-item-title", titleText);
    title.title = titleText;

    const description = createElement("div", "notification-description");
    description.append(createElement("span", "notification-location", locationText));
    if (reference) {
      description.append(
        createElement("span", "notification-separator", "•"),
        createElement("span", "notification-ref", reference),
      );
    }

    link.append(meta, title, description);
    shell.body.appendChild(link);
  });
}

function subscribe(shell) {
  if (unsubscribeReports) unsubscribeReports();
  unsubscribeReports = onSnapshot(collection(db, "reports"), (snapshot) => {
    renderReports(shell, snapshot.docs.map((reportDoc) => ({ id: reportDoc.id, ...reportDoc.data() })));
  }, (error) => {
    console.error("Unable to load notifications.", error);
    shell.badge.style.display = "none";
    shell.headerCount.textContent = "Unavailable";
    renderEmpty(shell.body, "We couldn't load your notifications. Please try again later.");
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

  onAuthStateChanged(auth, (user) => {
    if (unsubscribeReports) {
      unsubscribeReports();
      unsubscribeReports = null;
    }
    if (user) subscribe(shell);
    else {
      shell.badge.style.display = "none";
      shell.headerCount.textContent = "Signed out";
      renderEmpty(shell.body, "Sign in to view your notifications.");
    }
  });
}
