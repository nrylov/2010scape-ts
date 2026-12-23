/** Audio entry point: one engine per page, created after the cache is connected. */
import { AudioEngine } from "./engine";
import type { AudioCache } from "./bank";
import { audio623 } from "../ui/audio";
import { budget } from "../render/budget";

export { AudioEngine } from "./engine";
let engine: AudioEngine | null = null;

/** The login-screen preference store and state machine the engine follows (src/login/session.ts LoginSession). */
export interface LoginLike {
    state: number;
    pref(getter: number): number;
    setPrefBySetter(setter: number, value: number): boolean;
    onPreferenceChange?: (getter: number, value: number) => void;
    onStateChange?: (state: number, previous: number) => void;
}

export function installAudio(cache: AudioCache, login?: LoginLike): AudioEngine {
    if (engine) return engine;
    engine = new AudioEngine(cache);
    if (budget.lowMemory) engine.bank.sampleBudget = 12 << 20;
    if (login) {
        // volumes: the login screen's preference store and the engine stay in step (either side may change them)
        for (const getter of [6118, 6119, 6120, 6142, 6143, 6117]) audio623.applyGetter(getter, login.pref(getter));
        login.onPreferenceChange = (getter, value) => { audio623.applyGetter(getter, value); };
        audio623.onChange = (setter, value) => { login.setPrefBySetter(setter, value); };
        login.onStateChange = state => engine?.setGameState(state);
    }
    audio623.attach(engine);
    if (login) engine.setGameState(login.state);
    (window as any).__audio = engine;
    return engine;
}
export function getAudio(): AudioEngine | null { return engine; }
