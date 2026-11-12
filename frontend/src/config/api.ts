const DEV_API_BASE = 'http://localhost:5000/api';
const PROD_API_BASE = 'https://darkgrey-wolf-498785.hostingersite.com/api';

const rawEnvUrl = (import.meta.env.VITE_API_URL as string | undefined)?.trim();

/**
 * Shared API base URL used across all frontend services and contexts.
 * Resolves to the local Express server in development and the Hostinger API in production builds.
 */
export const API_BASE = rawEnvUrl
  ? rawEnvUrl.replace(/\/+$/, '')
  : import.meta.env.MODE === 'development'
    ? DEV_API_BASE
    : PROD_API_BASE;
