import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import dotenv from 'dotenv';

dotenv.config();

/**
 * JWT signing secret.
 * Must come from the JWT_SECRET environment variable. If it is missing we generate a random
 * per-process secret instead of falling back to a value committed to the repository (which would
 * let anyone forge tokens). A random secret means everyone is signed out on each server restart,
 * so always set JWT_SECRET in production.
 */
const envSecret = (process.env.JWT_SECRET || '').trim();
if (!envSecret) {
  console.warn(
    '⚠️ [Security] JWT_SECRET is not set. Using a random per-process secret — all sessions will be ' +
      'invalidated whenever the server restarts. Set JWT_SECRET (32+ random characters) in the server environment.'
  );
}
export const JWT_SECRET: jwt.Secret = envSecret || crypto.randomBytes(48).toString('hex');

export const JWT_EXPIRES_IN = '30d';

export interface TokenPayload {
  id: string;
  companyId?: string | null;
  email?: string;
  deviceId?: string | null;
}

export function signAuthToken(payload: TokenPayload): string {
  return jwt.sign(payload, JWT_SECRET, { expiresIn: JWT_EXPIRES_IN });
}

export function verifyAuthToken(token: string): TokenPayload | null {
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    if (decoded && typeof decoded === 'object' && typeof (decoded as any).id === 'string') {
      return decoded as TokenPayload;
    }
    return null;
  } catch {
    return null;
  }
}
