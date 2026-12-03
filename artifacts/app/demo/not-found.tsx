/*
 * As rotas próprias da demo passam pelo fallback do app.
 */
import { Suspense, type ComponentType } from "react";
import { Redirect, useLocation } from "wouter";
import AppLayout from "../src/components/layout/app-layout";
import NotFound from "../src/pages/not-found";
import { DemoRecipients } from "./portal/destinatarios";
import { DemoKits } from "./portal/kits";
import { ClienteEventos } from "./portal/eventos";
import { readSession } from "./session";

const PAGES: Record<string, ComponentType> = {
  "/portal/kits": DemoKits,
  "/portal/eventos": ClienteEventos,
  "/portal/destinatarios": DemoRecipients,
};

export default function DemoPages() {
  const [location] = useLocation();
  const Page = PAGES[location];
  if (!Page) return <NotFound />;
  if (location === "/portal/eventos" && readSession()?.key !== "cliente") return <Redirect to="/" />;
  return (
    <AppLayout>
      <Suspense fallback={null}>
        <Page />
      </Suspense>
    </AppLayout>
  );
}
