import { getUser, isOwner, loginUrl } from "@/lib/auth";
import { env } from "@/lib/env";
import { json } from "@/lib/http";

/** Sessão atual para o front-end (o cookie SSO é HttpOnly e não pode ser lido no navegador). */
export async function GET(req: Request) {
  const user = await getUser();
  const back = new URL(req.url).searchParams.get("redirect") ?? env().APP_URL;
  let safeBack = env().APP_URL;
  try {
    // só volta para páginas da própria aplicação (mesma origem exata)
    if (new URL(back).origin === new URL(env().APP_URL).origin) safeBack = back;
  } catch {
    /* URL inválida: usa a página inicial */
  }
  return json({
    authenticated: !!user,
    user: user ? { ...user, is_owner: isOwner(user) } : null,
    login_url: loginUrl(safeBack),
    logout_url: `${env().AUTH_BASE_URL}/api/v1/auth/logout`,
  });
}
