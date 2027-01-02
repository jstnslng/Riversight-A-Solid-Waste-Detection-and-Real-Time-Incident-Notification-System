import { 
    collection, 
    getDocs, 
    doc, 
    deleteDoc, 
    updateDoc, 
    addDoc, 
    serverTimestamp, 
    setDoc,
    getDoc
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";
import { getCachedData, setCachedData, invalidateCache } from "../shared/cache.js";
import {
    getAuth,
    createUserWithEmailAndPassword,
    sendPasswordResetEmail,
    signOut,
    onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";

import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js";
import { auth, db, firebaseConfig } from "../shared/firebase-config.js";
import { validateForm, validatePhilippinePhoneInput } from "../shared/field-validation.js";

const loadingOverlay = document.getElementById('loadingOverlay');
const mainContent = document.getElementById('usermanagement-Main');

const userTableBody = document.querySelector('#userTable tbody');
const toggles = document.querySelectorAll('.table-toggles .toggle-pill');
const globalSearchInput = document.querySelector('.search-wrap input');

const profileMenu = document.querySelector('[data-profile-menu]');
const profileToggle = document.querySelector('[data-profile-toggle]');
const logoutLink = document.querySelector('[data-logout-link]');

const totalUsersStat = document.querySelectorAll('.stat-value')[0];
const activeNowStat = document.querySelectorAll('.stat-value')[1];
const adminsStat = document.querySelectorAll('.stat-value')[2];
const pendingStat = document.querySelectorAll('.stat-value')[3];
const totalAccountsSub = document.querySelector('.updated-row');

const addUserBtn = document.getElementById('addUserBtn');
const addUserModal = document.getElementById('addUserModal');
const addUserForm = document.getElementById('addUserForm');
const addPhoneInput = document.getElementById('addPhone');
const closeAddModalBtn = document.getElementById('closeAddModalBtn');
const cancelAddBtn = document.getElementById('cancelAddBtn');

const editUserModal = document.getElementById('editUserModal');
const addEmailInput = document.getElementById('addEmail');
const editUserForm = document.getElementById('editUserForm');
const editPhoneInput = document.getElementById('editPhone');
const closeEditModalBtn = document.getElementById('closeEditModalBtn');
const cancelEditBtn = document.getElementById('cancelEditBtn');

[addPhoneInput, editPhoneInput].forEach((input) => {
    input?.addEventListener('input', () => input.setCustomValidity(''));
});

const statusFilterSelect = document.getElementById('statusFilterSelect');
const roleFilterSelect = document.getElementById('roleFilterSelect');
const barangayFilterSelect = document.getElementById('barangayFilterSelect');

const secondaryApp = initializeApp(firebaseConfig, "SecondaryAuthApp");
const secondaryAuth = getAuth(secondaryApp);

const prevPageBtn = document.getElementById('prevPageBtn');
const nextPageBtn = document.getElementById('nextPageBtn');
const paginationInfo = document.getElementById('paginationInfo');

let allUsersData = [];
let currentFilter = 'all';
let userData = {};

let filteredUsersData = [];
let currentPage = 1;
const itemsPerPage = 10;

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function getInitials(name = '') {
    const parts = name.trim().split(' ').filter(Boolean);
    if (parts.length === 0) return 'U';
    if (parts.length === 1) return parts[0].substring(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function formatLastActive(timestamp) {
    if (!timestamp) return 'Never';
    let date;
    if (typeof timestamp.toDate === 'function') {
        date = timestamp.toDate();
    } else if (timestamp.seconds) {
        date = new Date(timestamp.seconds * 1000);
    } else {
        date = new Date(timestamp);
    }
    if (isNaN(date.getTime())) return 'Never';

    const diffInSeconds = Math.floor((new Date() - date) / 1000);
    if (diffInSeconds < 60) return 'Just now';
    if (diffInSeconds < 3600) return `${Math.floor(diffInSeconds / 60)} mins ago`;
    if (diffInSeconds < 86400) return `${Math.floor(diffInSeconds / 3600)} hours ago`;
    if (diffInSeconds < 604800) return `${Math.floor(diffInSeconds / 86400)} days ago`;

    return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function getRoleBadgeClass(role = '') {
    const r = role.toLowerCase();
    if (r.includes('admin')) return 'admin';
    return 'monitoring';
}

function renderUsersTable(usersToRender) {
    userTableBody.innerHTML = '';

    if (usersToRender.length === 0) {
        userTableBody.innerHTML = `
            <tr>
                <td colspan="6" style="text-align: center; padding: 24px; color: var(--text-muted, #64748b);">
                    No users found matching your criteria.
                </td>
            </tr>
        `;
        return;
    }

    usersToRender.forEach(user => {
        const tr = document.createElement('tr');
        const statusKey = (user.status || 'active').toLowerCase();
        tr.setAttribute('data-status', statusKey);

        const formattedStatus = statusKey.charAt(0).toUpperCase() + statusKey.slice(1);

        const initials = getInitials(`${user.firstname || ''} ${user.lastname || ''}`);
        const roleClass = getRoleBadgeClass(user.role);
        const lastActiveText = formatLastActive(user.lastLogin || user.last_active);

        tr.innerHTML = `
            <td class="user-cell">
                <span class="avatar-circle">${initials}</span>
                <div>
                    <div class="u-name">${user.firstname || 'Unnamed User'} ${user.lastname || ''}</div>
                    <div class="u-email">${user.email_address || user.email || 'No Email'}</div>
                </div>
            </td>
            <td><span class="role-badge ${roleClass}">${user.role || 'User'}</span></td>
            <td>${user.barangay || 'Unassigned'}</td>
            <td><span class="status-badge ${statusKey}">${formattedStatus}</span></td>
            <td>${lastActiveText}</td>
            <td class="actions-cell">
                <button class="row-icon-btn reset-password-btn" data-id="${user.id}" title="Send Password Reset Email" aria-label="Send Password Reset Email">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4"/></svg>
                </button>
                <button class="row-icon-btn edit-user-btn" data-id="${user.id}" title="Edit">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5Z"/></svg>
                </button>
                <button class="row-icon-btn danger delete-user-btn" data-id="${user.id}" title="Remove">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg>
                </button>
            </td>
        `;
        userTableBody.appendChild(tr);
    });

    attachRowActionListeners();
}

function renderPaginatedTable() {
    const totalItems = filteredUsersData.length;
    const totalPages = Math.max(1, Math.ceil(totalItems / itemsPerPage));

    if (currentPage > totalPages) {
        currentPage = totalPages;
    }

    const startIndex = (currentPage - 1) * itemsPerPage;
    const endIndex = Math.min(startIndex + itemsPerPage, totalItems);
    const paginatedSlice = filteredUsersData.slice(startIndex, endIndex);

    renderUsersTable(paginatedSlice);

    if (paginationInfo) {
        paginationInfo.textContent = totalItems === 0 
            ? 'Showing 0 of 0 users' 
            : `Showing ${startIndex + 1}–${endIndex} of ${totalItems} users`;
    }

    if (prevPageBtn) {
        prevPageBtn.disabled = currentPage <= 1;
        prevPageBtn.style.opacity = currentPage <= 1 ? '0.4' : '1';
        prevPageBtn.style.cursor = currentPage <= 1 ? 'not-allowed' : 'pointer';
    }

    if (nextPageBtn) {
        nextPageBtn.disabled = currentPage >= totalPages;
        nextPageBtn.style.opacity = currentPage >= totalPages ? '0.4' : '1';
        nextPageBtn.style.cursor = currentPage >= totalPages ? 'not-allowed' : 'pointer';
    }
}

prevPageBtn?.addEventListener('click', () => {
    if (currentPage > 1) {
        currentPage--;
        renderPaginatedTable();
    }
});

nextPageBtn?.addEventListener('click', () => {
    const totalPages = Math.ceil(filteredUsersData.length / itemsPerPage);
    if (currentPage < totalPages) {
        currentPage++;
        renderPaginatedTable();
    }
});

function updateStats(users) {
    const total = users.length;
    const active = users.filter(u => (u.status || 'active').toLowerCase() === 'active').length;
    const admins = users.filter(u => (u.role || '').toLowerCase().includes('admin')).length;
    const pending = users.filter(u => (u.status || '').toLowerCase() === 'pending').length;

    if (totalUsersStat) totalUsersStat.childNodes[0].nodeValue = `${total} `;
    if (activeNowStat) activeNowStat.childNodes[0].nodeValue = `${active} `;
    if (adminsStat) adminsStat.childNodes[0].nodeValue = `${admins} `;
    if (pendingStat) pendingStat.childNodes[0].nodeValue = `${pending} `;
    if (totalAccountsSub) totalAccountsSub.innerHTML = `<span class="live-dot"></span> ${total} registered accounts`;
}

function applyFilters(resetPage = true) {
    const searchQuery = (globalSearchInput?.value || '').toLowerCase().trim();
    const selectedStatus = (statusFilterSelect?.value || 'all').toLowerCase();
    const selectedRole = (roleFilterSelect?.value || 'all').toLowerCase();
    const selectedBarangay = (barangayFilterSelect?.value || 'all').toLowerCase();

    filteredUsersData = allUsersData.filter(user => {
        const userStatus = (user.status || 'active').toLowerCase();
        const statusMatch = (selectedStatus === 'all') || (userStatus === selectedStatus);

        const userRole = (user.role || '').toLowerCase();
        const roleMatch = (selectedRole === 'all') || userRole.includes(selectedRole);

        const userBarangay = (user.barangay || '').toLowerCase();
        const userStation = (user.assigned_station || '').toLowerCase();
        const barangayMatch = (selectedBarangay === 'all') ||
            userBarangay.includes(selectedBarangay) ||
            userStation.includes(selectedBarangay);

        const fullName = `${user.firstname || ''} ${user.lastname || ''}`.toLowerCase();
        const email = (user.email_address || user.email || '').toLowerCase();
        const username = (user.username || '').toLowerCase();

        const searchMatch = !searchQuery ||
            fullName.includes(searchQuery) ||
            email.includes(searchQuery) ||
            username.includes(searchQuery) ||
            userBarangay.includes(searchQuery) ||
            userStation.includes(searchQuery) ||
            userRole.includes(searchQuery);

        return statusMatch && roleMatch && barangayMatch && searchMatch;
    });

    if (resetPage) {
        currentPage = 1;
    }

    renderPaginatedTable();
}

statusFilterSelect?.addEventListener('change', () => applyFilters(true));
roleFilterSelect?.addEventListener('change', () => applyFilters(true));
barangayFilterSelect?.addEventListener('change', () => applyFilters(true));
globalSearchInput?.addEventListener('input', () => applyFilters(true));

async function fetchUsers(forceRefresh = false) {
    try {
        if (!forceRefresh) {
            const cachedUsers = getCachedData('users_list');
            if (cachedUsers) {
                allUsersData = cachedUsers;
                updateStats(allUsersData);
                applyFilters();
                if (loadingOverlay) loadingOverlay.style.display = 'none';
                if (mainContent) mainContent.style.display = 'block';
                return;
            }
        }

        const querySnapshot = await getDocs(collection(db, "users"));
        allUsersData = [];

        querySnapshot.forEach((docSnap) => {
            allUsersData.push({ id: docSnap.id, ...docSnap.data() });
        });

        setCachedData('users_list', allUsersData, 10);
        updateStats(allUsersData);
        applyFilters();

        if (loadingOverlay) loadingOverlay.style.display = 'none';
        if (mainContent) mainContent.style.display = 'block';
    } catch (error) {
        console.error("Error fetching users:", error);
        userTableBody.innerHTML = `
            <tr>
                <td colspan="6" style="text-align: center; color: var(--danger, #ef4444); padding: 20px;">
                    Failed to load user records from database.
                </td>
            </tr>
        `;
    }
}

function attachRowActionListeners() {
    document.querySelectorAll('.delete-user-btn').forEach(btn => {
        const newBtn = btn.cloneNode(true);
        btn.parentNode.replaceChild(newBtn, btn);

        newBtn.addEventListener('click', async (e) => {
            const userId = e.currentTarget.dataset.id;
            if (confirm("Are you sure you want to remove this user from Firestore?")) {
                try {
                    const userDocRef = doc(db, "users", userId);
                    const userDocSnap = await getDoc(userDocRef);

                    const deletedUserPayload = userDocSnap.data();

                    await deleteDoc(doc(db, "users", userId));

                    const deletingAudit = {
                        userId: auth.currentUser?.uid || "N/A",
                        username: userData.username || userData.email,
                        action: "Delete",
                        timestamp: serverTimestamp(),
                        target: "Users",
                        details: `Administrator ${userData.username || userData.email} deleted user: ${deletedUserPayload.username} (${deletedUserPayload.email_address}).`,
                        role: userData.role || "Administrator",
                        status: "Success"
                    }

                    await addDoc(collection(db, "audit"), deletingAudit);
                    
                    allUsersData = allUsersData.filter(u => u.id !== userId);

                    setCachedData('users_list', allUsersData, 10);
                    invalidateCache('audit_logs');
                    
                    updateStats(allUsersData);
                    applyFilters(false);
                } catch (err) {
                    console.error("Failed to delete user:", err);
                    alert("Failed to delete user record.");
                }
            }
        });
    });

    document.querySelectorAll('.edit-user-btn').forEach(btn => {
        const newBtn = btn.cloneNode(true);
        btn.parentNode.replaceChild(newBtn, btn);

        newBtn.addEventListener('click', (e) => {
            const userId = e.currentTarget.dataset.id;
            const targetUser = allUsersData.find(u => u.id === userId);
            if (targetUser) openEditModal(targetUser);
        });
    });

    document.querySelectorAll('.reset-password-btn').forEach(btn => {
        const newBtn = btn.cloneNode(true);
        btn.parentNode.replaceChild(newBtn, btn);

        newBtn.addEventListener('click', async (e) => {
            const buttonEl = e.currentTarget;
            const userId = buttonEl.dataset.id;
            const targetUser = allUsersData.find(u => u.id === userId);
            const targetEmail = (targetUser?.email_address || targetUser?.email || '').trim();

            if (!targetUser || !targetEmail) {
                alert("This user does not have a valid email address on file.");
                return;
            }

            if (!confirm(`Send a password reset email to ${targetEmail}?`)) {
                return;
            }

            buttonEl.disabled = true;
            try {
                await sendPasswordResetEmail(auth, targetEmail);

                const adminActor = userData.username || userData.email || auth.currentUser?.email || "Administrator";
                await addDoc(collection(db, "audit"), {
                    userId: auth.currentUser?.uid || "N/A",
                    username: adminActor,
                    action: "Password Reset",
                    timestamp: serverTimestamp(),
                    target: "Users",
                    details: `Administrator ${adminActor} sent a password reset email to ${targetUser.username || userId} (${targetEmail}).`,
                    role: userData.role || "Administrator",
                    status: "Success"
                });

                invalidateCache('audit_logs');
                alert(`Password reset email sent to ${targetEmail}.`);
            } catch (err) {
                console.error("Failed to send password reset email:", err);
                alert(`Failed to send password reset email: ${err.message}`);
            } finally {
                buttonEl.disabled = false;
            }
        });
    });
}

onAuthStateChanged(auth, async (user) => {
    if (!user) {
        return;
    }
    try {
        const userDocRef = doc(db, "users", user.uid);
        const userDocSnap = await getDoc(userDocRef);

        if (!userDocSnap.exists()) {
            console.error("No user profile record found for this account.");
            alert("Account profile not found in database.");
            return;
        }

        userData = userDocSnap.data();
        await fetchUsers();
    } catch (err) {
        console.error("Auth initialization error:", err);
    }
});

toggles.forEach(btn => {
    btn.addEventListener('click', () => {
        toggles.forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        currentFilter = btn.dataset.filter;
        applyFilters();
    });
});

const closeProfileMenu = () => {
    if (profileMenu && profileToggle) {
        profileMenu.classList.remove('open');
        profileToggle.setAttribute('aria-expanded', 'false');
    }
};

if (profileToggle && profileMenu) {
    profileToggle.addEventListener('click', (e) => {
        e.stopPropagation();
        const isOpen = profileMenu.classList.toggle('open');
        profileToggle.setAttribute('aria-expanded', String(isOpen));
    });

    document.addEventListener('click', (e) => {
        if (!profileMenu.contains(e.target)) closeProfileMenu();
    });

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') closeProfileMenu();
    });
}

function openEditModal(user) {
    document.getElementById('editUserId').value = user.id || '';
    document.getElementById('editFirstname').value = user.firstname || '';
    document.getElementById('editLastname').value = user.lastname || '';
    document.getElementById('editPhone').value = user.phone_no || '';
    document.getElementById('editRegion').value = user.region || '';
    document.getElementById('editProvince').value = user.province || '';
    document.getElementById('editCity').value = user.city || '';
    document.getElementById('editBarangay').value = user.barangay || '';
    document.getElementById('editStatus').value = (user.status || '').toLowerCase();

    if (editUserModal) editUserModal.style.display = 'flex';
}

function closeEditModal() {
    if (editUserModal) editUserModal.style.display = 'none';
    if (editUserForm) editUserForm.reset();
}

editUserForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!validateForm(editUserForm)) return;
    if (!validatePhilippinePhoneInput(editPhoneInput, false)) return;

    const userId = document.getElementById('editUserId').value;
    const updatedPayload = {
        firstname: document.getElementById('editFirstname').value.trim(),
        lastname: document.getElementById('editLastname').value.trim(),
        phone_no: editPhoneInput.value.trim(),
        region: document.getElementById('editRegion').value,
        province: document.getElementById('editProvince').value,
        city: document.getElementById('editCity').value,
        barangay: document.getElementById('editBarangay').value,
        status: document.getElementById('editStatus').value,
        updated_at: serverTimestamp()
    };

    const saveBtn = document.getElementById('saveEditBtn');
    if (saveBtn) {
        saveBtn.disabled = true;
        saveBtn.innerText = 'Saving...';
    }

    try {
        const userDocRef = doc(db, "users", userId);
        await updateDoc(userDocRef, updatedPayload);

        const index = allUsersData.findIndex(u => u.id === userId);
        if (index !== -1) {
            allUsersData[index] = { ...allUsersData[index], ...updatedPayload };
        }

        setCachedData('users_list', allUsersData, 10);
        invalidateCache('audit_logs');

        updateStats(allUsersData);
        applyFilters(false);
        closeEditModal();

        const editAudit = {
            userId: auth.currentUser?.uid || "N/A",
            username: userData.username || userData.email,
            action: "Update",
            timestamp: serverTimestamp(),
            target: "Users",
            details: `Administrator ${userData.username || userData.email} updated user details: ${allUsersData[index].username} (${allUsersData[index].email_address}).`,
            role: userData.role || "Administrator",
            status: "Success"
        }

        await addDoc(collection(db, "audit"), editAudit);


    } catch (err) {
        console.error("Error updating user document:", err);
        alert("Failed to update user record.");
    } finally {
        if (saveBtn) {
            saveBtn.disabled = false;
            saveBtn.innerText = 'Save Changes';
        }
    }
});

