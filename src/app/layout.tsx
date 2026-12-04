import type { Metadata, Viewport } from "next";
import "./globals.css";
import { Toaster } from "./ui/toast";

export const metadata: Metadata = {
  title: { default: process.env.APP_NAME ?? "ERP 3D Intelligence", template: `%s · ${process.env.APP_NAME ?? "ERP 3D"}` },
  description: "Gestão integrada para fábricas de impressão 3D.",
  robots: { index: false, follow: false },
  // nome e comportamento quando adicionado à Tela de Início (iPhone)
  appleWebApp: { capable: true, title: "Guardiões", statusBarStyle: "default" },
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#13206b" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        {/* eslint-disable-next-line @next/next/no-page-custom-font */}
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Baloo+2:wght@600;700;800&family=Nunito:wght@500;600;700;800;900&display=swap" />
      </head>
      <body>{children}<Toaster /></body>
    </html>
  );
}
