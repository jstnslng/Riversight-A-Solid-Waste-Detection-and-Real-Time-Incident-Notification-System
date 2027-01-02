import {
    signInWithEmailAndPassword,
    setPersistence,
    browserLocalPersistence,
    browserSessionPersistence,
    signOut
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import { doc, getDoc, updateDoc, serverTimestamp, addDoc, collection } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";
import { auth, db, saveLoginSession, getRememberedAccount, clearRememberedAccount } from "../shared/firebase-config.js";
import { invalidateCache } from "../shared/cache.js";
import { validateForm } from "../shared/field-validation.js";

const loginForm = document.getElementById('loginForm');
const pwInput = document.getElementById('password');
const toggleBtn = document.getElementById('togglePw');
const loginMessage = document.getElementById('loginMessage');
const loginMessageText = document.getElementById('loginMessageText');
const usernameInput = document.getElementById('username');
const rememberInput = document.getElementById('remember');

let userData = null;
let accountRole = "";

const rememberedAccount = (await getRememberedAccount("admin")) || (await getRememberedAccount("monitoring"));
if (rememberedAccount) {
    usernameInput.value = rememberedAccount;
    rememberInput.checked = true;
}

rememberInput.addEventListener('change', () => {
    if (!rememberInput.checked) {
        clearRememberedAccount("admin");
        clearRememberedAccount("monitoring");
    }
});

function showLoginMessage(message) {
    loginMessageText.textContent = message;
    loginMessage.hidden = false;
}

toggleBtn.addEventListener('click', () => {
    const isPassword = pwInput.type === 'password';
    pwInput.type = isPassword ? 'text' : 'password';
    toggleBtn.setAttribute('aria-label', isPassword ? 'Hide password' : 'Show password');
});

loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!validateForm(loginForm)) return;
    loginMessage.hidden = true;
    loginMessageText.textContent = '';

    const submitBtn = loginForm.querySelector('.login-btn');
    const userInput = usernameInput.value.trim();
    const password = pwInput.value;
    const rememberDevice = rememberInput.checked;

    const email = userInput.includes('@') ? userInput : `${userInput}@gmail.com`;

    const originalBtnText = submitBtn ? submitBtn.innerHTML : '';
    if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.innerHTML = `Authenticating...`;
    }

    try {
        const persistenceType = rememberDevice ? browserLocalPersistence : browserSessionPersistence;
        await setPersistence(auth, persistenceType);

        const userCredential = await signInWithEmailAndPassword(auth, email, password);
        const user = userCredential.user;

        const userDocRef = doc(db, "users", user.uid);
        const userDocSnap = await getDoc(userDocRef);

        if (!userDocSnap.exists()) {
            throw new Error("No user profile record found for this account.");
        }

        userData = userDocSnap.data();
        const normalizedRole = userData.role?.trim().toLowerCase();

        if (normalizedRole === "administrator") {
            accountRole = "admin";
        } else if (normalizedRole === "monitoring") {
            accountRole = "monitoring";
        } else {
            showLoginMessage("Your account role is not authorized to access this system.");
            await signOut(auth);
            return;
        }

        if (userData.status && userData.status.toLowerCase() === "inactive") {
            showLoginMessage("This account is inactive. Please contact support.");
            await signOut(auth);
            return;
        }

        const profileUpdates = {
            last_login: serverTimestamp()
        };
        if (userData.status && userData.status.toLowerCase() === "pending") {
            profileUpdates.status = "active";
        }

        try {
            await updateDoc(userDocRef, profileUpdates);
        } catch (error) {
            console.warn("Could not update user status/last-login:", error);
        }

        saveLoginSession(accountRole, rememberDevice, userInput);

        const userEmail = userData.email_address || user.email || email;
        const loginAudit = {
            userId: user.uid,
            username: userData.username || userEmail,
            action: "Login",
            timestamp: serverTimestamp(),
            target: "Session",
            details: `${userData.role} ${userData.username || userEmail} (${userEmail}) logged in.`,
            role: userData.role,
            status: "Success"
        };

        try {
            await addDoc(collection(db, "audit"), loginAudit);
            invalidateCache('audit_logs');
        } catch (error) {
            console.warn("Could not record login audit:", error);
        }

        if (accountRole === "admin") {
            window.location.href = './admin/Admin-Dashboard.html';
        } else {
            window.location.href = './monitoring/Live-Monitoring.html';
        }

    } catch (error) {
        console.error("Login Error:", error);
        if (error.code === "permission-denied") {
            await signOut(auth);
            showLoginMessage("We couldn't verify your account. Please try again or contact support.");
        } else if (error.code === "auth/too-many-requests") {
            showLoginMessage("Too many attempts. Your account is temporarily locked; try again later.");
        } else if (["auth/invalid-credential", "auth/user-not-found", "auth/wrong-password"].includes(error.code)) {
            showLoginMessage("Incorrect username/email or password. Please try again.");
        } else {
            showLoginMessage("We couldn't sign you in right now. Please try again.");
        }

        const failedLoginAudit = {
            userId: auth.currentUser?.uid || "Unknown",
            username: email,
            action: "Login",
            timestamp: serverTimestamp(),
            target: "Session",
            details: `Failed login attempt for ${email}.`,
            role: userData?.role || "Unknown",
            status: "Failed"
        };
        
        try {
            await addDoc(collection(db, "audit"), failedLoginAudit);
            invalidateCache('audit_logs');
        } catch (auditError) {
            console.warn("Could not record failed login audit:", auditError);
        }
    } finally {
        if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.innerHTML = originalBtnText;
        }
    }
});