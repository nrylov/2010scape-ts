import { Session, type ClientTransport, type ServerKey } from './session.ts';

/** Open a 623 game session through the same-origin WebSocket relay. Resolves once the login response is processed. */
export function openGameSession(url: string, username: string, password: string, key: ServerKey, displayMode = 1): Session {
  const ws = new WebSocket(url);
  ws.binaryType = 'arraybuffer';
  const queue: Uint8Array[] = [];
  let session!: Session;
  const transport: ClientTransport = {
    send(bytes) { if (ws.readyState === WebSocket.OPEN) ws.send(bytes); else queue.push(bytes.slice()); },
    close() { ws.close(); },
  };
  session = new Session(transport, { username, password }, key, displayMode);
  ws.onopen = () => { for (const q of queue.splice(0)) ws.send(q); };
  ws.onmessage = e => session.receive(new Uint8Array(e.data as ArrayBuffer));
  ws.onerror = () => session.fail('Could not connect to the game server');
  ws.onclose = () => { if (session.status === 'connecting' || session.status === 'login') session.fail('Connection closed'); else session.close(); };
  return session;
}
