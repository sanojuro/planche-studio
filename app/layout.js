import { Inter } from "next/font/google";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  display: "swap",
  // Exposée en variable CSS : `className` ne pose la police que sur <body>.
  // Tout nœud rendu ailleurs (portail, plein écran) la perdait.
  variable: "--font-sans",
  // Repli calé sur les métriques d'Inter : sans ça, l'échange de police en fin
  // de chargement décale les libellés.
  adjustFontFallback: true,
  fallback: [
    "-apple-system",
    "BlinkMacSystemFont",
    "Segoe UI",
    "Helvetica Neue",
    "Arial",
    "sans-serif",
  ],
});

export const metadata = {
  title: "Planche — Génération IA d'images & vidéos",
  description: "Studio de génération d'images et vidéos IA propulsé par kie.ai",
};

export const viewport = {
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }) {
  return (
    <html lang="fr" className={inter.variable}>
      <body className={inter.className}>{children}</body>
    </html>
  );
}
