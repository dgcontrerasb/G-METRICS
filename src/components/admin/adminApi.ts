export type AdminHeaders = (pin?: string, includeJson?: boolean, idempotent?: boolean) => Record<string, string>;

/** Manda una acción al servidor y solo devuelve bien si el servidor la confirmó. */
export async function adminRequest<T = Record<string, any>>(
  headers: AdminHeaders, url: string, body?: unknown, method = 'POST'
): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
  try {
    const res = await fetch(url, {
      method,
      credentials: 'include',
      headers: headers('', body !== undefined, method !== 'GET'),
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.success) return { ok: true, data };
    return { ok: false, error: data.error || data.message || 'El servidor no hizo el cambio.' };
  } catch {
    return { ok: false, error: 'No hay conexión con el servidor.' };
  }
}
