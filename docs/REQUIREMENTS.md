# Requirements (owner-stated, 2026-12-19)

1. **Parity:** functionally identical to the current 2010scape client (the original revision-623 client as shipped in
   `2010scape-client`): same login screen, interfaces, models, graphics, everything. The original 623 cache (idx3 widgets +
   CS2) is authoritative; no recreated panels. Parity is judged by side-by-side comparison with the current client.
2. **GPU, >= 60 fps** on desktop (WebKit included). All scene work on the GPU; no CPU rasterisation path.
3. **Graphics modes:** High Detail (HD) and a "Safe" reduced-graphics mode. Same backend and code path; Safe only lowers
   quality settings (no MSAA, simplified lighting/water, shorter draw distance), never a separate renderer.
4. **Plugins:** RuneLite-style plugin host (e.g. WASD camera rotation); hooks for input, camera, render, menu, widgets,
   packets and tick designed in from the start.
5. Revision 623 only. Assets (cache, Jagex data) never committed; they live under ignored `local/`.
6. Real 623 protocol (JS5, RSA login, ISAAC) through a WS-to-TCP relay to the existing server.
7. **Animated login background:** the original 3D title scene (world around tile 2398,4447, camera on the cache spline via
   5405-5407/5500-5503) must render behind the login screen. Milestone 4. Until then 744:4 (2D backdrop) is forced visible.
