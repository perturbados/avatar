import "server-only";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { cookies, headers } from "next/headers";
import { env } from "@/lib/env";

/**
 * Autenticação pelo SSO do ecossistema (admin-perturbados, ver README de lá):
 * - o login acontece em AUTH_BASE_URL, que grava o cookie HttpOnly `perturbados_session`
 *   (JWT RS256) em Domain=.perturbados.com.br;
 * - aqui o cookie é validado localmente via JWKS (iss/aud/alg conferidos);
 * - ações sensíveis (pedido grátis de admin) também passam por /introspect em tempo real,
 *   para que admins bloqueados ou rebaixados percam o acesso na hora.
 */

export type Role = "admin" | "perturbado" | "guest";
export type SessionUser = {
  id: string; // claims.sub: ID estável (não use e-mail como chave)
  email: string;
  name: string;
  role: Role;
  is_admin: boolean;
  is_perturbado: boolean;
};

type Claims = SessionUser & { sub: string };

/** Dono do projeto (ADMIN_OWNER): o único admin que pode gerar sem pagar. */
export function isOwner(user: SessionUser | null) {
  if (!user?.is_admin) return false;
  const owners = env()
    .ADMIN_OWNER.split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return (
    owners.includes(user.email.toLowerCase()) ||
    owners.includes(user.id.toLowerCase())
  );
}

const g = globalThis as unknown as {
  __retroJwks?: ReturnType<typeof createRemoteJWKSet>;
};
function jwks() {
  g.__retroJwks ??= createRemoteJWKSet(
    new URL("/.well-known/jwks.json", env().AUTH_BASE_URL),
    {
      cooldownDuration: 30_000,
      cacheMaxAge: 10 * 60_000,
    },
  );
  return g.__retroJwks;
}

function devUser(): SessionUser {
  const e = env();
  return {
    id: `dev-${e.DEV_USER_ROLE}`,
    email: e.DEV_USER_EMAIL,
    name: `Dev (${e.DEV_USER_ROLE})`,
    role: e.DEV_USER_ROLE,
    is_admin: e.DEV_USER_ROLE === "admin",
    is_perturbado: e.DEV_USER_ROLE !== "guest",
  };
}

/** Lê o token do cookie SSO ou de `Authorization: Bearer` (útil em testes e em localhost). */
export async function sessionToken(): Promise<string | null> {
  const c = (await cookies()).get(env().AUTH_COOKIE_NAME)?.value;
  if (c) return c;
  const h = (await headers()).get("authorization");
  return h?.match(/^Bearer\s+(.+)$/i)?.[1] ?? null;
}

export async function verifyToken(token: string): Promise<SessionUser | null> {
  const e = env();
  try {
    const { payload } = await jwtVerify(token, jwks(), {
      algorithms: ["RS256"],
      issuer: e.AUTH_ISSUER,
      audience: e.AUTH_AUDIENCE,
    });
    const c = payload as unknown as Claims;
    if (!c.sub || !c.email) return null;
    const role: Role =
      c.role === "admin" || c.role === "perturbado" ? c.role : "guest";
    return {
      id: c.sub,
      email: String(c.email).toLowerCase(),
      name: String(c.name ?? ""),
      role,
      // as flags só valem se baterem com o cargo
      is_admin: role === "admin" && c.is_admin === true,
      is_perturbado: role !== "guest" && c.is_perturbado === true,
    };
  } catch {
    return null;
  }
}

/** Usuário logado (validação local do JWT) ou null. */
export async function getUser(): Promise<SessionUser | null> {
  if (env().AUTH_MODE === "dev") return devUser();
  const token = await sessionToken();
  return token ? verifyToken(token) : null;
}

/**
 * Membro oficial (Perturbado Oficial ou admin) AGORA, perguntando ao SSO em tempo real. Não usa o cargo do
 * token: ele fica congelado desde o login (quem virou Perturbado Oficial depois ainda tem token de guest).
 */
export async function isMemberNow(user: SessionUser | null) {
  return !!user && (await confirmMemberRealtime(user.id));
}

/**
 * Confirma em tempo real, no servidor de autenticação, que a sessão ainda é de um admin ativo.
 * Qualquer erro (rede, timeout, resposta estranha) nega o acesso.
 */
export async function confirmAdminRealtime(
  expectedUserId: string,
): Promise<boolean> {
  const e = env();
  if (e.AUTH_MODE === "dev") return e.DEV_USER_ROLE === "admin";
  const s = await introspect(expectedUserId);
  return !!s && s.is_admin === true && s.role === "admin";
}

/**
 * Confirma em tempo real que a sessão ainda é de um membro oficial ativo (Perturbado Oficial ou admin).
 * Quem foi rebaixado a guest ou bloqueado perde o preço de membro na hora. Qualquer erro nega.
 */
export async function confirmMemberRealtime(
  expectedUserId: string,
): Promise<boolean> {
  const e = env();
  if (e.AUTH_MODE === "dev") return e.DEV_USER_ROLE !== "guest";
  const s = await introspect(expectedUserId);
  return (
    !!s &&
    s.is_perturbado === true &&
    (s.role === "perturbado" || s.role === "admin")
  );
}

/** Consulta /introspect do SSO: só devolve a sessão se for válida, ativa e do usuário esperado. */
async function introspect(expectedUserId: string) {
  const e = env();
  const token = await sessionToken();
  if (!token) return null;
  try {
    const res = await fetch(
      new URL("/api/v1/auth/introspect", e.AUTH_BASE_URL),
      {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/json",
        },
        cache: "no-store",
        signal: AbortSignal.timeout(5_000),
      },
    );
    if (!res.ok) return null;
    const s = (await res.json()) as {
      valid?: boolean;
      is_admin?: boolean;
      is_perturbado?: boolean;
      role?: string;
      user?: { id?: string; active?: boolean } | null;
    };
    return s.valid === true &&
      s.user?.active === true &&
      s.user.id === expectedUserId
      ? s
      : null;
  } catch {
    return null;
  }
}

export function loginUrl(returnTo: string) {
  const u = new URL("/", env().AUTH_BASE_URL);
  u.searchParams.set("redirect", returnTo);
  return u.toString();
}

/**
 * Proteção CSRF para rotas que mudam estado e usam o cookie de sessão:
 * a requisição precisa vir da própria aplicação (Origin ou Referer = APP_URL).
 */
export async function assertSameOrigin() {
  const h = await headers();
  const expected = new URL(env().APP_URL).origin;
  const origin = h.get("origin");
  if (origin) return origin === expected;
  const referer = h.get("referer");
  if (referer) {
    try {
      return new URL(referer).origin === expected;
    } catch {
      return false;
    }
  }
  return false;
}
