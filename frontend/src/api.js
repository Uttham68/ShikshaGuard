import axios from 'axios';

const AUTH_STORAGE_KEYS = ['token', 'role', 'full_name', 'school_pseudocode'];

export function clearAuthStorage() {
    AUTH_STORAGE_KEYS.forEach((key) => localStorage.removeItem(key));
}

const api = axios.create({
    baseURL: import.meta.env.VITE_API_URL || '',
    timeout: 30000,
    headers: {
        'Content-Type': 'application/json',
        'Bypass-Tunnel-Reminder': 'true',
    },
});

// Automatically inject JWT Token if it exists in localStorage
api.interceptors.request.use(
    (config) => {
        const token = localStorage.getItem('token');
        if (token) {
            config.headers.Authorization = `Bearer ${token}`;
        }
        return config;
    },
    (error) => Promise.reject(error)
);

// Handle expired/invalid tokens globally (except login endpoint)
api.interceptors.response.use(
    (response) => response,
    (error) => {
        const status = error.response?.status;
        const reqUrl = error.config?.url || '';
        if (status === 401 && !reqUrl.includes('/auth/login')) {
            clearAuthStorage();
            window.dispatchEvent(new Event('auth:expired'));
        }
        return Promise.reject(error);
    }
);

export default api;
