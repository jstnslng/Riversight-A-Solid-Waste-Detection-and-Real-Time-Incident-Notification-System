import { auth, clearAuthSessions } from './firebase-config.js';
import { signOut, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import { initNotifications } from "./notifications.js";
import { applySavedAppearance } from "./settings-preferences.js";

applySavedAppearance();

document.addEventListener('DOMContentLoaded', () => {
  document.body.classList.add('js-ready');

  // --- 1. Firebase Logout Handler ---
  document.querySelectorAll('[data-logout-link]').forEach((link) => {
    link.addEventListener('click', async (event) => {
      event.preventDefault();
      try {
        await signOut(auth);
      } catch (error) {
        console.error('Error signing out of Firebase:', error);
      }
      clearAuthSessions();
      sessionStorage.clear();
      window.location.href = link.dataset.logoutTarget || '../../lib/Login.html';
    });
  });

  initNotifications();

  // --- 2. Logged In Checking Handler ---
  onAuthStateChanged(auth, async (user) => {
    if (!user) {
        window.location.href = '../Login.html';
        return;
    }
  });

  // --- 3. Profile Dropdown Menu Toggle ---
  const profileToggle = document.querySelector('[data-profile-toggle]');
  const profileDropdown = document.querySelector('.profile-dropdown');

  if (profileToggle && profileDropdown) {
    profileToggle.addEventListener('click', (event) => {
      event.stopPropagation();
      document.querySelectorAll('.notification-dropdown.show').forEach((dropdown) => {
        dropdown.classList.remove('show');
      });
      profileDropdown.classList.toggle('show');
    });

    document.addEventListener('click', (event) => {
      if (!profileToggle.contains(event.target) && !profileDropdown.contains(event.target)) {
        profileDropdown.classList.remove('show');
      }
    });
  }
});