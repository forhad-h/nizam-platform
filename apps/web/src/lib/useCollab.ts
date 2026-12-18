"use client";

import { HocuspocusProvider } from "@hocuspocus/provider";
import {
  getAnnotationsMap,
  listAnnotations,
  peersFromAwareness,
  type Annotation,
  type LngLat,
  type Operator,
  type PeerPresence,
} from "@nizam/core";
import { useCallback, useEffect, useRef, useState } from "react";
import * as Y from "yjs";
import { collabUrl } from "./config";

export type CollabStatus = "connecting" | "connected" | "disconnected";

export interface Collab {
  doc: Y.Doc;
  status: CollabStatus;
  synced: boolean;
  annotations: Annotation[];
  peers: PeerPresence[];
  setCursor: (p: LngLat | null) => void;
  setSelection: (id: string | null) => void;
}

/**
 * Joins the shared map document for a room: annotations sync through Yjs,
 * presence (operator, cursor, selection) through Yjs awareness.
 */
export function useCollab(room: string, operator: Operator): Collab {
  // One document per mounted map; the map component is keyed by room.
  const [doc] = useState(() => new Y.Doc());
  const [status, setStatus] = useState<CollabStatus>("connecting");
  const [synced, setSynced] = useState(false);
  const [annotations, setAnnotations] = useState<Annotation[]>([]);
  const [peers, setPeers] = useState<PeerPresence[]>([]);
  const providerRef = useRef<HocuspocusProvider | null>(null);
  const lastCursorAt = useRef(0);

  useEffect(() => {
    const ydoc = doc;
    const provider = new HocuspocusProvider({
      url: collabUrl(),
      name: `map-${room}`,
      document: ydoc,
      onStatus: ({ status }) => setStatus(status as CollabStatus),
      onSynced: ({ state }) => setSynced(state),
      onDisconnect: () => setSynced(false),
      onAwarenessChange: () => {
        const states = provider.awareness?.getStates() as Map<number, Record<string, unknown>> | undefined;
        if (states) setPeers(peersFromAwareness(states, ydoc.clientID));
      },
    });
    providerRef.current = provider;

    const annotationsMap = getAnnotationsMap(ydoc);
    const refresh = () => setAnnotations(listAnnotations(ydoc));
    annotationsMap.observe(refresh);

    return () => {
      annotationsMap.unobserve(refresh);
      provider.destroy();
      providerRef.current = null;
      setPeers([]);
      setSynced(false);
    };
  }, [room, doc]);

  // Publish who we are; re-published when the operator renames themselves.
  useEffect(() => {
    providerRef.current?.setAwarenessField("operator", operator);
  }, [operator]);

  const setCursor = useCallback((p: LngLat | null) => {
    const now = performance.now();
    // ~25 updates a second is smooth enough and keeps traffic small.
    if (p && now - lastCursorAt.current < 40) return;
    lastCursorAt.current = now;
    providerRef.current?.setAwarenessField("cursor", p);
  }, []);

  const setSelection = useCallback((id: string | null) => {
    providerRef.current?.setAwarenessField("selection", id);
  }, []);

  return { doc, status, synced, annotations, peers, setCursor, setSelection };
}
