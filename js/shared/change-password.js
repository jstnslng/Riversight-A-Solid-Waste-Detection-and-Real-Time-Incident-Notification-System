import { doc, getDoc, addDoc, collection } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";
import { updatePassword, reauthenticateWithCredential, EmailAuthProvider, signOut } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import { auth, db } from "./firebase-config.js";
import { setFieldValidation, validateForm } from "./field-validation.js";

const changePasswordForm = document.getElementById('changePasswordForm');

if (changePasswordForm) {
    const modal = document.getElementById('changePasswordModal');
    const openModalButton = document.querySelector('[data-open-password-modal]');
    const closeModalButtons = [...document.querySelectorAll('[data-close-password-modal]')];
    const passwordFeedback = document.getElementById('passwordFeedback');
    const settingsFeedback = document.getElementById('settingsFeedback');
    const updatePasswordBtn = document.getElementById('updatePasswordBtn');
    const passwordRole = changePasswordForm.dataset.passwordRole;
    const passwordLabels = {
        currentPassword: 'current password',
        newPassword: 'new password',
        confirmPassword: 'password confirmation'
    };

    function showPasswordFeedback(message) {
        passwordFeedback.textContent = message;
        passwordFeedback.dataset.state = 'error';
        passwordFeedback.hidden = false;
    }

    function resetPasswordVisibility() {
        changePasswordForm.querySelectorAll('[data-password-toggle]').forEach((button) => {
            const input = document.getElementById(button.dataset.passwordToggle);
            input.type = 'password';
            button.setAttribute('aria-pressed', 'false');
            button.setAttribute('aria-label', `Show ${passwordLabels[button.dataset.passwordToggle]}`);
        });
    }

    function closeModal() {
        if (updatePasswordBtn.disabled) return;
        modal.hidden = true;
        document.body.classList.remove('password-modal-open');
        openModalButton.setAttribute('aria-expanded', 'false');
        changePasswordForm.reset();
        passwordFeedback.hidden = true;
        passwordFeedback.textContent = '';
        resetPasswordVisibility();
        openModalButton.focus();
    }

    openModalButton.addEventListener('click', () => {
        modal.hidden = false;
        document.body.classList.add('password-modal-open');
        openModalButton.setAttribute('aria-expanded', 'true');
        document.getElementById('currentPassword').focus();
    });

    closeModalButtons.forEach((button) => button.addEventListener('click', closeModal));

    modal.addEventListener('click', (event) => {
        if (event.target === modal) closeModal();
    });

    document.addEventListener('keydown', (event) => {
        if (modal.hidden) return;
        if (event.key === 'Escape') {
            closeModal();
            return;
        }

        if (event.key === 'Tab') {
            const focusableElements = [...modal.querySelectorAll('button:not(:disabled), input:not(:disabled)')];
            const firstElement = focusableElements[0];
            const lastElement = focusableElements[focusableElements.length - 1];
            if (event.shiftKey && document.activeElement === firstElement) {
                event.preventDefault();
                lastElement.focus();
            } else if (!event.shiftKey && document.activeElement === lastElement) {
                event.preventDefault();
                firstElement.focus();
            }
        }
    });

    changePasswordForm.querySelectorAll('[data-password-toggle]').forEach((button) => {
        button.addEventListener('click', () => {
            const input = document.getElementById(button.dataset.passwordToggle);
            const isVisible = input.type === 'text';
            input.type = isVisible ? 'password' : 'text';
            button.setAttribute('aria-pressed', String(!isVisible));
            button.setAttribute('aria-label', `${isVisible ? 'Show' : 'Hide'} ${passwordLabels[button.dataset.passwordToggle]}`);
        });
    });

    changePasswordForm.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (!validateForm(changePasswordForm)) return;

        const currentPassword = document.getElementById('currentPassword').value;
        const newPassword = document.getElementById('newPassword').value;
        const confirmPassword = document.getElementById('confirmPassword').value;
        const user = auth.currentUser;

        if (!user || !user.email) {
            showPasswordFeedback("No authenticated user found. Please log in again.");
            return;
        }

        if (!currentPassword) {
            showPasswordFeedback("Please enter your current password.");
            document.getElementById('currentPassword').focus();
            return;
        }

        if (newPassword.length < 8) {
            showPasswordFeedback("Password must be at least 8 characters long.");
            document.getElementById('newPassword').focus();
            return;
        }

        if (!/[A-Za-z]/.test(newPassword) || !/\d/.test(newPassword)) {
            showPasswordFeedback("New password must contain at least one letter and one number.");
            setFieldValidation(document.getElementById('newPassword'), false, "Use at least one letter and one number.");
            document.getElementById('newPassword').focus();
            return;
        }

        if (newPassword === currentPassword) {
            showPasswordFeedback("New password must be different from your current password.");
            setFieldValidation(document.getElementById('newPassword'), false, "Use a password different from the current one.");
            document.getElementById('newPassword').focus();
            return;
        }

        if (!confirmPassword) {
            showPasswordFeedback("Please confirm your new password.");
            document.getElementById('confirmPassword').focus();
            return;
        }

        if (newPassword !== confirmPassword) {
            showPasswordFeedback("New password and confirm password do not match.");
            document.getElementById('confirmPassword').focus();
            return;
        }

        passwordFeedback.hidden = true;
        passwordFeedback.textContent = '';
        updatePasswordBtn.disabled = true;
        updatePasswordBtn.textContent = 'Updating...';

        let auditUser = user.email;
        let auditRole = passwordRole;
        try {
            const userSnapshot = await getDoc(doc(db, "users", user.uid));
            const userData = userSnapshot.exists() ? userSnapshot.data() : {};
            const normalizedRole = userData.role?.trim().toLowerCase();
            const isAuthorizedRole = passwordRole === "Administrator"
                ? normalizedRole === "administrator"
                : normalizedRole === "monitoring" || normalizedRole === "monitoring personnel";

            if (!isAuthorizedRole) {
                showPasswordFeedback("Unauthorized access.");
                updatePasswordBtn.disabled = false;
                updatePasswordBtn.textContent = 'Update Password';
                await signOut(auth);
                window.location.href = '/lib/Login.html';
                return;
            }

            auditUser = userData.username || userData.fullname || user.email;
            auditRole = userData.role;

            const credential = EmailAuthProvider.credential(user.email, currentPassword);
            await reauthenticateWithCredential(user, credential);
            await updatePassword(user, newPassword);
        } catch (error) {
            console.error("Error updating password:", error);

            let errorMessage = "Failed to update password.";
            if (error.code === 'auth/wrong-password' || error.code === 'auth/invalid-credential') {
                errorMessage = "Incorrect current/temporary password.";
            } else if (error.code === 'auth/weak-password') {
                errorMessage = "Password is too weak. Choose a stronger password.";
            }

            try {
                await addDoc(collection(db, "audit"), {
                    timestamp: new Date(),
                    user: auditUser,
                    userId: user.uid,
                    role: auditRole,
                    action: 'update',
                    target: 'Security Settings',
                    details: `Failed password change attempt: ${error.message}`,
                    status: 'failed'
                });
            } catch (auditError) {
                console.error("Failed to record password change attempt:", auditError);
            }

            updatePasswordBtn.disabled = false;
            updatePasswordBtn.textContent = 'Update Password';
            showPasswordFeedback(errorMessage);
            return;
        }

        let auditLoggingFailed = false;
        try {
            await addDoc(collection(db, "audit"), {
                timestamp: new Date(),
                user: auditUser,
                userId: user.uid,
                role: auditRole,
                action: 'update',
                target: 'Security Settings',
                details: 'User successfully updated account password.',
                status: 'success'
            });
        } catch (error) {
            console.error("Password updated but audit logging failed:", error);
            auditLoggingFailed = true;
        } finally {
            updatePasswordBtn.disabled = false;
            updatePasswordBtn.textContent = 'Update Password';
        }

        closeModal();
        settingsFeedback.dataset.state = auditLoggingFailed ? 'error' : 'success';
        settingsFeedback.textContent = auditLoggingFailed
            ? "Password changed, but the activity could not be recorded. Contact support."
            : "Password updated successfully.";
        settingsFeedback.hidden = false;
    });
}
