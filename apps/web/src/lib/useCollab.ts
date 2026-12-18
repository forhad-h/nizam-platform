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
import type { Auth } from "@/components/AuthProvider";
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
 *
 * The socket authenticates with the operator's access token. Each renewed
 * token is passed to the server on the open socket, so the session carries
 * on; the server closes the document if a token runs out without renewal.
 */
export function useCollab(room: string, operator: Operator, auth: Pick<Auth, "getAccessToken" | "onTokenRenewed">): Collab {
  // One document per mounted map; the map component is keyed by room.
  const [doc] = useState(() => new Y.Doc());
  const [status, setStatus] = useState<CollabStatus>("connecting");
  const [synced, setSynced] = useState(false);
  const [annotations, setAnnotations] = useState<Annotation[]>([]);
  const [peers, setPeers] = useState<PeerPresence[]>([]);
  // Bumped to rebuild the provider after the server ends or refuses a session.
  const [attempt, setAttempt] = useState(0);
  const providerRef = useRef<HocuspocusProvider | null>(null);
  const operatorRef = useRef(operator);
  const presenceRef = useRef<{ cursor: LngLat | null; selection: string | null }>({ cursor: null, selection: null });
  const lastCursorAt = useRef(0);
  const failures = useRef(0);
  const { getAccessToken, onTokenRenewed } = auth;

  useEffect(() => {
    const ydoc = doc;
    let retry: ReturnType<typeof setTimeout> | undefined;
    // Rejoin after a refused or ended session. getAccessToken renews first, and
    // signs the operator out if their Keycloak session is over.
    const rejoin = (delayMs: number) => {
      clearTimeout(retry);
      failures.current += 1;
      // Back off if the server keeps refusing us (e.g. a misconfigured issuer).
      if (failures.current > 2) delayMs = Math.max(delayMs, Math.min(30_000, 1_000 * 2 ** failures.current));
      retry = setTimeout(() => {
        getAccessToken().then(
          () => setAttempt((n) => n + 1),
          () => undefined,
        );
      }, delayMs);
    };

    const provider = new HocuspocusProvider({
      url: collabUrl(),
      name: `map-${room}`,
      document: ydoc,
      token: getAccessToken,
      onStatus: ({ status }) => setStatus(status as CollabStatus),
      onSynced: ({ state }) => {
        setSynced(state);
        if (state) failures.current = 0;
      },
      onDisconnect: () => setSynced(false),
      onAuthenticationFailed: () => {
        setSynced(false);
        rejoin(1_000);
      },
      onClose: ({ event }) => {
        // The server closed this document (not the socket), e.g. "Session expired".
        if (event.code === 1000 && event.reason) rejoin(0);
      },
      onAwarenessChange: () => {
        const states = provider.awareness?.getStates() as Map<number, Record<string, unknown>> | undefined;
        if (states) setPeers(peersFromAwareness(states, ydoc.clientID));
      },
    });
    providerRef.current = provider;
    provider.setAwarenessField("operator", operatorRef.current);
    provider.setAwarenessField("cursor", presenceRef.current.cursor);
    provider.setAwarenessField("selection", presenceRef.current.selection);

    const stopRenewals = onTokenRenewed(() => void provider.sendToken());

    const annotationsMap = getAnnotationsMap(ydoc);
    const refresh = () => setAnnotations(listAnnotations(ydoc));
    annotationsMap.observe(refresh);
    refresh();

    return () => {
      clearTimeout(retry);
      stopRenewals();
      annotationsMap.unobserve(refresh);
      provider.destroy();
      providerRef.current = null;
      setPeers([]);
      setSynced(false);
    };
  }, [room, doc, attempt, getAccessToken, onTokenRenewed]);

  // Publish who we are. The server stamps the verified identity on presence
  // anyway; this keeps our own view consistent.
  useEffect(() => {
    operatorRef.current = operator;
    providerRef.current?.setAwarenessField("operator", operator);
  }, [operator]);

  const setCursor = useCallback((p: LngLat | null) => {
    const now = performance.now();
    // ~25 updates a second is smooth enough and keeps traffic small.
    if (p && now - lastCursorAt.current < 40) return;
    lastCursorAt.current = now;
    presenceRef.current.cursor = p;
    providerRef.current?.setAwarenessField("cursor", p);
  }, []);

  const setSelection = useCallback((id: string | null) => {
    presenceRef.current.selection = id;
    providerRef.current?.setAwarenessField("selection", id);
  }, []);

  return { doc, status, synced, annotations, peers, setCursor, setSelection };
}
