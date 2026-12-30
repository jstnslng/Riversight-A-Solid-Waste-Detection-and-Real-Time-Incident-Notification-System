import { initNotifications } from "./notifications.js";

// Unified real-time notifications (all alert modules) are owned by notifications.js.
// Keep this entry point as a compatibility delegate so the badge and dropdown
// never race against separate listeners.
document.addEventListener("DOMContentLoaded", () => {
  initNotifications();
});
