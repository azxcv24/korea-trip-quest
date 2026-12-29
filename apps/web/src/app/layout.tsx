import type { Metadata, Viewport } from "next";

import { OfflineBanner } from "@/components/OfflineBanner";
import { ServiceWorkerRegister } from "@/components/ServiceWorkerRegister";

import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Korea Trip Quest", template: "%s · Korea Trip Quest" },
  description:
    "시내버스만, 기차만 같은 이동수단 제약을 걸고 떠나는 국내 여행 플래너. 구간마다 백업 경로를 준비하고 현장에서 다시 계획합니다.",
  applicationName: "Korea Trip Quest",
  appleWebApp: { capable: true, title: "Trip Quest", statusBarStyle: "default" },
  formatDetection: { telephone: false },
  referrer: "strict-origin-when-cross-origin",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#fafafa" },
    { media: "(prefers-color-scheme: dark)", color: "#09090b" },
  ],
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // Browser extensions (e.g. HWP viewers) inject attributes on <html> before hydration.
    <html lang="ko" className="h-full antialiased" suppressHydrationWarning>
      <body className="min-h-full bg-zinc-50 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100">
        <OfflineBanner />
        {children}
        <ServiceWorkerRegister />
      </body>
    </html>
  );
}
