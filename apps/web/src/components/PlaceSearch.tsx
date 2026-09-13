"use client";

import { LoaderCircle, LocateFixed, MapPin, Search, X } from "lucide-react";
import { useEffect, useId, useState } from "react";

import { api } from "@/lib/api";
import type { Place } from "@/lib/types";

interface Props {
  value: Place | null;
  onChange: (place: Place | null) => void;
  placeholder: string;
  /** offer "use my current location" (needs HTTPS or localhost) */
  allowGps?: boolean;
  /** stay an empty search box after picking, for "add another" inputs */
  clearOnSelect?: boolean;
}

const FIELD =
  "flex h-12 items-center gap-2 rounded-xl bg-white px-3 ring-1 ring-zinc-300 dark:bg-zinc-900 dark:ring-zinc-700";

export function PlaceSearch({ value, onChange, placeholder, allowGps, clearOnSelect }: Props) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Place[]>([]);
  const [open, setOpen] = useState(false);
  const [locating, setLocating] = useState(false);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const listId = useId();

  useEffect(() => {
    const term = query.trim();
    if (!term) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      api.places(term).then(
        (places) => !cancelled && setResults(places),
        () => !cancelled && setResults([]),
      );
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query]);

  function pick(place: Place) {
    onChange(place);
    setQuery("");
    setResults([]);
    setOpen(false);
  }

  function locate() {
    if (!("geolocation" in navigator)) {
      setGpsError("이 브라우저는 위치 정보를 지원하지 않아요");
      return;
    }
    setLocating(true);
    setGpsError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        pick({ name: "현재 위치", lat: pos.coords.latitude, lng: pos.coords.longitude, tags: [] });
      },
      (err) => {
        setLocating(false);
        setGpsError(err.code === err.PERMISSION_DENIED ? "위치 권한이 거부됐어요" : "위치를 확인하지 못했어요");
      },
      { enableHighAccuracy: true, timeout: 10_000 },
    );
  }

  if (value && !clearOnSelect) {
    return (
      <div className={FIELD}>
        <MapPin className="size-4 shrink-0 text-blue-600" />
        <span className="min-w-0 flex-1 truncate font-medium">{value.name}</span>
        {value.region && <span className="text-xs text-zinc-500">{value.region}</span>}
        <button
          type="button"
          onClick={() => onChange(null)}
          aria-label={`${value.name} 지우기`}
          className="-mr-1 rounded-full p-1.5 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800"
        >
          <X className="size-4" />
        </button>
      </div>
    );
  }

  const showList = open && results.length > 0;
  return (
    <div className="relative">
      <div className={`${FIELD} focus-within:ring-2 focus-within:ring-blue-500`}>
        <Search className="size-4 shrink-0 text-zinc-400" />
        <input
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
            if (!e.target.value.trim()) setResults([]);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && results[0]) {
              e.preventDefault();
              pick(results[0]);
            }
          }}
          placeholder={placeholder}
          role="combobox"
          aria-expanded={showList}
          aria-controls={listId}
          aria-autocomplete="list"
          enterKeyHint="search"
          className="h-full min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-zinc-400"
        />
        {allowGps && (
          <button
            type="button"
            onClick={locate}
            disabled={locating}
            aria-label="현재 위치 사용"
            className="-mr-1 rounded-full p-1.5 text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950"
          >
            {locating ? <LoaderCircle className="size-5 animate-spin" /> : <LocateFixed className="size-5" />}
          </button>
        )}
      </div>
      {gpsError && <p className="mt-1 text-xs text-rose-600">{gpsError}</p>}
      {showList && (
        <ul
          id={listId}
          role="listbox"
          className="absolute inset-x-0 top-full z-30 mt-1 max-h-64 overflow-y-auto rounded-xl bg-white py-1 shadow-lg ring-1 ring-zinc-200 dark:bg-zinc-900 dark:ring-zinc-700"
        >
          {results.map((place) => (
            <li key={`${place.name}-${place.lat}-${place.lng}`} role="option" aria-selected={false}>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(place)}
                className="flex w-full items-center gap-2 px-3 py-2.5 text-left hover:bg-zinc-50 dark:hover:bg-zinc-800"
              >
                <MapPin className="size-4 text-zinc-400" />
                <span className="flex-1">{place.name}</span>
                {place.region && <span className="text-xs text-zinc-500">{place.region}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
