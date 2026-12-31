/*
 * Session lifecycle host: title -> lobby login (5615) -> lobby interface -> world login (5612), the direct world
 * login (5600) fallback, logout to login (Logout 19) / lobby (LogoutToLobby 45), idle logout (server-driven
 * LogoutToLobby), and reconnect after connection loss (login type 18, client state 13). Replaces the single
 * login callback main.ts used to hold. AGPL-3.0-only.
 */
import { checkNamePacket, createAccountPacket, requestAccount } from "../login/createAccount.ts";
import { reconnectGameSession, openGameSession } from "../game/connect.ts";
import type { Session, ServerKey } from "../game/session.ts";
import { ServerOp } from "../game/shared/protocol.ts";
import { GameView } from "../game-view.ts";
import type { Login623 } from "../login/Login623.ts";
import type { LoginScene } from "../login/scene.ts";
import { GameStateId, ResponseCode } from "../login/session.ts";
import type { PluginManager } from "../plugins/manager.ts";
import type { ScriptCache } from "../ui/script.ts";
import type { SceneCache } from "../scene/region.ts";
import { RememberedLogins } from "../login/remembered.ts";
import { isSavedLogin } from "../login/rememberPanel.ts";
import { LoginAccount } from "./account.ts";
import { CONNECTION_ERROR, TIMED_OUT, LobbyClient, LoginRefused } from "./lobbyClient.ts";
import { ConnectionLostOverlay } from "./overlay.ts";
import { systemUpdate } from "./systemUpdate.ts";
import { UiPreloader } from "../ui/preload.ts";
import { crumbPhase } from "../debug/crumb.ts";
import { worldUrl } from "./worldUrl.ts";

export interface FlowOptions {
    stage: HTMLElement;
    login: Login623;
    titleScene: LoginScene;
    cache: ScriptCache & SceneCache;
    plugins: PluginManager;
    url: string;
    key: ServerKey;
    status: HTMLElement;
    /** Delay between reconnect attempts and how long the world is retained (server grace: 60 s). */
    reconnectIntervalMs?: number;
    reconnectDeadlineMs?: number;
}

export interface SessionFlow {
    readonly overlay: ConnectionLostOverlay;
    readonly active: () => { session: Session; view: GameView } | undefined;
    readonly lobby: () => LobbyClient | undefined;
}

/** GameView.dispose() leaves its interface canvas in the stage; the login screens are shown on the same stage afterwards. */
function disposeView(view: GameView) { view.dispose(); view.ui.canvas.remove(); }

