import { getUser, isMemberNow, isOwner, loginUrl } from "@/lib/auth";
import { env } from "@/lib/env";
import { json } from "@/lib/http";

/**
 * Sessão atual para o front-end (o cookie SSO é HttpOnly e não pode ser lido no navegador).
 * O link de login volta para a home; a tela de criar troca o destino para /criar (use-session loginTo).
 */
export async function GET() {
  const user = await getUser();
  return json({
    authenticated: !!user,
    // is_member: cargo de agora no SSO (o do token fica congelado desde o login)
    user: user ? { ...user, is_owner: isOwner(user), is_member: await isMemberNow(user) } : null,
    login_url: loginUrl(env().APP_URL),
    logout_url: `${env().AUTH_BASE_URL}/api/v1/auth/logout`,
  });
}
