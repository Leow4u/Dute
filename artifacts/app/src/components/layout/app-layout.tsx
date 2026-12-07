import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { Check, ChevronDown, ChevronRight, PackageSearch, PanelLeftClose, PanelLeftOpen, Warehouse, WifiOff } from "lucide-react";

import { cn } from "@/lib/utils";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  getActiveModule,
  getNavigationForProfileRole,
  isAccountPath,
  isModuleEnabled,
  isModuleGroup,
  isNavRouteActive,
  type AppModule,
  type ModuleRoute,
} from "@/lib/modules";
import { AccountMenu, SidebarAccountFooter } from "@/components/layout/account-menu";
import { MobileTabBar } from "@/components/layout/mobile-tab-bar";
import { SidebarBrand } from "@/components/layout/sidebar-brand";
import { SinoDoPortal } from "@/components/portal/sino";
import { CarregandoTela } from "@/components/ui/carregando-tela";
import { useAtalhoDoAgente } from "@/hooks/use-atalho-do-agente";
import { isAgentScreen } from "@/lib/agent-chat";
import { useAppAuth, useAppUser } from "@/lib/auth";
import { sinoDisponivelNoPortal } from "@/lib/portal/avisos";
import { CONSOLIDATED_STOCK, PortalStockProvider, usePortalStock } from "@/lib/portal/stock-context";
import { portalModulesFor } from "@/lib/operations";
import { useOperationProfile } from "@/lib/operation-profile";
import { useConexao } from "@/lib/carregando/estado-da-conexao";
import { rememberReturnPath } from "@/lib/settings-nav";

const WmsLayout = lazy(() => import("@/components/layout/wms-layout"));

function RouteDropdownItem({
  active,
  route,
}: {
  active: boolean;
  route: ModuleRoute;
}) {
  const Icon = route.icon;

  if (!route.href) {
    return (
      <DropdownMenuItem disabled className="gap-2">
        <Icon className="h-4 w-4" />
        {route.label}
      </DropdownMenuItem>
    );
  }

  return (
    <DropdownMenuItem asChild>
      <Link
        href={route.href}
        className={cn(
          "flex cursor-pointer items-center gap-2 rounded-sm",
          active && "bg-accent text-accent-foreground",
        )}
      >
        <Icon className="h-4 w-4" />
        <span>{route.label}</span>
      </Link>
    </DropdownMenuItem>
  );
}

