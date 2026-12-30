"use client";

import type { RoomAccess } from "@nizam/core";
import { useEffect, useState } from "react";
import { z } from "zod";
import { apiUrl } from "./config";
import { keepValue, keptValue } from "./localCopy";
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
  /** True when the API couldn't be reached and this is the answer kept on the device from last time (Plan 13). */
  offline: boolean;
}

const NONE: RoomAccess = { read: false, draw: false, admin: false };
const keptSchema = z.object({ me: meSchema, room: roomInfoSchema, rooms: roomListSchema });

/**
 * Asks the API what the signed-in operator may do: who they are, this room's
 * access, and the other rooms they may open. Asked again whenever their token
 * is renewed, since a renewed token can carry different rights.
 */
export function useAccess(
  roomName: string,
  getAccessToken: () => Promise<string>,
  onTokenRenewed: (listener: () => void) => () => void,
  /** The operator's account id: the kept answer is theirs alone. */
  operatorId: string,
): AccessState {
  const [state, setState] = useState<AccessState>({ status: "loading", me: null, room: null, access: NONE, layers: [], rooms: [], error: null, offline: false });
  const [version, setVersion] = useState(0);

  useEffect(() => onTokenRenewed(() => setVersion((v) => v + 1)), [onTokenRenewed]);
  // Back online: ask again rather than keep going on the kept answer.
  useEffect(() => {
    const again = () => setVersion((v) => v + 1);
    window.addEventListener("online", again);
    return () => window.removeEventListener("online", again);
  }, []);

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
        keepValue(`access:${operatorId}:${roomName}`, { me, room, rooms });
        setState({
          status: "ready",
          me: meSchema.parse(me),
          room: parsedRoom,
          access: parsedRoom.access,
          layers: parsedRoom.layers ?? [],
          rooms: roomListSchema.parse(rooms).rooms,
          error: null,
          offline: false,
        });
      })
      .catch((err: unknown) => {
        if (abort.signal.aborted) return;
        const error = err instanceof Error ? err.message : String(err);
        // Keep what we knew; a failed re-check doesn't take the map away.
        setState((s) => {
          if (s.status === "ready") return { ...s, error };
          // No network: the answer kept from last time, so the map opens from this device's copy.
          const kept = keptSchema.safeParse(keptValue(`access:${operatorId}:${roomName}`));
          if (!navigator.onLine && kept.success) {
            const room = kept.data.room;
            return { status: "ready", me: kept.data.me, room, access: room.access, layers: room.layers ?? [], rooms: kept.data.rooms.rooms, error, offline: true };
          }
          return { ...s, status: "error", error };
        });
      });
    return () => abort.abort();
  }, [roomName, getAccessToken, version, operatorId]);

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
