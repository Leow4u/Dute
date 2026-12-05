/*
 * Entrada da demonstração: o app de verdade (src/App) com login próprio,
 * dados fictícios e rotas no hash, para abrir com dois cliques a partir do
 * arquivo, sem servidor e sem tocar no Firebase de produção.
 */
// Precisa vir antes do app: em inglês, formatadores e textos já nascem traduzidos.
import "./i18n/boot";
import "./demo.css";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Router } from "wouter";
import App from "../src/App";
import { TooltipProvider } from "../src/components/ui/tooltip";
import { AuthProvider } from "../src/lib/auth";
import { Anunciador } from "../src/lib/carregando/anunciador";
import { PwaInstallProvider } from "../src/lib/pwa-install";
import { installDemoApi } from "./api";
import { installDemoMenu } from "./menu";
import { useDemoHashLocation } from "./hash-location";
import DemoCampo from "./campo";
import DemoFicha from "./ficha";
import DemoLogin from "./login";
import { readSession } from "./session";

installDemoApi();
installDemoMenu();

const session = readSession();
const root = createRoot(document.getElementById("root")!);

if (window.location.hash.startsWith("#/demo/campo")) {
  root.render(
    <Router hook={useDemoHashLocation}>
      <PwaInstallProvider>
        <AuthProvider>
          <QueryClientProvider client={new QueryClient()}>
            <TooltipProvider>
              <Anunciador />
              <DemoCampo />
            </TooltipProvider>
          </QueryClientProvider>
        </AuthProvider>
      </PwaInstallProvider>
    </Router>,
  );
} else if (window.location.hash.startsWith("#/demo/ficha")) {
  root.render(
    <Router hook={useDemoHashLocation}>
      <PwaInstallProvider>
        <AuthProvider>
          <QueryClientProvider client={new QueryClient()}>
            <TooltipProvider>
              <Anunciador />
              <DemoFicha />
            </TooltipProvider>
          </QueryClientProvider>
        </AuthProvider>
      </PwaInstallProvider>
    </Router>,
  );
} else if (!session) {
  if (window.location.hash && window.location.hash !== "#/") window.location.hash = "/";
  root.render(<DemoLogin />);
} else {
  root.render(
    <Router hook={useDemoHashLocation}>
      <PwaInstallProvider>
        <App />
      </PwaInstallProvider>
    </Router>,
  );
}
