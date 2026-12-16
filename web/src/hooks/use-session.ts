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
    fetch(`/api/me?redirect=${encodeURIComponent(window.location.href)}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => alive && setState({ loading: false, user: d.user, loginUrl: d.login_url, logoutUrl: d.logout_url }))
      .catch(() => alive && setState((s) => ({ ...s, loading: false })));
    return () => {
      alive = false;
    };
  }, []);
  return state;
}

export async function logout(logoutUrl: string | null) {
  if (logoutUrl) {
    await fetch(logoutUrl, { method: "POST", credentials: "include" }).catch(() => {});
  }
  window.location.assign(window.location.origin);
}
