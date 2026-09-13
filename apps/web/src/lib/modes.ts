import {
  Bus,
  BusFront,
  CarTaxiFront,
  Footprints,
  Plane,
  Ship,
  TrainFront,
  TramFront,
  type LucideIcon,
} from "lucide-react";

import type { Mode } from "./types";

export const MODE_META: Record<Mode, { label: string; color: string; icon: LucideIcon }> = {
  walk: { label: "도보", color: "#71717a", icon: Footprints },
  city_bus: { label: "시내버스", color: "#2563eb", icon: Bus },
  village_bus: { label: "마을버스", color: "#16a34a", icon: Bus },
  intercity_bus: { label: "시외버스", color: "#9333ea", icon: BusFront },
  express_bus: { label: "고속버스", color: "#7c3aed", icon: BusFront },
  subway: { label: "지하철", color: "#0891b2", icon: TramFront },
  train_high_speed: { label: "고속열차", color: "#dc2626", icon: TrainFront },
  train_normal: { label: "일반열차", color: "#ea580c", icon: TrainFront },
  ferry: { label: "여객선", color: "#0284c7", icon: Ship },
  flight: { label: "항공", color: "#475569", icon: Plane },
  taxi: { label: "택시", color: "#ca8a04", icon: CarTaxiFront },
};

/** Modes a traveller can toggle in the constraint editor. */
export const SELECTABLE_MODES: Mode[] = [
  "city_bus",
  "village_bus",
  "subway",
  "intercity_bus",
  "express_bus",
  "train_normal",
  "train_high_speed",
  "ferry",
];
