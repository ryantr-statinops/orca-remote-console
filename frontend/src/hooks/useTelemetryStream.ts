import { useCallback, useEffect, useRef, useState } from "react";
import { fetchSnapshot } from "../services/api";
import type {
  AlertEvent,
  SnapshotResponse,
  WsLiveFrame,
} from "../types/telemetry";

export type ConnectionStatus = "connecting" | "connected" | "disconnected";

export interface TelemetryStreamState {
  snapshot: SnapshotResponse | null;
  connectionStatus: ConnectionStatus;
  isSyncing: boolean;
  error: string | null;
  lastHeartbeatAt: number | null;
  refreshSnapshot: () => Promise<void>;
  applyAckedEvent: (event: AlertEvent) => void;
}

const INITIAL_BACKOFF_MS = 1000;
const MAX_BACKOFF_MS = 30000;
const SYNC_INDICATOR_DELAY_MS = 500;
const MAX_EVENTS_IN_STATE = 100;

function getWebSocketUrl(): string {
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${window.location.host}/ws/live`;
}

function mergeAlertEvent(
  events: AlertEvent[],
  incoming: AlertEvent,
): AlertEvent[] {
  if (incoming.id !== null) {
    const existingIndex = events.findIndex((item) => item.id === incoming.id);
    if (existingIndex !== -1) {
      const next = [...events];
      next[existingIndex] = incoming;
      return next;
    }
  }
  return [incoming, ...events].slice(0, MAX_EVENTS_IN_STATE);
}

export function useTelemetryStream(): TelemetryStreamState {
  const [snapshot, setSnapshot] = useState<SnapshotResponse | null>(null);
  const [connectionStatus, setConnectionStatus] =
    useState<ConnectionStatus>("connecting");
  const [isSyncing, setIsSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastHeartbeatAt, setLastHeartbeatAt] = useState<number | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const reconnectAttemptRef = useRef(0);
  const wasHiddenRef = useRef(false);
  const unmountedRef = useRef(false);

  const clearReconnectTimer = useCallback(() => {
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
  }, []);

  const syncSnapshot = useCallback(async (showDelayedIndicator: boolean) => {
    let syncTimer: number | null = null;
    if (showDelayedIndicator) {
      syncTimer = window.setTimeout(() => {
        if (!unmountedRef.current) {
          setIsSyncing(true);
        }
      }, SYNC_INDICATOR_DELAY_MS);
    }

    try {
      const data = await fetchSnapshot();
      if (!unmountedRef.current) {
        setSnapshot(data);
        setError(null);
      }
    } catch (err) {
      if (!unmountedRef.current) {
        const message =
          err instanceof Error ? err.message : "Failed to fetch snapshot";
        setError(message);
      }
    } finally {
      if (syncTimer !== null) {
        window.clearTimeout(syncTimer);
      }
      if (!unmountedRef.current && showDelayedIndicator) {
        setIsSyncing(false);
      }
    }
  }, []);

  const connectWebSocket = useCallback(() => {
    if (unmountedRef.current) {
      return;
    }

    clearReconnectTimer();

    const existing = wsRef.current;
    if (
      existing &&
      (existing.readyState === WebSocket.OPEN ||
        existing.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }

    setConnectionStatus((prev) =>
      prev === "connected" ? "connected" : "connecting",
    );

    const ws = new WebSocket(getWebSocketUrl());
    wsRef.current = ws;

    ws.onopen = () => {
      if (unmountedRef.current || wsRef.current !== ws) {
        return;
      }
      reconnectAttemptRef.current = 0;
      setConnectionStatus("connected");
    };

    ws.onmessage = (event: MessageEvent<string>) => {
      if (unmountedRef.current || wsRef.current !== ws) {
        return;
      }
      try {
        const frame = JSON.parse(event.data) as WsLiveFrame;
        if (frame.type === "delta") {
          setSnapshot((prev) => {
            if (!prev) {
              return prev;
            }
            return {
              ...prev,
              host: frame.host,
              services: frame.services ?? prev.services,
              orca: frame.orca ?? prev.orca,
              generated_at: frame.ts,
            };
          });
          setConnectionStatus("connected");
        } else if (frame.type === "alert") {
          setSnapshot((prev) => {
            if (!prev) {
              return prev;
            }
            return {
              ...prev,
              events: mergeAlertEvent(prev.events, frame.event),
            };
          });
        } else if (frame.type === "heartbeat") {
          setLastHeartbeatAt(Date.now());
        }
      } catch {
        // Ignore malformed WebSocket frames.
      }
    };

    ws.onclose = () => {
      if (unmountedRef.current || wsRef.current !== ws) {
        return;
      }
      wsRef.current = null;
      setConnectionStatus("disconnected");

      const attempt = reconnectAttemptRef.current;
      reconnectAttemptRef.current += 1;
      const baseDelay = Math.min(
        MAX_BACKOFF_MS,
        INITIAL_BACKOFF_MS * 2 ** attempt,
      );
      const jitter = Math.floor(Math.random() * 300);
      reconnectTimerRef.current = window.setTimeout(() => {
        connectWebSocket();
      }, baseDelay + jitter);
    };

    ws.onerror = () => {
      // Let onclose handle state transition and exponential backoff reconnect.
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.close();
      }
    };
  }, [clearReconnectTimer]);

  useEffect(() => {
    unmountedRef.current = false;
    void syncSnapshot(false);
    connectWebSocket();

    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        wasHiddenRef.current = true;
        return;
      }
      if (document.visibilityState === "visible" && wasHiddenRef.current) {
        wasHiddenRef.current = false;
        void syncSnapshot(true);
        reconnectAttemptRef.current = 0;
        connectWebSocket();
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      unmountedRef.current = true;
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      clearReconnectTimer();
      const ws = wsRef.current;
      wsRef.current = null;
      if (ws) {
        ws.onopen = null;
        ws.onmessage = null;
        ws.onclose = null;
        ws.onerror = null;
        ws.close();
      }
    };
  }, [clearReconnectTimer, connectWebSocket, syncSnapshot]);

  const refreshSnapshot = useCallback(async () => {
    await syncSnapshot(true);
  }, [syncSnapshot]);

  const applyAckedEvent = useCallback((ackedEvent: AlertEvent) => {
    setSnapshot((prev) => {
      if (!prev) {
        return prev;
      }
      return {
        ...prev,
        events: mergeAlertEvent(prev.events, ackedEvent),
      };
    });
  }, []);

  return {
    snapshot,
    connectionStatus,
    isSyncing,
    error,
    lastHeartbeatAt,
    refreshSnapshot,
    applyAckedEvent,
  };
}
