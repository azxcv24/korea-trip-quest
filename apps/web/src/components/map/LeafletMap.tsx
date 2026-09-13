"use client";

import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { useEffect, useRef } from "react";

import { markerHtml } from "./markers";
import type { MapViewProps } from "./types";

const KOREA_CENTER: L.LatLngTuple = [36.4, 127.9];

export default function LeafletMap({ lines, markers, interactive = true }: MapViewProps) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);

  // Effects run in declaration order, so the drawing effects below always see the map.
  useEffect(() => {
    const el = container.current;
    if (!el) return;
    const map = L.map(el, { zoomControl: false }).setView(KOREA_CENTER, 7);
    L.control.zoom({ position: "topright" }).addTo(map);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    }).addTo(map);
    layerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;
    const observer = new ResizeObserver(() => map.invalidateSize());
    observer.observe(el);
    return () => {
      observer.disconnect();
      map.remove();
      mapRef.current = null;
      layerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    for (const handler of [
      map.dragging,
      map.touchZoom,
      map.doubleClickZoom,
      map.scrollWheelZoom,
      map.boxZoom,
      map.keyboard,
    ]) {
      if (interactive) handler.enable();
      else handler.disable();
    }
  }, [interactive]);

  useEffect(() => {
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!map || !layer) return;
    layer.clearLayers();
    const bounds = L.latLngBounds([]);
    for (const line of lines) {
      if (line.path.length < 2) continue;
      L.polyline(line.path, {
        color: line.color,
        weight: line.weight ?? 5,
        opacity: line.opacity ?? 0.9,
        dashArray: line.dashed ? "6 8" : undefined,
        lineCap: "round",
        lineJoin: "round",
      }).addTo(layer);
      line.path.forEach((p) => bounds.extend(p));
    }
    for (const marker of markers) {
      L.marker([marker.lat, marker.lng], {
        icon: L.divIcon({ html: markerHtml(marker, true), className: "", iconSize: [0, 0] }),
        interactive: false,
        keyboard: false,
      }).addTo(layer);
      bounds.extend([marker.lat, marker.lng]);
    }
    if (bounds.isValid()) map.fitBounds(bounds, { padding: [48, 48], maxZoom: 14 });
  }, [lines, markers]);

  return <div ref={container} className="isolate size-full" />;
}
