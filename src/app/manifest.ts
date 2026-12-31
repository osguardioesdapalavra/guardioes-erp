import type { MetadataRoute } from "next";

/** Instalar na tela de início (celular): abre como app, com o ícone G dos Guardiões. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: process.env.APP_NAME ?? "ERP Guardiões",
    short_name: "Guardiões",
    description: "Gestão dos Guardiões da Palavra: pedidos, estoque e produção.",
    start_url: "/app",
    scope: "/",
    display: "standalone",
    background_color: "#13206b",
    theme_color: "#13206b",
    lang: "pt-BR",
    // atalhos ao segurar o ícone (Android): ir direto para a rua
    shortcuts: [
      { name: "CRM · Hoje", short_name: "Hoje", url: "/app/crm", icons: [{ src: "/icon-192.png", sizes: "192x192" }] },
      { name: "Novo prospect", short_name: "Prospect", url: "/app/crm/prospeccao?novo=1", icons: [{ src: "/icon-192.png", sizes: "192x192" }] },
      { name: "Novo pedido", short_name: "Pedido", url: "/app/pedidos/novo", icons: [{ src: "/icon-192.png", sizes: "192x192" }] },
    ],
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
