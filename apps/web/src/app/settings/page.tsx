import type { Metadata } from "next";

import { KeySettings } from "@/components/settings/KeySettings";

export const metadata: Metadata = { title: "API 키 설정" };

export default function SettingsPage() {
  return <KeySettings />;
}