closeEditModalBtn?.addEventListener('click', closeEditModal);
cancelEditBtn?.addEventListener('click', closeEditModal);

function openAddModal() {
    if (addUserModal) addUserModal.style.display = 'flex';
}

function closeAddModal() {
    if (addUserModal) {
        addUserModal.style.display = 'none';
        addUserForm.reset();
    }
}

addUserBtn?.addEventListener('click', openAddModal);
closeAddModalBtn?.addEventListener('click', closeAddModal);
cancelAddBtn?.addEventListener('click', closeAddModal);

addUserForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!validateForm(addUserForm)) return;
    if (!validatePhilippinePhoneInput(addPhoneInput, false)) return;

    const saveAddBtn = document.getElementById('saveAddBtn');
    if (saveAddBtn) {
        saveAddBtn.disabled = true;
        saveAddBtn.innerText = 'Creating...';
    }

    const firstName = document.getElementById('addFirstname').value.trim();
    const lastName = document.getElementById('addLastname').value.trim();
    const role = document.getElementById('addRole').value;
    const password = createPassword();
    let email;
    let isGeneratedEmail = false;
    try {
        const resolved = resolveUserEmail(addEmailInput?.value, firstName, lastName);
        email = resolved.email;
        isGeneratedEmail = resolved.generated;
    } catch (validationErr) {
        addEmailInput?.setCustomValidity(validationErr.message);
        addEmailInput?.reportValidity();
        if (saveAddBtn) {
            saveAddBtn.disabled = false;
            saveAddBtn.innerText = 'Create User';
        }
        return;
    }
    addEmailInput?.setCustomValidity('');

    try {
        const userCredential = await createUserWithEmailAndPassword(secondaryAuth, email, password);
        const newUid = userCredential.user.uid;

        await signOut(secondaryAuth);

        const newUserPayload = {
            username: createUsername(firstName, lastName, role),
            firstname: firstName,
            lastname: lastName,
            email_address: email,
            phone_no: addPhoneInput.value.trim(),
            role: role,
            region: document.getElementById('region-text').value,
            province: document.getElementById('province-text').value,
            city: document.getElementById('city-text').value,
            barangay: document.getElementById('barangay-text').value,
            status: "pending",
            date_joined: serverTimestamp(),
            last_login: null
        };

        await setDoc(doc(db, "users", newUid), newUserPayload);

        allUsersData.unshift({
            id: newUid,
            ...newUserPayload
        });

        setCachedData('users_list', allUsersData, 10);
        invalidateCache('audit_logs');

        updateStats(allUsersData);
        applyFilters(true);
        closeAddModal();
        addUserForm.reset();

        const adminUser = auth.currentUser?.email || "Administrator";

        const addingAudit = {
            userId: auth.currentUser?.uid || "N/A",
            username: userData.username || userData.email,
            action: "Add",
            timestamp: serverTimestamp(),
            target: "Users",
            details: `Administrator ${adminUser} added a new user: ${newUserPayload.username} (${newUserPayload.email_address}).`,
            role: userData.role || "Administrator",
            status: "Success"
        }

        await addDoc(collection(db, "audit"), addingAudit);

        showSuccessModal(email, password, isGeneratedEmail);

    } catch (err) {
        console.error("Error creating user in Auth/Firestore:", err);
        alert(`Failed to create user: ${err.message}`);
    } finally {
        if (saveAddBtn) {
            saveAddBtn.disabled = false;
            saveAddBtn.innerText = 'Create User';
        }
    }
});

