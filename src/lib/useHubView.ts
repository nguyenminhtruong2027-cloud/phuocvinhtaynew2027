"use client";
import { useCallback, useMemo, useSyncExternalStore } from "react";
import {
  initialHub,
  type HubPref,
  hubOptions,
  type HubZone,
} from "./hubPolicy";
const event = "ktx-hub-view-change";
function listen(render: () => void) {
  window.addEventListener(event, render);
  window.addEventListener("storage", render);
  return () => {
    window.removeEventListener(event, render);
    window.removeEventListener("storage", render);
  };
}
function server() {
  return "";
}
function parse(s: string) {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}
const names = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((n) => typeof n === "string") : [];
export function useHubView(id?: string, admin = false) {
  const key = "ktx-hub-v2:" + id;
  const local = useSyncExternalStore(
    listen,
    () => {
      try {
        return localStorage.getItem(key) || "";
      } catch {
        return "";
      }
    },
    server,
  );
  const trial = useSyncExternalStore(
    listen,
    () => {
      try {
        return admin ? sessionStorage.getItem(key) || "" : "";
      } catch {
        return "";
      }
    },
    server,
  );
  const prefs = useMemo<HubPref>(() => {
    const p = parse(local);
    return p
      ? {
          hidden: names(p.hidden),
          pinned: names(p.pinned),
          order: names(p.order),
          remember: p.remember === true,
          last: typeof p.last === "string" ? p.last : "",
          primary: typeof p.primary === "string" ? p.primary : "",
        }
      : initialHub;
  }, [local]);
  const preview = useMemo(() => names(parse(trial)), [trial]);
  const save = useCallback(
    (patch: Partial<HubPref>) => {
      if (!id) return false;
      try {
        localStorage.setItem(key, JSON.stringify({ ...prefs, ...patch }));
        window.dispatchEvent(new Event(event));
        return true;
      } catch {
        return false;
      }
    },
    [id, key, prefs],
  );
  const simulate = useCallback(
    (next: string[]) => {
      if (!id || !admin) return false;
      try {
        sessionStorage.setItem(key, JSON.stringify(next));
        window.dispatchEvent(new Event(event));
        return true;
      } catch {
        return false;
      }
    },
    [id, key, admin],
  );
  const options = useCallback(
    (list: string[], zones: HubZone[]) =>
      hubOptions(list, zones, prefs, preview),
    [prefs, preview],
  );
  return useMemo(
    () => ({ prefs, preview, save, simulate, options }),
    [prefs, preview, save, simulate, options],
  );
}
export function useHubFilter(id?: string, admin = false, enabled = true) {
  const { zones, loading } = useKtxZones(enabled);
  const hub = useHubView(id, admin);
  const { visible } = useMemo(() => hubVisibility(zones, hub.preview), [zones, hub.preview]);
  return { ...hub, visible, zones, loading };
}
import { hubVisibility } from "./hubPolicy";
import { useKtxZones } from "./ktxZones";
