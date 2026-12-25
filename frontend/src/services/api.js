import axios from "axios";
import { AUTH_EVENTS } from "../constants/events";

const TOKEN_KEY = "quorum_access_token";
const REFRESH_KEY = "quorum_refresh_token";

let inMemoryToken = null;
let inMemoryRefresh = null;

export const getAccessToken = () => {
  if (inMemoryToken) return inMemoryToken;
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
};

export const getRefreshToken = () => {
  if (inMemoryRefresh) return inMemoryRefresh;
  try {
    return localStorage.getItem(REFRESH_KEY);
  } catch {
    return null;
  }
};

export const setAuthTokens = ({ access, refresh }) => {
  if (access) {
    inMemoryToken = access;
    try {
      localStorage.setItem(TOKEN_KEY, access);
    } catch {
      // Ignore storage errors in private mode
    }
  }
  if (refresh) {
    inMemoryRefresh = refresh;
    try {
      localStorage.setItem(REFRESH_KEY, refresh);
    } catch {
      // Ignore storage errors
    }
  }
};

export const clearAuthTokens = () => {
  inMemoryToken = null;
  inMemoryRefresh = null;
  try {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(REFRESH_KEY);
  } catch {
    // Ignore storage errors
  }
};

const API = axios.create({
  baseURL: import.meta.env.VITE_API_URL || "/api",
  // 15s timeout prevents infinite spinners on congested 2G/3G campus networks
  // and lets offline scan queuing trigger cleanly when the link drops.
  timeout: 15000,
  // Always send cookies (HTTPOnly access_token + refresh_token) with every request
  withCredentials: true,
});

// Dual-auth: Attach Authorization header if access token exists (vital for iOS Safari ITP cross-site)
API.interceptors.request.use(
  (config) => {
    const token = getAccessToken();
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => Promise.reject(error)
);

// Flag to prevent multiple simultaneous refresh attempts
let isRefreshing = false;
let failedQueue = [];

const processQueue = (error, token = null) => {
  failedQueue.forEach((prom) => {
    if (error) prom.reject(error);
    else prom.resolve(token);
  });
  failedQueue = [];
};

// Auto-refresh on 401 — sends refresh token via both cookie & body for iOS compatibility
API.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config;
    if (!originalRequest) return Promise.reject(error);

    const status = error.response?.status;
    const url = originalRequest.url || "";
    const method = (originalRequest.method || "get").toLowerCase();

    // Slow-3G / Railway wake-up resilience: safely retry idempotent GET requests once
    // on transient network drops, timeouts, or 502/503/504 gateway wake-up responses.
    const isCanceled =
      error.code === "ERR_CANCELED" ||
      error.name === "CanceledError" ||
      error.name === "AbortError" ||
      Boolean(originalRequest.signal?.aborted);
    const isTransientNetworkError =
      !isCanceled &&
      (!error.response || error.code === "ECONNABORTED" || status === 502 || status === 503 || status === 504);

    if (method === "get" && isTransientNetworkError && !originalRequest._netRetry) {
      originalRequest._netRetry = true;
      await new Promise((resolve) => setTimeout(resolve, 500));
      if (originalRequest.signal?.aborted) {
        return Promise.reject(error);
      }
      return API(originalRequest);
    }

    const isRefreshEndpoint = url.includes("/auth/refresh/");
    const isAuthEndpoint =
      url.includes("/auth/login/") ||
      url.includes("/auth/refresh/") ||
      url.includes("/auth/logout/") ||
      url.includes("/auth/verify-email/") ||
      url.includes("/auth/send-otp/") ||
      url.includes("/auth/reset-password/") ||
      url.includes("/auth/webauthn/");

    // If the refresh endpoint itself failed (400 = bad/expired token, 401 = blacklisted) → force logout
    if (isRefreshEndpoint && (status === 400 || status === 401 || status === 403)) {
      isRefreshing = false;
      clearAuthTokens();
      processQueue(error, null);
      window.dispatchEvent(new Event(AUTH_EVENTS.LOGOUT));
      return Promise.reject(error);
    }

    // Do NOT intercept auth endpoints (login, OTP, webauthn, etc.) for auto-refresh
    if (isAuthEndpoint) {
      return Promise.reject(error);
    }

    if (status === 401 && !originalRequest._retry) {
      if (isRefreshing) {
        // Queue this request until the in-flight refresh completes
        return new Promise((resolve, reject) => {
          failedQueue.push({ resolve, reject });
        })
          .then((token) => {
            if (token) {
              originalRequest.headers.Authorization = `Bearer ${token}`;
            }
            return API(originalRequest);
          })
          .catch((err) => Promise.reject(err));
      }

      originalRequest._retry = true;
      isRefreshing = true;

      try {
        const refresh = getRefreshToken();
        // POST to refresh — cookies are sent automatically, and refresh body is sent for iOS Safari
        const res = await axios.post(
          `${import.meta.env.VITE_API_URL || "/api"}/auth/refresh/`,
          refresh ? { refresh } : {},
          { withCredentials: true, timeout: 15000 }
        );

        const newAccess = res.data?.access;
        const newRefresh = res.data?.refresh || refresh;
        if (newAccess) {
          setAuthTokens({ access: newAccess, refresh: newRefresh });
          originalRequest.headers.Authorization = `Bearer ${newAccess}`;
        }

        processQueue(null, newAccess);
        return API(originalRequest);
      } catch (refreshError) {
        clearAuthTokens();
        processQueue(refreshError, null);
        window.dispatchEvent(new Event(AUTH_EVENTS.LOGOUT));
        return Promise.reject(refreshError);
      } finally {
        isRefreshing = false;
      }
    }

    return Promise.reject(error);
  }
);

export default API;