function createPassword() {
    const charset = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!@#$%^&*()_+~`|}{[]:;?><,./-=";
    let password = "";
    const passwordLength = 12;

    const randomValues = new Uint32Array(passwordLength);

    window.crypto.getRandomValues(randomValues);

    for (let i = 0; i < passwordLength; i++) {
        password += charset[randomValues[i] % charset.length];
    }

    return password;
}

function createEmail(firstName, lastName, domain = "gmail.com") {
  const cleanFirst = firstName.trim().toLowerCase();
  const cleanLast = lastName.trim().toLowerCase().replace(/\s+/g, '');
  
  const firstNamesArray = cleanFirst.split(/\s+/);
  
  const firstInitials = firstNamesArray.map(name => name[0]).join('');

  const emailUsername = `${firstInitials}${cleanLast}`;
  
  return `${emailUsername}@${domain}`;
}

function createUsername(firstName, lastName, role) {
    const cleanFirst = firstName.trim().toLowerCase();
    const cleanLast = lastName.trim().toLowerCase().replace(/\s+/g, '');

    const firstNamesArray = cleanFirst.split(/\s+/);

    const firstInitials = firstNamesArray.map(name => name[0]).join('');

    return `${firstInitials}${cleanLast}_${role.toLowerCase()}`;
}