function CollapsedModuleItem({
  active,
  location,
  module,
}: {
  active: boolean;
  location: string;
  module: AppModule;
}) {
  const Icon = module.icon;
  const enabled = isModuleEnabled(module);
  const hasSubroutes = isModuleGroup(module);
  const triggerClassName = cn(
    "flex h-11 w-11 items-center justify-center rounded-xl transition-[background-color,color,box-shadow] duration-200 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-foco",
    active
      ? "bg-sidebar-accent text-sidebar-accent-foreground"
      : "text-sidebar-foreground/60 hover:bg-card hover:text-sidebar-foreground",
    !enabled && "cursor-not-allowed opacity-40 hover:bg-transparent",
  );

  if (!enabled) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <span className={triggerClassName} aria-disabled="true">
            <Icon className="h-5 w-5" />
          </span>
        </TooltipTrigger>
        <TooltipContent side="right">{module.label}</TooltipContent>
      </Tooltip>
    );
  }

  if (!hasSubroutes && module.href) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <Link
            href={module.href}
            className={triggerClassName}
            aria-current={active ? "page" : undefined}
          >
            <Icon className="h-5 w-5" />
            <span className="sr-only">{module.label}</span>
          </Link>
        </TooltipTrigger>
        <TooltipContent side="right">{module.label}</TooltipContent>
      </Tooltip>
    );
  }

  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger className={triggerClassName}>
            <Icon className="h-5 w-5" />
            <span className="sr-only">{module.label}</span>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent side="right">{module.label}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent side="right" align="start" className="w-[260px]">
        <DropdownMenuLabel>{module.label}</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {module.routes.map((route) => (
          <RouteDropdownItem
            key={route.id}
            route={route}
            active={Boolean(
              isNavRouteActive(location, route),
            )}
          />
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ExpandedModuleItem({
  active,
  isOpen,
  location,
  module,
  onToggle,
}: {
  active: boolean;
  isOpen: boolean;
  location: string;
  module: AppModule;
  onToggle: (moduleId: string) => void;
}) {
  const Icon = module.icon;
  const enabled = isModuleEnabled(module);
  const hasSubroutes = isModuleGroup(module);
  const itemClassName = cn(
    "flex min-h-11 w-full items-center gap-3 rounded-2xl px-3 text-left text-sm font-medium transition-[background-color,color,box-shadow] duration-200 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-foco",
    active
      ? "bg-sidebar-accent text-sidebar-accent-foreground"
      : "text-sidebar-foreground/70 hover:bg-card hover:text-sidebar-foreground",
    !enabled && "cursor-not-allowed opacity-45 hover:bg-transparent",
  );

  if (!enabled) {
    return (
      <button
        type="button"
        className={itemClassName}
        aria-disabled="true"
        disabled
      >
        <Icon className="h-5 w-5 shrink-0" />
        <span className="min-w-0 flex-1 truncate">{module.label}</span>
      </button>
    );
  }

  if (!hasSubroutes && module.href) {
    return (
      <Link
        href={module.href}
        className={itemClassName}
        aria-current={active ? "page" : undefined}
      >
        <Icon className="h-5 w-5 shrink-0" />
        <span className="min-w-0 flex-1 truncate">{module.label}</span>
      </Link>
    );
  }

  return (
    <div className="space-y-1">
      <button
        type="button"
        className={itemClassName}
        aria-expanded={isOpen}
        onClick={() => onToggle(module.id)}
      >
        <Icon className="h-5 w-5 shrink-0" />
        <span className="min-w-0 flex-1 truncate">{module.label}</span>
        {isOpen ? (
          <ChevronDown className="h-4 w-4 shrink-0 opacity-60" />
        ) : (
          <ChevronRight className="h-4 w-4 shrink-0 opacity-60" />
        )}
      </button>
      {isOpen ? (
        <div className="ml-4 space-y-1 border-l border-sidebar-border/80 pl-3">
          {module.routes.map((route) => {
            const RouteIcon = route.icon;
            const routeActive = Boolean(
              isNavRouteActive(location, route),
            );
            const className = cn(
              "flex min-h-9 items-center gap-2 rounded-xl px-3 py-2 text-sm font-medium transition-[background-color,color] duration-200",
              routeActive
                ? "bg-sidebar-accent text-sidebar-accent-foreground"
                : "text-sidebar-foreground/55 hover:bg-card hover:text-sidebar-foreground",
              !route.href &&
                "cursor-not-allowed opacity-40 hover:bg-transparent",
            );

            if (!route.href) {
              return (
                <span key={route.id} className={className} aria-disabled="true">
                  <RouteIcon className="h-4 w-4 shrink-0" />
                  <span className="truncate">{route.label}</span>
                </span>
              );
            }

            return (
              <Link
                key={route.id}
                href={route.href}
                className={className}
                aria-current={routeActive ? "page" : undefined}
              >
                <RouteIcon className="h-4 w-4 shrink-0" />
                <span className="truncate">{route.label}</span>
              </Link>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

/**
 * O layout das rotas do WMS e do portal: a equipe entra no shell v3 da
 * Armazenagem (parte 4.7a); o cliente segue no layout do portal, abaixo,
 * até o portal passar para a v3.
 */
export default function AppLayout({ children }: { children: ReactNode }) {
  const { user } = useAppUser();
  const role = user?.publicMetadata.role;
  if (role && role !== "cliente") {
    return (
      <Suspense fallback={<CarregandoTela />}>
        <WmsLayout>{children}</WmsLayout>
      </Suspense>
    );
  }
  return <LayoutDoPortal>{children}</LayoutDoPortal>;
}

function LayoutDoPortal({ children }: { children: ReactNode }) {
  const { user } = useAppUser();
  const operation = useOperationProfile();
  const customer = String(user?.publicMetadata.customer_code ?? "");
  const modules = portalModulesFor(operation.profile);
  return (
    <PortalStockProvider
      key={JSON.stringify([user?.uid, customer])}
      uid={user?.uid ?? ""}
      customer={customer}
      allowConsolidated={operation.profile?.furnitureEnabled === true}
      enabled={
        user?.publicMetadata.role === "cliente" &&
        !operation.isLoading &&
        (!modules || modules.includes("inventory"))
      }
    >
      <PortalPanels>{children}</PortalPanels>
    </PortalStockProvider>
  );
}

function StockNavigation({
  active,
  collapsed = false,
  mobile = false,
}: {
  active: boolean;
  collapsed?: boolean;
  mobile?: boolean;
}) {
  const { stocks, stock, select, canConsolidate, consolidated } = usePortalStock();
  const choices = canConsolidate ? [{ id: CONSOLIDATED_STOCK, name: "Todos os meus estoques" }, ...stocks] : stocks;
  const selected = consolidated ? CONSOLIDATED_STOCK : stock?.id;
  const [, navigate] = useLocation();
  const [open, setOpen] = useState(active);
  useEffect(() => {
    if (active) setOpen(true);
  }, [active]);
  function choose(id: string) {
    select(id);
    navigate("/portal/estoque");
  }
  const base = cn(
    "flex min-h-11 w-full items-center gap-3 rounded-2xl px-3 text-sm font-medium",
    active ? "bg-sidebar-accent text-sidebar-accent-foreground" : "text-sidebar-foreground/70 hover:bg-card",
  );
  if (!stocks.length)
    return mobile ? null : (
      <Link
        href="/portal/estoque"
        className={cn(base, collapsed && "h-11 w-11 justify-center px-0")}
        aria-label="Estoque"
      >
        <PackageSearch className="h-5 w-5" />
        {!collapsed && "Estoque"}
      </Link>
    );
  if (collapsed || mobile)
    return (
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label="Selecionar estoque"
          className={cn(
            base,
            collapsed && "h-11 w-11 justify-center px-0",
            mobile && "w-auto min-w-0 max-w-[13rem] gap-2 rounded-lg border px-2 text-xs",
          )}
        >
          <PackageSearch className="h-5 w-5 shrink-0" />
          {mobile && (
            <>
              <span className="min-w-0 truncate">{consolidated ? "Todos os meus estoques" : stock?.name}</span>
              <ChevronDown className="h-4 w-4 shrink-0" />
            </>
          )}
        </DropdownMenuTrigger>
        <DropdownMenuContent side={mobile ? "bottom" : "right"} align="start">
          <DropdownMenuLabel>Estoques</DropdownMenuLabel>
          <DropdownMenuSeparator />
          {choices.map((s) => (
            <DropdownMenuItem key={s.id} onSelect={() => choose(s.id)}>
              <Warehouse className="mr-2 h-4 w-4" />
              {s.name}
              {selected === s.id && <Check className="ml-auto h-4 w-4" />}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    );
  return (
    <div className="space-y-1">
      <button
        type="button"
        className={base}
        aria-expanded={open}
        onClick={() => {
          if (!active) {
            setOpen(true);
            navigate("/portal/estoque");
          } else setOpen(!open);
        }}
      >
        <PackageSearch className="h-5 w-5" />
        <span className="flex-1 text-left">Estoque</span>
        {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
      </button>
      {open && (
        <div className="ml-5 space-y-1 border-l border-sidebar-border pl-3">
          {choices.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => choose(s.id)}
              aria-current={active && s.id === selected ? "page" : undefined}
              className={cn(
                "flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-semibold hover:bg-card",
                active && s.id === selected
                  ? "bg-sidebar-accent text-sidebar-accent-foreground"
                  : "text-sidebar-foreground/65",
              )}
            >
              <Warehouse className="h-4 w-4 shrink-0" />
              <span className="break-words">{s.name}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function PortalPanels({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  const { user } = useAppUser();
  const { signOut } = useAppAuth();
  // O aparelho sem rede há 3 s, pelo estado único da conexão; o Anunciador diz "Sem conexão" (momento 8).
  const semConexao = useConexao() === "sem-conexao";
  const basePath = import.meta.env.BASE_URL.replace(/\/$/, "");
  // No portal, o modelo de operação do cliente decide quais módulos existem.
  const operation = useOperationProfile();
  const { stocks, stock } = usePortalStock();
  const hasEventStock = stocks.some(stock => stock.id === "store");
  const modules = getNavigationForProfileRole(user?.publicMetadata.role, operation.profile, undefined, undefined, undefined, stock?.localDepotEnabled === true)
    .filter(module => module.id !== "client-events" || hasEventStock);
  const activeModule = getActiveModule(modules, location);
  // Na tela da conta nenhum item do menu fica aceso.
  const activeId = isAccountPath(location) ? null : activeModule.id;
  const clientSurface =
    location === "/portal" || location.startsWith("/portal/");
  const profileRole = user?.publicMetadata.role;
  // O sino dos avisos (parte 4.6c): só o cliente, onde a rotina dos avisos roda.
  const showSino = sinoDisponivelNoPortal(profileRole, import.meta.env.VITE_FIREBASE_PROJECT_ID);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    if (typeof window === "undefined") return false;
    return window.localStorage.getItem("dute.sidebar") === "collapsed";
  });
  // No Agent Dute o menu recolhe sozinho e o chat fica com a tela. Abrir o
  // menu ali vale só até sair da tela; a preferência salva não muda.
  const agentScreen = isAgentScreen(location);
  const [agentMenuOpen, setAgentMenuOpen] = useState(false);
  useEffect(() => {
    if (!agentScreen) setAgentMenuOpen(false);
  }, [agentScreen]);
  const collapsed = agentScreen ? !agentMenuOpen : sidebarCollapsed;
  function toggleSidebar() {
    if (agentScreen) setAgentMenuOpen((current) => !current);
    else setSidebarCollapsed((current) => !current);
  }
  useAtalhoDoAgente(profileRole);
  const [openModuleIds, setOpenModuleIds] = useState<Set<string>>(
    () => new Set([activeModule.id]),
  );

  // O "Voltar" da Configuração devolve a pessoa para esta tela.
  useEffect(() => {
    rememberReturnPath(`${location}${window.location.search}`);
  }, [location]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(
      "dute.sidebar",
      sidebarCollapsed ? "collapsed" : "expanded",
    );
  }, [sidebarCollapsed]);

  useEffect(() => {
    if (collapsed) return;
    setOpenModuleIds((current) => {
      if (current.has(activeModule.id)) return current;
      const next = new Set(current);
      next.add(activeModule.id);
      return next;
    });
  }, [activeModule.id, collapsed]);

  function toggleModule(moduleId: string) {
    setOpenModuleIds((current) => {
      const next = new Set(current);
      if (next.has(moduleId)) {
        next.delete(moduleId);
      } else {
        next.add(moduleId);
      }
      return next;
    });
  }

  return (
    <div data-ambiente="wms" className="app-atmosphere flex h-[100dvh] min-h-0 w-full overflow-hidden font-sans text-foreground">
      <aside
        className={cn(
          "hidden min-h-0 flex-shrink-0 flex-col border-r border-sidebar-border bg-sidebar transition-[width] duration-200 ease-out md:flex",
          collapsed ? "w-20" : "w-[292px]",
        )}
      >
        <div
          className={cn(
            "flex h-20 items-center border-b border-sidebar-border/70 px-3",
            collapsed ? "justify-center" : "justify-between gap-3",
          )}
        >
          <SidebarBrand basePath={basePath} collapsed={collapsed} />
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                className={cn(
                  "flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-sidebar-foreground/60 transition-colors duration-200 hover:bg-card hover:text-sidebar-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-foco",
                  collapsed &&
                    "absolute left-[56px] bg-sidebar",
                )}
                onClick={toggleSidebar}
              >
                {collapsed ? (
                  <PanelLeftOpen className="h-4 w-4" />
                ) : (
                  <PanelLeftClose className="h-4 w-4" />
                )}
                <span className="sr-only">
                  {collapsed ? "Expandir menu" : "Recolher menu"}
                </span>
              </button>
            </TooltipTrigger>
            <TooltipContent side="right">
              {collapsed ? "Expandir menu" : "Recolher menu"}
            </TooltipContent>
          </Tooltip>
        </div>

        <nav
          className={cn(
            "flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto py-5",
            collapsed ? "items-center px-3" : "px-4",
          )}
        >
          {modules.map((module) =>
            module.id === "client-inventory" ? <StockNavigation key={module.id} active={activeId === module.id} collapsed={collapsed} /> : collapsed ? (
              <CollapsedModuleItem
                key={module.id}
                module={module}
                location={location}
                active={activeId === module.id}
              />
            ) : (
              <ExpandedModuleItem
                key={module.id}
                module={module}
                location={location}
                active={activeId === module.id}
                isOpen={openModuleIds.has(module.id)}
                onToggle={toggleModule}
              />
            ),
          )}
        </nav>

        <div
          className={cn(
            "border-t border-sidebar-border/70 p-3",
            collapsed ? "flex flex-col items-center gap-2" : "flex items-center gap-2 px-4",
          )}
        >
          {showSino && collapsed ? <SinoDoPortal /> : null}
          <div className={cn("min-w-0", !collapsed && "flex-1")}>
            <SidebarAccountFooter
              basePath={basePath}
              compact={collapsed}
              signOut={signOut}
              user={user}
            />
          </div>
          {showSino && !collapsed ? <SinoDoPortal /> : null}
        </div>
      </aside>

      <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <header className="sticky top-0 z-10 flex h-16 shrink-0 items-center justify-between gap-3 border-b border-border/70 bg-card px-4 md:hidden">
          <img
            src={`${basePath}/dutelog-logo.png`}
            alt="Dutelog Soluções Logísticas"
            className="h-8 w-auto min-w-0 max-w-[168px] shrink object-contain dark:hidden"
          />
          <img
            src={`${basePath}/dutelog-logo-light.png`}
            alt=""
            aria-hidden="true"
            className="hidden h-8 w-auto min-w-0 max-w-[168px] shrink object-contain dark:block"
          />
          <div className="flex min-w-0 items-center gap-2">
            {(activeId === "client-inventory" || activeModule.localDepot) && <StockNavigation active mobile />}
            {showSino ? <SinoDoPortal lado="bottom" /> : null}
            <AccountMenu basePath={basePath} compact cabecalho signOut={signOut} user={user} />
          </div>
        </header>
        {semConexao ? (
          <div
            className="flex shrink-0 items-center justify-center gap-2 border-b border-warning-soft-border bg-warning-soft/95 px-4 py-2 text-center text-xs font-medium text-warning-soft-foreground"
          >
            <WifiOff className="h-4 w-4 shrink-0" />
            Sem conexão. Consultas podem estar desatualizadas e movimentações
            permanecem bloqueadas até a internet voltar.
          </div>
        ) : null}
        <div className="min-h-0 flex-1 overflow-auto overscroll-contain">
          <div
            className={cn(
              "mx-auto h-full",
              clientSurface
                ? "max-w-7xl p-0"
                : "max-w-[1600px] p-5 md:p-8 lg:p-10",
            )}
          >
            {children}
          </div>
        </div>
        <MobileTabBar activeModuleId={activeId} modules={modules} />
      </main>
    </div>
  );
}
