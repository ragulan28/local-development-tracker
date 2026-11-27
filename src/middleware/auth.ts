import type { Request, Response, NextFunction } from 'express';
import { verifySessionToken } from '../lib/auth/jwt.ts';
import {
  type AuthenticatedUserProfile,
  loadUserProfileWithAssignments,
} from '../modules/authentication/auth.service.ts';

export interface AuthRequest extends Request {
  authUser?: AuthenticatedUserProfile;
  tokenJti?: string;
  tokenExp?: number;
}

export function getClientIp(req: Request): string | null {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length > 0) {
    return forwarded.split(',')[0].trim();
  }
  return req.socket.remoteAddress ?? null;
}

/**
 * Mandatory server-side authentication middleware.
 * Never trusts role or geographic scope headers from the browser — always re-hydrates
 * active role assignments and account status from PostgreSQL.
 */
function extractSessionToken(req: Request): string | null {
  const customHeader = req.headers['x-session-token'];
  if (typeof customHeader === 'string' && customHeader.trim().length > 0) {
    return customHeader.trim();
  }
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const bearerToken = authHeader.slice('Bearer '.length).trim();
    return bearerToken.length > 0 ? bearerToken : null;
  }
  return null;
}

export async function requireAuth(req: AuthRequest, res: Response, next: NextFunction) {
  const token = extractSessionToken(req);
  if (!token) {
    return res.status(401).json({ error: 'Authentication required.' });
  }

  const payload = verifySessionToken(token);
  if (!payload) {
    return res.status(401).json({ error: 'Session is invalid or expired. Please sign in again.' });
  }

  try {
    const profile = await loadUserProfileWithAssignments(payload.sub);
    if (!profile) {
      return res.status(401).json({ error: 'Account not found.' });
    }
    if (!profile.isActive) {
      return res.status(403).json({ error: 'Account is deactivated.' });
    }

    req.authUser = profile;
    req.tokenJti = payload.jti;
    req.tokenExp = payload.exp;
    next();
  } catch (error) {
    console.error('Authentication middleware error:', error);
    return res.status(500).json({ error: 'Could not verify session.' });
  }
}
