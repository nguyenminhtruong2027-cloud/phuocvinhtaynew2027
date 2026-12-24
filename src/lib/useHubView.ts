"use client";
import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import {
  initialHub,
  type HubPref,
  hubOptions,
  hubVisibility,
  type HubZone,
} from "./hubPolicy";
import { useKtxZones } from "./ktxZones";
import { createClient } from "./supabase/client";

const event = "ktx-hub-view-change";
const REMOTE_SYNC_CACHE = new Set<string>();
let _remoteTableMissing = false;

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

function isTableMissing(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  const code = String(err.code || "").toUpperCase();
  const msg = String(err.message || "").toLowerCase();
  return (
    code === "42P01" ||
    code === "PGRST205" ||
    msg.includes("does not exist") ||
    msg.includes("could not find the table") ||
    msg.includes("schema cache")
  );
}

function normalizePref(p: Record<string, unknown> | null): HubPref {
  if (!p) return initialHub;
  return {
    hidden: names(p.hidden),
    pinned: names(p.pinned),
    order: names(p.order ?? p.zone_order),
    remember: p.remember === true,
    last: typeof (p.last ?? p.last_zone) === "string" ? String(p.last ?? p.last_zone) : "",
    primary: typeof (p.primary ?? p.primary_zone) === "string" ? String(p.primary ?? p.primary_zone) : "",
  };
}

export function useHubView(id?: string, admin = false) {
  const key = "ktx-hub-v2:" + id;
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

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
  const prefs = useMemo<HubPref>(() => normalizePref(parse(local)), [local]);
  const preview = useMemo(() => names(parse(trial)), [trial]);

  // One-time cross-device hydration from public.user_hub_preferences (silent fallback if table missing)
  useEffect(() => {
    if (!id || _remoteTableMissing || REMOTE_SYNC_CACHE.has(id)) return;
    REMOTE_SYNC_CACHE.add(id);
    const db = createClient();
    void (async () => {
      try {
        const { data, error } = await db
          .from("user_hub_preferences")
          .select("hidden, pinned, zone_order, primary_zone, remember, last_zone")
          .eq("user_id", id)
          .maybeSingle();
        if (error) {
          if (isTableMissing(error)) _remoteTableMissing = true;
          return;
        }
        if (data && mountedRef.current) {
          const remotePref = normalizePref(data as Record<string, unknown>);
          try {
            const serialized = JSON.stringify(remotePref);
            if (localStorage.getItem(key) !== serialized) {
              localStorage.setItem(key, serialized);
              window.dispatchEvent(new Event(event));
            }
          } catch {
            // ignore storage errors
          }
        }
      } catch {
        // non-blocking
      }
    })();
  }, [id, key]);

  const save = useCallback(
    (patch: Partial<HubPref>) => {
      if (!id) return false;
      const next: HubPref = { ...prefs, ...patch };
      let ok = false;
      try {
        localStorage.setItem(key, JSON.stringify(next));
        window.dispatchEvent(new Event(event));
        ok = true;
      } catch {
        ok = false;
      }

      if (!_remoteTableMissing) {
        const db = createClient();
        void (async () => {
          try {
            const { error } = await db.from("user_hub_preferences").upsert(
              {
                user_id: id,
                hidden: next.hidden,
                pinned: next.pinned,
                zone_order: next.order,
                primary_zone: next.primary,
                remember: next.remember,
                last_zone: next.last,
                updated_at: new Date().toISOString(),
              },
              { onConflict: "user_id" },
            );
            if (error && isTableMissing(error)) {
              _remoteTableMissing = true;
            }
          } catch {
            // non-blocking cross-device sync
          }
        })();
      }
      return ok;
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
  const { zones, loading, catalogLoaded } = useKtxZones(enabled);
  const hub = useHubView(id, admin);
  const { visible } = useMemo(
    () => hubVisibility(zones, hub.preview, { loading, catalogLoaded }),
    [zones, hub.preview, loading, catalogLoaded],
  );
  return { ...hub, visible, zones, loading, catalogLoaded };
}
