// js/shared/cache.js
const CACHE_PREFIX = 'riversight_cache_';

/**
 * Save data to sessionStorage with a Time-To-Live (default: 5 minutes)
 */
export function setCachedData(key, data, ttlMinutes = 5) {
    try {
        const record = {
            expiresAt: Date.now() + ttlMinutes * 60 * 1000,
            payload: data
        };
        sessionStorage.setItem(CACHE_PREFIX + key, JSON.stringify(record));
    } catch (e) {
        console.warn('Cache write failed (storage may be full):', e);
    }
}

/**
 * Retrieve cached data if it exists and hasn't expired
 */
export function getCachedData(key) {
    try {
        const raw = sessionStorage.getItem(CACHE_PREFIX + key);
        if (!raw) return null;

        const record = JSON.parse(raw);
        if (Date.now() > record.expiresAt) {
            sessionStorage.removeItem(CACHE_PREFIX + key);
            return null;
        }
        return record.payload;
    } catch (e) {
        return null;
    }
}

/**
 * Clear a specific cache key (call this on Add, Edit, Delete, or Manual Refresh)
 */
export function invalidateCache(key) {
    sessionStorage.removeItem(CACHE_PREFIX + key);
}