import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Odd Door",
  description: "Enter the vault, seal a secret pick, and find the least-picked door.",
};

export const viewport: Viewport = { themeColor: "#080c0d", colorScheme: "dark" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
