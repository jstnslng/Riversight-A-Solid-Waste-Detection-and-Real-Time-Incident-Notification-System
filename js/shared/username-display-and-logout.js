import { doc, getDoc } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";
import { onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import { auth, db } from "./firebase-config.js";

const logoutLink = document.querySelector('[data-logout-link]');

const username = document.querySelector('.user-name');
const role = document.querySelector('.user-role');

onAuthStateChanged(auth, async (user) => {
    if (!user) return;

    try {
        const docSnap = await getDoc(doc(db, "users", user.uid));
        if (docSnap.exists()) {
            const userData = docSnap.data();
            if (username) username.textContent = userData.username || user.email;
            if (role) role.textContent = userData.role || 'User';
        } else {
            if (username) username.textContent = user.displayName || user.email || 'User';
            if (role) role.textContent = 'User';
        }
    } catch (error) {
        console.error("Failed to load signed-in user profile:", error);
        if (username) username.textContent = user.displayName || user.email || 'User';
        if (role) role.textContent = 'User';
    } finally {
        document.body.classList.remove("profile-pending");
    }
});