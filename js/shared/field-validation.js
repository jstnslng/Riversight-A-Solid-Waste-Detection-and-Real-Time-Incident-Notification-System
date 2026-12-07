export function setFieldValidation(input, isValid, message) {
    if (!input) return false;
    input.setCustomValidity(isValid ? "" : message);
    input.reportValidity();
    return isValid;
}

export function validateForm(form) {
    if (!form) return false;
    form.querySelectorAll("input, select, textarea").forEach((field) => {
        if (field.type !== "hidden") field.setCustomValidity("");
    });
    if (!form.checkValidity()) {
        form.reportValidity();
        return false;
    }
    return true;
}

export function validateEmailInput(input) {
    const value = input?.value.trim() || "";
    return setFieldValidation(
        input,
        /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value),
        "Enter a valid email address."
    );
}

export function validatePhoneInput(input, required = false) {
    if (!input) return false;
    const value = input.value.trim();
    if (!value) return setFieldValidation(input, !required, "Enter a phone number.");
    return setFieldValidation(
        input,
        /^\+?[0-9\s()-]{7,18}$/.test(value) && value.replace(/\D/g, "").length >= 7,
        "Enter a valid phone number."
    );
}

export function validateTextInput(input, minLength = 1, maxLength = 100) {
    if (!input) return false;
    const value = input.value.trim();
    return setFieldValidation(
        input,
        value.length >= minLength && value.length <= maxLength,
        `Enter at least ${minLength} character(s), with no more than ${maxLength}.`
    );
}

export function validateIPv4Input(input) {
    if (!input) return false;
    const value = input.value.trim();
    const valid = /^(\d{1,3}\.){3}\d{1,3}$/.test(value)
        && value.split(".").every((part) => Number(part) <= 255);
    return setFieldValidation(input, valid, "Enter a valid IPv4 address.");
}
