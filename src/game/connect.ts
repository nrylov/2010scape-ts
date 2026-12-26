import { Session, type ClientTransport, type Credentials, type ServerKey } from './session.ts';

/** A world that stays silent this long is lost: the server sends the player update every 600 ms tick. */
export const SILENCE_MS = 15_000;

export interface GameSessionHooks {
  /** The socket closed while the player was in the world without a Logout / LogoutToLobby packet (client state 13). */
  onLost?: (reason: string) => void;
}

/** A transport over `ws` that queues until the socket opens; call bind() once the Session exists to attach the handlers. */
function wire(ws: WebSocket, hooks: GameSessionHooks | undefined) {
  ws.binaryType = 'arraybuffer';
  const queue: Uint8Array[] = [];
  const transport: ClientTransport = {
    send(bytes) { if (ws.readyState === WebSocket.OPEN) ws.send(bytes); else queue.push(bytes.slice()); },
    close() { ws.onclose = null; ws.onmessage = null; ws.onerror = null; try { ws.close(); } catch { /* already closed */ } },
  };
  // Test/diagnostic handle: lets a harness drop the live socket the way a network failure would (events fire).
  (transport as ClientTransport & { socket?: WebSocket }).socket = ws;
  const bind = (session: Session) => {
    let idle = 0, last = Date.now();
    // Counted in timer runs, not wall time: after a suspended tab or device sleep the queued packets get a chance to arrive first.
    const watchdog = setInterval(() => {
      const now = Date.now(), gap = now - last; last = now;
      if (ws.readyState === WebSocket.CLOSING || ws.readyState === WebSocket.CLOSED || session.status === 'closed' || session.status === 'error') { clearInterval(watchdog); return; }
      if (session.status !== 'playing' || gap > 3000) { idle = 0; return; }
      if (++idle * 1000 < SILENCE_MS) return;
      clearInterval(watchdog);
      transport.close();
      session.suspend(); hooks?.onLost?.('Connection timed out');
    }, 1000);
    ws.onopen = () => { for (const q of queue.splice(0)) ws.send(q); };
    ws.onmessage = e => { idle = 0; session.receive(new Uint8Array(e.data as ArrayBuffer)); };
    ws.onerror = () => { if (session.status === 'connecting' || session.status === 'login') session.fail('Could not connect to the game server'); };
    ws.onclose = () => {
      if (session.status === 'connecting' || session.status === 'login') session.fail('Connection closed');
      else if (session.status === 'playing' && !session.logoutTarget) { session.suspend(); hooks?.onLost?.('Connection lost'); }
      else if (session.status === 'reconnecting') session.fail('Connection closed');
      else if (session.status !== 'closed' && session.status !== 'error') session.close();
    };
  };
  return { transport, bind };
}

/** Open a 623 game session through the same-origin WebSocket relay. Resolves once the login response is processed. */
export function openGameSession(url: string, credentials: Credentials, key: ServerKey, displayMode = 1, hooks?: GameSessionHooks): Session {
  const { transport, bind } = wire(new WebSocket(url), hooks);
  const session = new Session(transport, credentials, key, displayMode);
  bind(session);
  return session;
}

/**
 * Reconnect a suspended session in place with login type 18 on a fresh socket. Resolves when response 15 was applied;
 * rejects with `session.responseCode` set (0 = transport failure) when the attempt failed.
 */
export function reconnectGameSession(url: string, session: Session, credentials: Credentials, hooks?: GameSessionHooks): Promise<void> {
  const { transport, bind } = wire(new WebSocket(url), hooks);
  bind(session);
  return session.reconnectWith(transport, credentials);
}
