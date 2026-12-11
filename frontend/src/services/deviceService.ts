/**
 * Device Fingerprinting & Binding Service
 * Generates and stores a unique device ID to enforce the "1 Device per Employee" anti-proxy rule.
 * Uses persistent multi-tier storage (LocalStorage + 10-year Cookie) to survive WebClip reloads and cache flushes.
 */
import { getPersistentItem, setPersistentItem } from '../utils/persistentStorage';

const DEVICE_ID_KEY = 'thrm_registered_device_id';
const DEVICE_NAME_KEY = 'thrm_registered_device_name';

export function getOrCreateDeviceId(): string {
  let deviceId = getPersistentItem(DEVICE_ID_KEY);
  if (!deviceId) {
    // Unguessable: the device ID is half of the PIN-unlock credential
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    const randomHex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    deviceId = `dev-${Date.now().toString(36)}-${randomHex}`;
    setPersistentItem(DEVICE_ID_KEY, deviceId);
  }
  return deviceId;
}

export function getDeviceName(): string {
  let cachedName = getPersistentItem(DEVICE_NAME_KEY);
  if (cachedName) return cachedName;

  const ua = navigator.userAgent;
  let name = 'Web Browser';

  if (/iPhone/i.test(ua)) {
    name = 'Apple iPhone';
  } else if (/iPad/i.test(ua)) {
    name = 'Apple iPad';
  } else if (/Android/i.test(ua)) {
    name = 'Android Smartphone';
  } else if (/Macintosh|Mac OS X/i.test(ua)) {
    name = 'MacBook / MacOS';
  } else if (/Windows/i.test(ua)) {
    name = 'Windows PC';
  } else if (/Linux/i.test(ua)) {
    name = 'Linux Device';
  }

  // Detect Browser
  if (/Chrome/i.test(ua) && !/Edg/i.test(ua)) {
    name += ' (Chrome)';
  } else if (/Safari/i.test(ua) && !/Chrome/i.test(ua)) {
    name += ' (Safari)';
  } else if (/Firefox/i.test(ua)) {
    name += ' (Firefox)';
  } else if (/Edg/i.test(ua)) {
    name += ' (Edge)';
  }

  setPersistentItem(DEVICE_NAME_KEY, name);
  return name;
}

