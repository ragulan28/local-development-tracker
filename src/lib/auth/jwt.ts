import crypto from 'crypto';
import jwt from 'jsonwebtoken';

declare global {
  var _ephemeralJwtSecret: string | undefined;
  var _revokedTokenJtis: Map<string, number> | undefined;
}

function getJwtSecret(): string {
  if (process.env.JWT_SECRET && process.env.JWT_SECRET.trim().length >= 32) {
    return process.env.JWT_SECRET.trim();
  }
  if (!global._ephemeralJwtSecret) {
    global._ephemeralJwtSecret = crypto.randomBytes(32).toString('hex');
  }
  return global._ephemeralJwtSecret;
}

function getRevocationStore(): Map<string, number> {
  if (!global._revokedTokenJtis) {
    global._revokedTokenJtis = new Map();
  }
  return global._revokedTokenJtis;
}

export interface SessionTokenPayload {
  sub: string; // user.id (UUID)
  jti: string;
  authMethod: 'CREDENTIALS' | 'FIREBASE';
  iat?: number;
  exp?: number;
}

const SESSION_EXPIRY_SECONDS = 60 * 60 * 8; // 8 hours

export function signSessionToken(userId: string, authMethod: 'CREDENTIALS' | 'FIREBASE'): {
  token: string;
  expiresAt: string;
  jti: string;
} {
  const jti = crypto.randomUUID();
  const payload: SessionTokenPayload = {
    sub: userId,
    jti,
    authMethod,
  };
  const token = jwt.sign(payload, getJwtSecret(), {
    algorithm: 'HS256',
    expiresIn: SESSION_EXPIRY_SECONDS,
    issuer: 'npp-development-ai',
  });
  const expiresAt = new Date(Date.now() + SESSION_EXPIRY_SECONDS * 1000).toISOString();
  return { token, expiresAt, jti };
}

export function verifySessionToken(token: string): SessionTokenPayload | null {
  try {
    const decoded = jwt.verify(token, getJwtSecret(), {
      algorithms: ['HS256'],
      issuer: 'npp-development-ai',
    }) as SessionTokenPayload;

    if (!decoded?.sub || !decoded?.jti) {
      return null;
    }

    const store = getRevocationStore();
    if (store.has(decoded.jti)) {
      return null;
    }

    return decoded;
  } catch {
    return null;
  }
}

export function revokeSessionToken(jti: string, expSeconds?: number): void {
  const store = getRevocationStore();
  const now = Date.now();
  // Prune expired revocations opportunistically
  for (const [key, expiresMs] of store.entries()) {
    if (expiresMs <= now) {
      store.delete(key);
    }
  }
  store.set(jti, expSeconds ? expSeconds * 1000 : now + SESSION_EXPIRY_SECONDS * 1000);
}
