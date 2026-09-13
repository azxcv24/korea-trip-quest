import {
  Bus,
  Map as MapIcon,
  Sparkles,
  TrainFront,
  TreePalm,
  Waves,
  type LucideIcon,
} from "lucide-react";
import { createElement } from "react";

const ICONS: Record<string, LucideIcon> = {
  nationwide: MapIcon,
  coastline: Waves,
  east_coast: Bus,
  jeju_bus: TreePalm,
  slow_train: TrainFront,
};

export function ThemeIcon({ id, className }: { id: string; className?: string }) {
  return createElement(ICONS[id] ?? Sparkles, { className, "aria-hidden": true });
}
