/** "Connection lost. Please wait - attempting to reestablish." as the original draws it in state 13 (client.java: boxed text, top-left, over the frozen world). */
export class ConnectionLostOverlay {
    private readonly el = document.createElement("div");
    constructor(private readonly stage: HTMLElement) {
        this.el.dataset.testid = "connection-lost";
        this.el.innerHTML = "Connection lost.<br>Please wait - attempting to reestablish.";
        Object.assign(this.el.style, {
            position: "absolute", left: "10px", top: "10px", padding: "4px", background: "#000", border: "1px solid #fff", color: "#fff",
            font: "13px/15px Arial, Helvetica, sans-serif", zIndex: "20", display: "none", pointerEvents: "none",
        });
        stage.appendChild(this.el);
    }
    show() { this.el.style.display = ""; }
    hide() { this.el.style.display = "none"; }
    get visible() { return this.el.style.display !== "none"; }
    dispose() { this.el.remove(); }
}
