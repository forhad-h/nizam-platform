"use client";

import { HocuspocusProvider } from "@hocuspocus/provider";
import {
  annotationLevel,
  dominates,
  getAnnotationsMap,
  listAnnotations,
  NO_ACCESS,
  peersFromAwareness,
  type Annotation,
  type Level,
  type LngLat,
  type Operator,
  type PeerPresence,
  type RoomAccess,
} from "@nizam/core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as Y from "yjs";
import type { Auth } from "@/components/AuthProvider";
import type { LayerInfo } from "./access";
import { collabUrl } from "./config";
import { forgetLocalCopies, fromLocalCopy, keepLocally, localCopyName } from "./localCopy";

export type CollabStatus = "connecting" | "connected" | "disconnected";

/** An annotation with its effective label and the document it lives in. */
export type LabelledAnnotation = Annotation & {
  classification: Level;
  /** The classified layer it lives in, or null for the room's own document. */
  layer: Level | null;
};

export interface Collab {
  /** The room's own document. */
  doc: Y.Doc;
  status: CollabStatus;
  synced: boolean;
  /** Every annotation this operator can see, from the room and its layers, oldest first. */
  annotations: LabelledAnnotation[];
  peers: PeerPresence[];
  /** Changes the operator made to the room's map while it wasn't in sync (kept on the device meanwhile). */
  unsynced: number;
  /** Whether this device's copy of the room's map has been loaded (Plan 13). */
  localLoaded: boolean;
  /** Layers open and in sync, by level. */
  layersSynced: Partial<Record<Level, boolean>>;
  /** The document an annotation lives in. */
  docOf: (id: string) => Y.Doc | null;
  /** The document annotations labelled `level` go in, if this operator has it open. */
  docForLevel: (level: Level) => Y.Doc | null;
  /** What this operator may do in the document an annotation lives in. */
  accessOf: (a: Pick<LabelledAnnotation, "layer">) => RoomAccess;
  setCursor: (p: LngLat | null) => void;
  setSelection: (id: string | null) => void;
}

interface Joined {
  provider: HocuspocusProvider;
  destroy: () => void;
}

/**
 * Opens one collab document with the operator's token, and opens it again
 * after the server refuses or ends the session (getAccessToken renews first,
 * and signs the operator out if their Keycloak session is over).
 */
function join(
  name: string,
  document: Y.Doc,
  getAccessToken: () => Promise<string>,
  onTokenRenewed: (listener: () => void) => () => void,
  handlers: {
    onStatus?: (s: CollabStatus) => void;
    onSynced?: (synced: boolean) => void;
    onAwareness?: (p: HocuspocusProvider) => void;
  },
): Joined {
  let failures = 0;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let provider: HocuspocusProvider;
  let stopRenewals = () => {};
  let destroyed = false;

  const open = () => {
    provider = new HocuspocusProvider({
      url: collabUrl(),
      name,
      document,
      token: getAccessToken,
      onStatus: ({ status }) => handlers.onStatus?.(status as CollabStatus),
      onSynced: ({ state }) => {
        handlers.onSynced?.(state);
        if (state) failures = 0;
      },
      onDisconnect: () => handlers.onSynced?.(false),
      onAuthenticationFailed: () => {
        handlers.onSynced?.(false);
        rejoin(1_000);
      },
      onClose: ({ event }) => {
        // The server closed this document (not the socket), e.g. "Session expired".
        if (event.code === 1000 && event.reason) rejoin(0);
      },
      onAwarenessChange: () => handlers.onAwareness?.(provider),
    });
    stopRenewals = onTokenRenewed(() => void provider.sendToken());
  };

  const rejoin = (delayMs: number) => {
    clearTimeout(retry);
    failures += 1;
    // Back off if the server keeps refusing us (e.g. a misconfigured issuer).
    if (failures > 2) delayMs = Math.max(delayMs, Math.min(30_000, 1_000 * 2 ** failures));
    retry = setTimeout(() => {
      getAccessToken().then(
        () => {
          if (destroyed) return;
          stopRenewals();
          provider.destroy();
          open();
          handlers.onAwareness?.(provider);
        },
        () => undefined,
      );
    }, delayMs);
  };

  open();
  return {
    get provider() {
      return provider;
    },
    destroy: () => {
      destroyed = true;
      clearTimeout(retry);
      stopRenewals();
      provider.destroy();
    },
  };
}

