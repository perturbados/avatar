"use client";

import Link from "next/link";
import { ListOrdered, LogOut, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ASSETS } from "@/lib/assets";
import { Badge } from "@/components/ui/badge";
import { logout, useSession } from "@/hooks/use-session";

export function SiteHeader() {
  const { loading, user, loginUrl, logoutUrl } = useSession();
  return (
    <header className="sticky top-0 z-40 border-b bg-background/80 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-6xl items-center gap-4 px-4">
        <Link href="/" className="flex shrink-0 items-center gap-2 font-heading text-[11px] tracking-wider whitespace-nowrap text-primary glow">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={ASSETS.logo} alt="" width={28} height={28} className="size-7 rounded-md" />
          RETRO AVATAR
        </Link>
        <nav className="ml-auto flex min-w-0 items-center gap-1 sm:gap-2">
          {user && (
            <Button variant="ghost" size="sm" nativeButton={false} render={<Link href="/pedidos" aria-label="Meus pedidos" />}>
              <ListOrdered className="sm:hidden" />
              <span className="hidden sm:inline">Meus pedidos</span>
            </Button>
          )}
          <Button size="sm" nativeButton={false} render={<Link href="/criar" aria-label="Criar personagem" />}>
            <Plus className="sm:hidden" />
            <span className="sm:hidden">Criar</span>
            <span className="hidden sm:inline">Criar personagem</span>
          </Button>
          {loading ? null : user ? (
            <div className="flex items-center gap-1 sm:gap-2 sm:pl-2">
              <span className="hidden text-sm text-muted-foreground sm:inline">{user.name || user.email}</span>
              {user.is_admin && (
                <Badge variant="secondary" className="hidden sm:inline-flex">
                  admin
                </Badge>
              )}
              <Button variant="ghost" size="icon-sm" aria-label="Sair" onClick={() => logout(logoutUrl)}>
                <LogOut />
              </Button>
            </div>
          ) : (
            loginUrl && (
              <Button variant="outline" size="sm" nativeButton={false} render={<a href={loginUrl} />}>
                Entrar
              </Button>
            )
          )}
        </nav>
      </div>
    </header>
  );
}
