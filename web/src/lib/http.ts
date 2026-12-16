import "server-only";
import { assertSameOrigin, getUser, loginUrl, type SessionUser } from "@/lib/auth";
import { env } from "@/lib/env";

export function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

export function error(status: number, message: string, extra: Record<string, unknown> = {}) {
  return json({ error: message, ...extra }, status);
}

/** Exige login; em rotas que mudam estado (`mutating`) também exige mesma origem (anti-CSRF). */
export async function requireUser(opts: { mutating?: boolean } = {}): Promise<SessionUser | Response> {
  if (opts.mutating && !(await assertSameOrigin())) return error(403, "Origem da requisição não permitida.");
  const user = await getUser();
  if (!user) return error(401, "Faça login com sua conta Perturbados.", { login_url: loginUrl(env().APP_URL) });
  return user;
}
