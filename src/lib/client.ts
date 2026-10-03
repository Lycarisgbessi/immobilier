// Client d'API typé
export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function handle<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let message = `Erreur ${res.status}`;
    try {
      const data = await res.json();
      if (data?.error) message = data.error;
    } catch {
      /* ignore */
    }
    throw new ApiError(message, res.status);
  }
  return res.json() as Promise<T>;
}

export async function apiGet<T>(path: string): Promise<T> {
  return handle<T>(await fetch(path, { cache: "no-store" }));
}

export async function apiSend<T>(
  path: string,
  method: "POST" | "PATCH" | "PUT" | "DELETE",
  body?: unknown
): Promise<T> {
  return handle<T>(
    await fetch(path, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  );
}

export const apiPost = <T>(path: string, body?: unknown) => apiSend<T>(path, "POST", body);
export const apiPatch = <T>(path: string, body?: unknown) => apiSend<T>(path, "PATCH", body);
export const apiPut = <T>(path: string, body?: unknown) => apiSend<T>(path, "PUT", body);
export const apiDelete = <T>(path: string) => apiSend<T>(path, "DELETE");