/**
 * Joins the shared map for a room: annotations sync through Yjs, presence
 * (operator, cursor, selection) through Yjs awareness on the room's own
 * document. Annotations labelled above the room live in its classified
 * layers (Plan 06), one document per level; the operator opens those the API
 * says they may.
 *
 * Each socket authenticates with the operator's access token. Renewed tokens
 * are passed to the server on the open sockets, so the session carries on;
 * the server closes a document if a token runs out without renewal.
 */
export function useCollab(
  room: string,
  roomLevel: Level,
  roomAccess: RoomAccess,
  layers: readonly LayerInfo[],
  operator: Operator,
  auth: Pick<Auth, "getAccessToken" | "onTokenRenewed">,
): Collab {
  // One document per mounted map; the map component is keyed by room.
  const [doc] = useState(() => new Y.Doc());
  const [status, setStatus] = useState<CollabStatus>("connecting");
  const [synced, setSynced] = useState(false);
  const [peers, setPeers] = useState<PeerPresence[]>([]);
  const [unsynced, setUnsynced] = useState(0);
  const [localLoaded, setLocalLoaded] = useState(false);
  const [layersSynced, setLayersSynced] = useState<Partial<Record<Level, boolean>>>({});
  // Bumped whenever any open document's annotations change.
  const [version, setVersion] = useState(0);
  const baseRef = useRef<Joined | null>(null);
  const operatorRef = useRef(operator);
  const presenceRef = useRef<{ cursor: LngLat | null; selection: string | null }>({ cursor: null, selection: null });
  const lastCursorAt = useRef(0);
  const { getAccessToken, onTokenRenewed } = auth;

  // The room's own document, with presence.
  useEffect(() => {
    const ydoc = doc;
    const publish = (provider: HocuspocusProvider) => {
      provider.setAwarenessField("operator", operatorRef.current);
      provider.setAwarenessField("cursor", presenceRef.current.cursor);
      provider.setAwarenessField("selection", presenceRef.current.selection);
    };
    let published: HocuspocusProvider | null = null;
    let syncedNow = false;
    // The operator's own edits while the server can't confirm them; they are kept on the device meanwhile.
    const countEdit = (_update: Uint8Array, origin: unknown) => {
      if (!syncedNow && !(origin instanceof HocuspocusProvider) && !fromLocalCopy(origin)) setUnsynced((n) => n + 1);
    };
    ydoc.on("update", countEdit);
    const local = keepLocally(localCopyName(operatorRef.current.id, `map-${room}`), ydoc);
    void local.loaded.then(() => setLocalLoaded(true));
    const joined = join(`map-${room}`, ydoc, getAccessToken, onTokenRenewed, {
      onStatus: setStatus,
      onSynced: (state) => {
        syncedNow = state;
        setSynced(state);
        if (state) setUnsynced(0);
      },
      onAwareness: (provider) => {
        // A rejoin builds a new provider: tell it who we are.
        if (published !== provider) {
          published = provider;
          publish(provider);
        }
        const states = provider.awareness?.getStates() as Map<number, Record<string, unknown>> | undefined;
        if (states) setPeers(peersFromAwareness(states, ydoc.clientID));
      },
    });
    baseRef.current = joined;
    published = joined.provider;
    publish(joined.provider);

    const annotationsMap = getAnnotationsMap(ydoc);
    const bump = () => setVersion((v) => v + 1);
    annotationsMap.observe(bump);
    bump();

    return () => {
      annotationsMap.unobserve(bump);
      ydoc.off("update", countEdit);
      joined.destroy();
      local.destroy();
      setLocalLoaded(false);
      baseRef.current = null;
      setPeers([]);
      setSynced(false);
    };
  }, [room, doc, getAccessToken, onTokenRenewed]);

  // The classified layers this operator may open: a document each, re-made when that list changes.
  const layersKey = layers.map((l) => `${l.document}:${l.access.read}:${l.access.draw}:${l.access.admin}`).join(",");
  const layerDocs = useMemo(
    () => layers.filter((l) => l.access.read).map((info) => ({ info, doc: new Y.Doc() })),
    // layersKey stands for `layers`, which is a new array on every access check.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [layersKey],
  );
  useEffect(() => {
    const bump = () => setVersion((v) => v + 1);
    const me = operatorRef.current.id;
    // A layer no longer on the list (clearance or need-to-know changed) leaves no copy on this device.
    const keep = new Set([...layerDocs.map(({ info }) => localCopyName(me, info.document))]);
    void forgetLocalCopies(localCopyName(me, `map-${room}.`), keep);
    const locals = layerDocs.map(({ info, doc: ydoc }) => keepLocally(localCopyName(me, info.document), ydoc));
    const joined = layerDocs.map(({ info, doc: ydoc }) => {
      getAnnotationsMap(ydoc).observe(bump);
      return join(info.document, ydoc, getAccessToken, onTokenRenewed, {
        onSynced: (state) => setLayersSynced((s) => ({ ...s, [info.level]: state })),
      });
    });
    return () => {
      joined.forEach((j) => j.destroy());
      locals.forEach((l) => l.destroy());
      layerDocs.forEach(({ doc: ydoc }) => getAnnotationsMap(ydoc).unobserve(bump));
      setLayersSynced({});
    };
  }, [room, layerDocs, getAccessToken, onTokenRenewed]);

  const annotations = useMemo(() => {
    void version;
    const all: LabelledAnnotation[] = [
      ...listAnnotations(doc).map((a) => ({ ...a, classification: annotationLevel(a, roomLevel), layer: null })),
      ...layerDocs.flatMap(({ info, doc: ydoc }) =>
        listAnnotations(ydoc).map((a) => ({ ...a, classification: annotationLevel(a, info.level), layer: info.level })),
      ),
    ];
    return all.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  }, [doc, layerDocs, roomLevel, version]);

  // Publish who we are. The server stamps the verified identity on presence
  // anyway; this keeps our own view consistent.
  useEffect(() => {
    operatorRef.current = operator;
    baseRef.current?.provider.setAwarenessField("operator", operator);
  }, [operator]);

  const setCursor = useCallback((p: LngLat | null) => {
    const now = performance.now();
    // ~25 updates a second is smooth enough and keeps traffic small.
    if (p && now - lastCursorAt.current < 40) return;
    lastCursorAt.current = now;
    presenceRef.current.cursor = p;
    baseRef.current?.provider.setAwarenessField("cursor", p);
  }, []);

  const setSelection = useCallback((id: string | null) => {
    presenceRef.current.selection = id;
    baseRef.current?.provider.setAwarenessField("selection", id);
  }, []);

  const docOf = useCallback(
    (id: string): Y.Doc | null => {
      if (getAnnotationsMap(doc).has(id)) return doc;
      return layerDocs.find((l) => getAnnotationsMap(l.doc).has(id))?.doc ?? null;
    },
    [doc, layerDocs],
  );

  const docForLevel = useCallback(
    (level: Level): Y.Doc | null => (dominates(roomLevel, level) ? doc : (layerDocs.find((l) => l.info.level === level)?.doc ?? null)),
    [doc, layerDocs, roomLevel],
  );

  const accessOf = useCallback(
    (a: Pick<LabelledAnnotation, "layer">): RoomAccess =>
      a.layer === null ? roomAccess : (layerDocs.find((l) => l.info.level === a.layer)?.info.access ?? NO_ACCESS),
    [layerDocs, roomAccess],
  );

  return { doc, status, synced, unsynced, localLoaded, annotations, peers, layersSynced, docOf, docForLevel, accessOf, setCursor, setSelection };
}
