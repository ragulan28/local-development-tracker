// In-memory session token store (never stored in localStorage or sessionStorage)
let sessionToken: string | null = null;

export function setInMemoryToken(token: string | null) {
  sessionToken = token;
}

export function getInMemoryToken(): string | null {
  return sessionToken;
}

export class ApiError extends Error {
  status: number;
  code?: string;
  data?: Record<string, unknown> | null;

  constructor(message: string, status: number, data?: Record<string, unknown> | null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = typeof data?.code === 'string' ? data.code : undefined;
    this.data = data ?? null;
  }
}

export async function apiFetch<T>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
  } = {}
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Requested-With': 'XMLHttpRequest',
  };
  if (sessionToken) {
    // Use X-Session-Token instead of Authorization: Bearer so Cloud Run / preview proxies
    // do not mistake the app's custom session JWT for a Google IAM OIDC token and return 403.
    headers['X-Session-Token'] = sessionToken;
  }

  const res = await fetch(path, {
    method: options.method || 'GET',
    credentials: 'include',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const contentType = res.headers.get('content-type') || '';
  const isJson = contentType.includes('application/json');
  const data = isJson ? await res.json().catch(() => null) : null;

  if (!res.ok) {
    throw new ApiError(
      typeof data?.error === 'string'
        ? data.error
        : `Request failed (${res.status}). Please try again.`,
      res.status,
      data && typeof data === 'object' ? (data as Record<string, unknown>) : null
    );
  }
  if (data === null) {
    throw new ApiError(
      'Server returned an unexpected response while starting up. Please try again in a moment.',
      res.status
    );
  }
  return data as T;
}

export async function apiDownloadFile(path: string, fallbackFileName: string): Promise<void> {
  const headers: Record<string, string> = {
    'X-Requested-With': 'XMLHttpRequest',
  };
  if (sessionToken) {
    headers['X-Session-Token'] = sessionToken;
  }

  const res = await fetch(path, {
    method: 'GET',
    credentials: 'include',
    headers,
  });

  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    throw new Error(
      typeof errBody?.error === 'string' ? errBody.error : `Download failed (${res.status})`
    );
  }

  const blob = await res.blob();
  const disposition = res.headers.get('Content-Disposition') || '';
  const match = disposition.match(/filename="([^"]+)"/);
  const fileName = match?.[1] || fallbackFileName;

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function apiPostDownloadFile(
  path: string,
  body: unknown,
  fallbackFileName: string
): Promise<void> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Requested-With': 'XMLHttpRequest',
  };
  if (sessionToken) {
    headers['X-Session-Token'] = sessionToken;
  }

  const res = await fetch(path, {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    throw new Error(
      typeof errBody?.error === 'string' ? errBody.error : `Export failed (${res.status})`
    );
  }

  const blob = await res.blob();
  const disposition = res.headers.get('Content-Disposition') || '';
  const match = disposition.match(/filename="([^"]+)"/);
  const fileName = match?.[1] || fallbackFileName;

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function apiFetchBlobUrl(path: string): Promise<string> {
  const headers: Record<string, string> = {
    'X-Requested-With': 'XMLHttpRequest',
  };
  if (sessionToken) {
    headers['X-Session-Token'] = sessionToken;
  }

  const res = await fetch(path, {
    method: 'GET',
    credentials: 'include',
    headers,
  });

  if (!res.ok) {
    throw new Error(`Could not load media (${res.status})`);
  }
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}


