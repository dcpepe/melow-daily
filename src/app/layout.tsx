import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Melow Daily",
  description: "Founders' daily board, calls and proposed tasks",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body className="min-h-screen text-[14px] leading-[1.45] antialiased">{children}</body>
    </html>
  );
}
