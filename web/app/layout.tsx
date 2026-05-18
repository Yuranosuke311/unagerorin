import type { Metadata } from "next";
import { Dela_Gothic_One } from "next/font/google";
import { Analytics } from "@vercel/analytics/next";
import "./globals.css";

const delaGothicOne = Dela_Gothic_One({
  weight: "400",
  subsets: ["latin"],
  variable: "--font-dela",
  display: "swap",
});

export const metadata: Metadata = {
  title: "マユリカのうなげろりん 検索",
  description: "マユリカのうなげろりん 発言検索サービス",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ja" className={`${delaGothicOne.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col">
        {children}
        <Analytics />
      </body>
    </html>
  );
}