export function installSessionFlow(o: FlowOptions): SessionFlow {
    const { login, titleScene, stage } = o;
    const overlay = new ConnectionLostOverlay(stage);
    const interval = o.reconnectIntervalMs ?? 2000, deadline = o.reconnectDeadlineMs ?? 75_000;
    let lobby: LobbyClient | undefined;
    let active: { session: Session; view: GameView } | undefined;
    // The typed password stays in memory for the lobby -> world login and reconnects; only a token is ever stored.
    const account = new LoginAccount(new RememberedLogins(o.url), ({ username, token }) => {
        LobbyClient.revoke({ url: o.url, username, token, key: o.key }).catch((e) => console.warn("[login] the server did not confirm the sign-out:", (e as Error).message));
    });
    login.onAccountRequest = (request) => requestAccount(o.url, request.kind === "checkName"
        ? checkNamePacket(request.name) : createAccountPacket(request.name, request.password, o.key));
    login.remember.host = { saved: () => account.saved.get()?.username, forget: () => account.forget() };
    // System-update countdown: the world's text is redrawn by the misc transmit hook; the lobby's script has its own timer.
    setInterval(() => { if (systemUpdate.tick()) active?.view.ui.runtime.markTransmit(1422); }, 100);

    /** The game frame's interfaces, scripts, sprites and fonts are fetched while the player is in the lobby (or while a direct login is answered). */
    const preloadGame = () => { const p = new UiPreloader(o.cache); (window as any).__uiPreload = p; void p.gameFrame(); };
    const closeLobby = () => { const l = lobby; lobby = undefined; login.session.requestWorldList = undefined; l?.close(); };
    const errorOf = (e: unknown) => e instanceof LoginRefused ? { code: e.code, extra: e.extra } : { code: CONNECTION_ERROR, extra: 0 };

    /** Title screen (state 3), optionally with the refusal the scripts should explain. */
    const toLogin = async (error?: { code: number; extra?: number }) => {
        account.clear(); closeLobby(); overlay.hide(); systemUpdate.clear(); crumbPhase('login-screen');
        titleScene.resume();
        o.status.textContent = "ready";
        await login.showLogin(error);
    };
    /** The saved login was refused: the title screen asks for the password. */
    const savedLoginExpired = async (fromTitle: boolean) => {
        const name = account.username;
        if (!fromTitle) await toLogin();
        await login.showSavedLoginExpired(name);
    };

    /** Lobby login (type 19), from the title screen or after LogoutToLobby / a refused world entry. */
    const lobbyLogin = async (fromTitle: boolean): Promise<void> => {
        try {
            const client = await LobbyClient.connect({ url: o.url, ...account.credentials(), key: o.key });
            account.accepted(client.loginToken);
            closeLobby();
            lobby = client;
            login.session.worlds = client.worlds;
            login.session.requestWorldList = () => client.requestWorldList();
            systemUpdate.clear();
            client.onSystemUpdate = (value) => systemUpdate.set(value, true);
            client.onPacket = (op, body) => void login.ui.runtime.packet(op, body).catch((e) => console.warn(`[lobby] packet ${op}:`, e));
            client.onLogout = () => { if (lobby === client) void toLogin(); };
            client.onClose = () => { if (lobby === client) void toLogin({ code: CONNECTION_ERROR }); };
            // The lobby's own assets still come from the server; if it died in between, say so on the title screen.
            try { await login.showLobby(client.details); }
            catch (e) { console.warn('[lobby] could not open the lobby screen', e); if (lobby === client) await toLogin({ code: CONNECTION_ERROR }); return; }
            crumbPhase('lobby');
            preloadGame();
            client.requestWorldList();
        } catch (e) {
            const err = errorOf(e), action = account.refused(err.code);
            if (action === "retry") return lobbyLogin(fromTitle);
            if (action === "expired") return savedLoginExpired(fromTitle);
            if (fromTitle) { login.session.attemptType = 1; login.session.receiveResponse(err.code, err.extra); login.session.setState(GameStateId.Login); }
            else await toLogin(err);
        }
    };

    /** World login (type 16): directly from the title (5600) or from the lobby (5612). */
    const worldLogin = (fromLobby: boolean) => {
        crumbPhase('world-login');
        if (!fromLobby) preloadGame();
        const view: { current?: GameView } = {};
        // The world picked in the list, else the one the lobby suggests; the title's direct login leaves the choice to the relay.
        const url = fromLobby ? worldUrl(o.url, login.session.selectedWorld?.id ?? login.session.lobby.worldId) : o.url;
        const session = openGameSession(url, account.credentials(), o.key, 1, { onLost: () => void reconnect(session, view.current!, url) });
        // The login block must already carry the title frame's mode and size so the server opens the right top level (no flash).
        const fr = login.frame;
        if (fr) { session.displayMode = fr.mode; session.windowWidth = fr.logicalWidth; session.windowHeight = fr.logicalHeight; }
        (window as any).__session = session;
        const gv = new GameView(stage, session, o.cache, o.plugins);
        view.current = gv;
        gv.username = account.username;
        (window as any).__view = gv;
        session.onPacket((op, body) => {
            if (op === ServerOp.SystemUpdate) systemUpdate.set((body[0] << 8) | body[1]);
            else if (op === ServerOp.Logout || op === ServerOp.LogoutToLobby) queueMicrotask(() => void afterLogout(session, gv, op === ServerOp.LogoutToLobby));
        });
        session.loginReady.then(() => {
            active = { session, view: gv };
            account.accepted(session.loginToken);
            closeLobby();
            login.session.attemptType = 2;
            login.session.receiveResponse(ResponseCode.Success);
            login.session.setState(GameStateId.InGame);
            login.setVisible(false);
            if (titleScene.releaseInWorld) titleScene.release(); else titleScene.stop(); // mobile: free the title scene's GPU / CPU memory
            gv.show();
            crumbPhase('world-entered', { quality: gv.quality });
            o.status.textContent = "in world";
        }, () => {
            // Server rejections carry the original response code; transport failures map to "could not connect" (-5).
            disposeView(gv);
            const action = account.refused(session.responseCode);
            if (action === "retry") { worldLogin(fromLobby); return; }
            if (action === "expired") { void savedLoginExpired(!fromLobby); return; }
            crumbPhase(fromLobby ? 'lobby' : 'login-screen');
            login.session.attemptType = 2;
            login.session.receiveResponse(session.responseCode || (session.timedOut ? TIMED_OUT : CONNECTION_ERROR), session.responseExtra);
            // From the lobby the failed entry returns to the lobby (client iq.j: state 9 -> 5 -> 7); from the title, to the title.
            login.session.setState(fromLobby ? GameStateId.Lobby : GameStateId.Login);
        });
    };

    const afterLogout = async (session: Session, view: GameView, toLobby: boolean) => {
        if (!active || active.session !== session) return;
        active = undefined; crumbPhase('logout');
        o.plugins.logout();
        disposeView(view);
        systemUpdate.clear();
        overlay.hide();
        if (toLobby && !login.directLogin) {
            titleScene.resume();
            login.setVisible(true);
            await login.showLogin();
            await lobbyLogin(false);
        } else await toLogin();
    };

    /** Client state 13: retry the type-18 login until the server's grace period is over or it refuses the session. */
    const reconnect = async (session: Session, view: GameView, url: string) => {
        if (!active || active.session !== session) return;
        overlay.show();
        const until = Date.now() + deadline;
        let code = 0, expired = false;
        for (;;) {
            try {
                await reconnectGameSession(url, session, account.credentials(), { onLost: () => void reconnect(session, view, url) });
                overlay.hide();
                return;
            } catch {
                code = session.responseCode;
                const action = account.refused(code);
                if (action === "retry") continue;
                if (action === "expired") { expired = true; break; }
                if (code !== 0 || Date.now() >= until) break; // a real refusal (not a transport failure) ends the session
                await new Promise((r) => setTimeout(r, interval));
            }
        }
        if (!active || active.session !== session) return;
        active = undefined;
        disposeView(view);
        session.close();
        if (expired) await savedLoginExpired(false); else await toLogin({ code: code || CONNECTION_ERROR });
    };

    login.onLoginRequest = (username, password, type) => {
        // The stand-in password of a saved login means "use the token"; a login that is no longer saved needs the password.
        if (!isSavedLogin(password)) account.withPassword(username, password, login.remember.ticked);
        else if (!account.withSaved()) { void login.showSavedLoginExpired(username); return; }
        if (type === "lobby") void lobbyLogin(true);
        else worldLogin(false);
    };
    login.onEnterWorld = () => worldLogin(true);
    login.onLeaveLobby = () => void toLogin();
    return { overlay, active: () => active, lobby: () => lobby };
}