function resolveUserEmail(rawEmail, firstName, lastName) {
    const cleaned = (rawEmail || '').trim().toLowerCase();
    if (!cleaned) {
        return { email: createEmail(firstName, lastName), generated: true };
    }
    if (!EMAIL_REGEX.test(cleaned)) {
        throw new Error("Please enter a valid email address or leave it blank to auto-generate.");
    }
    return { email: cleaned, generated: false };
}

function showSuccessModal(email, password, isGeneratedEmail = true) {
    const emailLabel = document.querySelector('#userSuccessModal label');
    if (emailLabel) {
        emailLabel.textContent = isGeneratedEmail ? 'Generated Email' : 'Account Email';
    }
    document.getElementById('createdEmailDisplay').value = email;
    document.getElementById('createdPasswordDisplay').value = password;
    
    const copyBtn = document.getElementById('copyPasswordBtn');
    copyBtn.innerText = 'Copy Password';
    
    document.getElementById('userSuccessModal').style.display = 'flex';
}

function closeSuccessModal() {
    document.getElementById('userSuccessModal').style.display = 'none';
}

document.getElementById('closeSuccessModalBtn')?.addEventListener('click', closeSuccessModal);
document.getElementById('doneSuccessBtn')?.addEventListener('click', closeSuccessModal);

document.getElementById('copyPasswordBtn')?.addEventListener('click', async () => {
    const passwordInput = document.getElementById('createdPasswordDisplay');
    const copyBtn = document.getElementById('copyPasswordBtn');

    try {
        await navigator.clipboard.writeText(passwordInput.value);
        copyBtn.innerText = 'Copied!';
        setTimeout(() => {
            copyBtn.innerText = 'Copy Password';
        }, 2500);
    } catch (err) {
        passwordInput.select();
        document.execCommand('copy');
        copyBtn.innerText = 'Copied!';
    }
});