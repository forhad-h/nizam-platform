"use client";

import type { RoomAccess } from "@nizam/core";
import { useEffect, useState } from "react";
import { apiUrl } from "./config";
import { meSchema, roomInfoSchema, roomListSchema, type LayerInfo, type Me, type RoomInfo } from "./access";

export interface AccessState {
  status: "loading" | "ready" | "error";
  me: Me | null;
  /** This room, as the policies let this operator see it. */
  room: RoomInfo | null;
  access: RoomAccess;
  /** The room's classified layers this operator may open (Plan 06). */
  layers: LayerInfo[];
  /** Known rooms the operator may open. */
  rooms: RoomInfo[];
  error: string | null;
}

const NONE: RoomAccess = { read: false, draw: false, admin: false };

/**
 * Asks the API what the signed-in operator may do: who they are, this room's
 * access, and the other rooms they may open. Asked again whenever their token
 * is renewed, since a renewed token can carry different rights.
 */
export function useAccess(
  roomName: string,
  getAccessToken: () => Promise<string>,
  onTokenRenewed: (listener: () => void) => () => void,
): AccessState {
  const [state, setState] = useState<AccessState>({ status: "loading", me: null, room: null, access: NONE, layers: [], rooms: [], error: null });
  const [version, setVersion] = useState(0);

  useEffect(() => onTokenRenewed(() => setVersion((v) => v + 1)), [onTokenRenewed]);

  useEffect(() => {
    const abort = new AbortController();
    const get = async (path: string) => {
      const res = await fetch(`${apiUrl()}${path}`, {
        headers: { authorization: `Bearer ${await getAccessToken()}` },
        cache: "no-store",
        signal: abort.signal,
      });
      if (!res.ok) throw new Error(res.status === 503 ? "The access service is unavailable." : `The API answered ${res.status}.`);
      return res.json() as Promise<unknown>;
    };
    Promise.all([get("/api/me"), get(`/api/rooms/${encodeURIComponent(roomName)}`), get("/api/rooms")])
      .then(([me, room, rooms]) => {
        const parsedRoom = roomInfoSchema.parse(room);
        setState({
          status: "ready",
          me: meSchema.parse(me),
          room: parsedRoom,
          access: parsedRoom.access,
          layers: parsedRoom.layers ?? [],
          rooms: roomListSchema.parse(rooms).rooms,
          error: null,
        });
      })
      .catch((err: unknown) => {
        if (abort.signal.aborted) return;
        // Keep what we knew; a failed re-check doesn't take the map away.
        setState((s) => ({ ...s, status: s.status === "ready" ? "ready" : "error", error: err instanceof Error ? err.message : String(err) }));
      });
    return () => abort.abort();
  }, [roomName, getAccessToken, version]);

  // Until the first answer comes in, keep asking: soon after a first failure (a
  // service still waking up), then every few seconds.
  const [failures, setFailures] = useState(0);
  useEffect(() => {
    if (state.status !== "error") return;
    const t = setTimeout(() => {
      setFailures((n) => n + 1);
      setVersion((v) => v + 1);
    }, failures === 0 ? 500 : 3_000);
    return () => clearTimeout(t);
  }, [state.status, state.error, failures]);

  return state;
}
