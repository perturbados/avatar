"use client";

import { useEffect, useState } from "react";

export type SessionUser = {
  id: string;
  email: string;
  name: string;
  role: "admin" | "perturbado" | "guest";
  is_admin: boolean;
  is_perturbado: boolean;
  /** Dono do projeto (ADMIN_OWNER): pode gerar sem pagar. */
  is_owner: boolean;
  /** Perturbado Oficial ou admin agora (conferido no SSO em tempo real): paga o preço de membro. */
  is_member: boolean;
};

export type Session = {
  loading: boolean;
  user: SessionUser | null;
  loginUrl: string | null;
  logoutUrl: string | null;
};

/** Sessão SSO lida pela nossa API (/api/me), já que o cookie é HttpOnly. */
export function useSession(): Session {
  const [state, setState] = useState<Session>({ loading: true, user: null, loginUrl: null, logoutUrl: null });
  useEffect(() => {
    let alive = true;
    // o login volta para a home (nunca para a página atual: numa página de pedido de outra conta daria
    // "pedido não encontrado"); quem quer outro destino usa loginTo()
    fetch("/api/me", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => alive && setState({ loading: false, user: d.user, loginUrl: d.login_url, logoutUrl: d.logout_url }))
      .catch(() => alive && setState((s) => ({ ...s, loading: false })));
    return () => {
      alive = false;
    };
  }, []);
  return state;
}

/** Link de login que volta para `path` deste site (ex.: "/criar" quando a pessoa clicou para criar). */
export function loginTo(loginUrl: string | null, path: string) {
  if (!loginUrl) return null;
  const u = new URL(loginUrl);
  u.searchParams.set("redirect", new URL(path, window.location.origin).toString());
  return u.toString();
}

export async function logout(logoutUrl: string | null) {
  if (logoutUrl) {
    await fetch(logoutUrl, { method: "POST", credentials: "include" }).catch(() => {});
  }
  window.location.assign(window.location.origin);
}
