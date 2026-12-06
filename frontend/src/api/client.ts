import type {
  BenchmarkResult,
  MeshData,
  MeshRequest,
  SolveRequest,
  SolveResponse,
} from '../types/fea';

/** Base URL for the FastAPI backend. Empty string uses the Vite dev-server proxy (/api -> :8000). */
const API_BASE: string = import.meta.env.VITE_API_BASE ?? '';

export class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

interface ValidationDetail {
  loc?: (string | number)[];
  msg?: string;
}

function formatDetail(detail: unknown): string | null {
  if (typeof detail === 'string') return detail;
  if (Array.isArray(detail)) {
    return detail
      .map((d: ValidationDetail) => {
        const loc = Array.isArray(d.loc) ? d.loc.filter((p) => p !== 'body').join('.') : '';
        return loc ? `${loc}: ${d.msg ?? 'invalid value'}` : (d.msg ?? 'invalid value');
      })
      .join('; ');
  }
  return null;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      ...init,
      headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    });
  } catch {
    throw new ApiError(
      'Cannot reach the FEA backend. Start it with: .venv\\Scripts\\python.exe -m uvicorn backend.main:app --port 8000',
      0,
    );
  }

  if (!res.ok) {
    let message = `Request failed (HTTP ${res.status})`;
    try {
      const body: unknown = await res.json();
      if (body && typeof body === 'object' && 'detail' in body) {
        message = formatDetail((body as { detail: unknown }).detail) ?? message;
      }
    } catch {
      /* non-JSON error body */
    }
    throw new ApiError(message, res.status);
  }
  return (await res.json()) as T;
}

export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

export const api = {
  health: () => request<{ status: string }>('/api/health'),
  mesh: (req: MeshRequest) =>
    request<MeshData>('/api/mesh', { method: 'POST', body: JSON.stringify(req) }),
  solve: (req: SolveRequest) =>
    request<SolveResponse>('/api/solve', { method: 'POST', body: JSON.stringify(req) }),
  benchmarks: () => request<BenchmarkResult[]>('/api/benchmarks'),
  benchmark: (id: string) => request<BenchmarkResult>(`/api/benchmarks/${encodeURIComponent(id)}`),
};
