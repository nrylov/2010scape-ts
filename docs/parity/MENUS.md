# MENUS.md: right-click menus and targeting (revision 623), task M0

Authoritative spec for the WM workstream (PARITY-PLAN 3a). Every rule cites the decompiled original client in
`~/Repositories/2010scape/local/reference/623-clean-cfr/` as `file.method:line` (line numbers of that tree).
Packet field names come from `local/reference/notes/client-packets.md` (each `jk(opcode,size)` field was
spot-checked against its `new jk(...)` declaration, e.g. `jg.java:91 new jk(75, 2)`, `eo.java:6 new jk(39, 5)`).
Anything not provable from source is marked **unverified**. Nothing here is from memory of other revisions.

Glossary of obfuscated state used below:

| Name | Meaning (evidence) |
| --- | --- |
| `bh.f` (class `oe`) | the menu entry list. `oe.a(node,262144)` appends at the tail (`oe.java:8-19`); `bh.f.b.d` is the tail = last added = top row; iteration `c()/a(8446)` runs head -> tail = Cancel first = bottom row (`fg.a:135-181`). |
| `nba.j` | entry count incl. Cancel (`oca.a:13`, `aea.a:6-12`). |
| `rm` | one entry. `rm(x=option, m=target, w=cursor, p=action, u=itemIconId, r=key(long), q=paramA, s=paramB, k=selectable, o=otherPlaneIcon)` (`rm.<init>:113-124`). |
| `oca.a(r, magic, p, o, u, cursor, s, option, q, k, target)` | the only add function (`oca.a:6-18`); cursor `-1` is replaced by `hba.b` (`oca.a:10`). |
| `br.c` | menu is open (`ir.a:77`, `io.b:89`, `qj.k:256`). |
| `qca.O` | a target mode (selected item or spell) is active (`wa.a:40`, cleared by `qd.a:61`). |
| `gf.e` | target mask of the selected component (`wa.a:38`). `fw.a` = target verb, `vca.m` = selected name (`uba.a:674-686`). `ad.o`/`mba.z`/`wt.e` = selected component packed id / slot / item id; `bu.j` = required target param id; `pe.j` = target cursor; `hba.b` = selected component `Jc` cursor (`wa.a:28-49`). |
| `jda.v` | local player; `.sd` combat level, `.t` plane, `.xc` index (`mga.a`, `fe.a`). |
| `vd.H`, `jt.w` | scene base X / base Y added to local tile coords in every packet (`uba.a:695-697`). |
| keys | `wl.a.a(-7653, 81)` = Shift, `82` = Ctrl, `86` = Alt (`gj.java:110-112` maps VK 16/17/18 -> 81/82/86). |
| `qt.e` | `jn.n` for applet param game=0 (RuneScape), `kda.g` for game=1 (`client.java:1951-1956, 2290-2298`). Branches on `kda.g` are **not RuneScape** and are listed only to exclude them. |
| `vr.vb` | skinned (sprite) menu style; set true by CS2 op 5424, false by 5425 (`ot.java:913-944`). |

## 1. Rules

### 1A. Entry list lifecycle and order

- **R1 Reset each cycle.** While the menu is closed, every client cycle clears the list, appends the shared Cancel
  entry and sets the count to 1 (`uba.a(int):134-136` -> `aea.a:5-13`). The Cancel entry is
  `rm("Cancel", "", cursor=hba.b at creation, p=1003, u=-1, r=0, q=0, s=0, k=true, o=false)` (`nr.b:124`), the
  option text is localised `wr.i` ("Cancel", `wr.java:11`). Cancel is therefore always first = bottom row.
- **R2 Add is append-at-tail; cap 500.** `oca.a` refuses entries while the menu is open (`br.c`) or when
  `nba.j >= 500` (`oca.a:7`). NPC and player builders additionally stop at `nba.j >= 400` (`fe.a:27`, `mga.a:44`).
- **R3 Builder order per cycle.** Within `client.a(n[],...)` (interface traversal, `client.java:1367+`) the
  components of a layer are visited in array order `0..length-1` (`client.java:1368-1372`); each visited
  component under the pointer appends its entries (R40), the game viewport component (`w == rfa.b`) appends the
  scene (`uv.a`, `client.java:1512-1513`), the minimap component (`w == da.b`) appends minimap entries
  (`client.java:1527-1561`). Later visits append later, so they end up higher (subject to R5).
- **R4 Click-blocking components wipe what is below.** If a visited component has `cd` set and contains the pointer,
  the list is reset to just Cancel (`aea.a(true)`) unless the menu is open (`client.java:1408-1429`). Same for
  pointer inside any rectangle of list `ee.e` inside the viewport, which also calls `tk.a(region.o)`
  (`client.java:1514-1521`; purpose of `ee.e` **unverified**).
- **R5 Final reorder (once per cycle, after all builders).** `vd.h:94-112`: every entry with `p < 1000` is unlinked
  in list order; those with `p` in `{57, 44, 20, 58, 16, 50, 3}` (all "Use/Cast X -> Y" targets) go to list B, all
  other `p < 1000` go to list A; then A is appended to the main list, then B. Entries with `p >= 1000` (Cancel 1003,
  all Examines 1006/1009/1011, loc op5 1001, widget ops 6-10 1007, world-map ops 1002/1004/1008/1010/1012, and every
  de-prioritised `p >= 2000` entry) keep their relative insertion order at the bottom. Resulting display order,
  top to bottom: **B reversed, A reversed, (>=1000 group) reversed**; Cancel is the last row.
- **R6 Top entry / left-click default.** The top (last) entry is the default (`bda.b:171`, `vd.h:113`,
  `eh.a:23`). `wda.c` (hovered default) is null when `nba.j <= 1` (`vd.h:113`).
- **R7 Shift-click variant (debug only).** If `dga.i && Shift && nba.j > 2`, the default is the second-from-top
  entry for left click, hover text and cursor (`bda.b:162-168`, `eh.a:20-21`, `fl.a:57-58`, `vd.h:113`).
  `dga.i` is false in RuneScape unless toggled by the console command `shiftclick` (`ag.java:745-752`); it is
  forced true only for game=1 (`client.java:2186`). Default for us: off.
- **R8 Count shown in "more options".** See R33.

### 1B. Opening, selecting, closing (`vd.h`, `bda.b`, `bj.a`)

Mouse buttons: Java button 1 -> event 0 (left), button 1 with Meta -> 2 (right), button 3 -> 2, button 2 -> 1
(middle, never used by menus) (`pm.a(boolean,MouseEvent):183-199`, `pm.mousePressed:43-56`). Only the first queued
click of the cycle is examined (`vd.h:114-118`).

- **R10 Left click, menu closed.** If the click is left (0) and `(lg.N == 1 && nba.j > 2)` or the top entry's action
  (mod 2000) is 1007, the click is treated as right (`vd.h:167-169`). Otherwise if `nba.j > 0` the top entry is
  executed (`vd.h:177-179` -> `bda.b:170-174`); with only Cancel present this executes Cancel (R60).
  `pfa.f:41-53` also normalises the top entry's `p` by subtracting 2000 in place.
- **R11 Right click, menu closed.** If `nba.j > 0` and the pointer is over something (`ek2 != null`), the menu
  opens at the click point (`vd.h:170-176` -> `ir.a`). A right click therefore always opens a menu, even with only
  Cancel. `lg.N` is the "mouse buttons" varp (client code 5) (`nj.a:115-126`); `lg.N == 1` = one-button mode.
- **R12 Pending drag.** If a widget drag candidate (`mba.n != null`) or minimap drag (`ei.d != 0`) is active when the
  click arrives, nothing runs immediately: left stores `hu.h = top` and `hi.G = 1`, right sets `hi.G = 2`
  (`bda.b:157-174`, `vd.h:171-176`). On release without the drag threshold being crossed, `bj.a:27-35` executes
  `hu.h` (`hi.G == 1`) or opens the menu at the press point (`hi.G == 2`) (`rm.a(int):76-82`,
  `client.java:1604-1612`). If the drag threshold is crossed (`rm.a:64-70`: more than `Cb` cycles held and pointer
  beyond `vc` px in x or y) the pending action is dropped; `vd.h:181-184` clears it once no drag is active.
- **R13 Menu open, left click.** The row under the pointer is found by the hit test of R25 (no `k` check); if a row
  is hit its entry is executed; the menu closes in every case, also when the click is outside (`vd.h:126-163`).
- **R14 Menu open, right/middle click.** Ignored; the menu stays open (`vd.h:126`, falls to `break block28`).
- **R15 Close on leaving.** With the menu open and no click this cycle, it closes when the pointer is more than 10 px
  outside the box: `x < menuX-10 || x > menuX+w+10 || y < menuY-10 || y > menuY+h+10` (`vd.h:119-125`, `io.b:88-94`).
- **R16 Other closes.** `qj.k:250-257` (count 0, list cleared, closed) is called from `ld.java:131`, `kv.java:567`,
  `tt.java:112` (contexts **unverified**, ld also clears player options, `ld.java:97-99`). The menu closes when an
  NPC referenced by any entry (`ega.a` action and `r == npcIndex`) is removed in the NPC update (`sh.java:144-146`,
  `hp.a(boolean,int):28-39`). `rca.l:224-251` (called on interface changes `ge.java:59`, `qj.java:106`) removes
  widget entries (p in 59,3,1007,19,11 via `fu.a:13`) only while closed (`jba.a:478-487`), recomputes size and
  closes when only Cancel remains. No key closes the menu inside `vd.h` (Esc behaviour **unverified**).

### 1C. Geometry, colours and drawing

- **R20 Font.** Text font `vd.J` and metrics `ma.m` are both `b12_full` (`cr.a(r,byte):375-376`,
  `ir.java:22 hh.n = "b12_full"`). The web client's `MENU_FONT = 496` must resolve to that name (id **unverified**
  here). No text shadow: both text calls pass shadow `-1` (`la.a(int[],int,String,int,int,f[],boolean,int):682-691`
  -> `la.a(int,int,int):561-570` sets `bf.h = -1`; title call `la.a(int,int,int,String,int,int):74-80`).
- **R21 Width.** `w = max(width("Choose Option"), max over entries of entryWidth) + 8` (`ir.a:52-63`). entryWidth =
  b12 width of `option + " " + target` (just `option` if target empty, `rt.a:156-164`, `wr.K = " "`) plus appended
  icon tags (R27), plus `otherlevel` sprite width + 4 when `o` (`tfa.a:55-97`).
- **R22 Position and clamp.** `x = clickX - w/2` (integer division); if `x + w > frameW` then `x = frameW - w`; then
  `x = max(x, 0)`. `y = clickY`; if `y + (16*n + 21) > frameH` then `y = frameH - (16*n + 21)`; then `y = max(y, 0)`
  (`ir.a:61-74`; `ve.K`/`ofa.c` = frame width/height). Note the clamp uses `16n+21` while the drawn height is
  `16n+22` (classic) or `16n+26` (skinned) (`ir.a:76`) - reproduce exactly.
- **R23 Height.** `h = 16*n + (vr.vb ? 26 : 22)` (`ir.a:76`, `rca.l:246`).
- **R24 Which style RuneScape uses.** Cache script 51 executes CS2 5424 with
  `[0x2B271C, 0, 0x6F695D, 0, 2026, 2027, 2029, 2028, 2030, 0xC6B895, 0xEEE5C6]` (decoded from `local/cache`
  index 12; see appendix A) which sets `vr.vb = true` and the colours of R26. Nothing in the cache calls 5425.
  The owner's original screenshot (`local/ref-owner/menu-chicken-original.png`) matches R26: body pixels `2a271d`
  (= 0x2B271C after capture), cream text, sprite header. When script 51 runs is **unverified** (find its trigger).
- **R25 Row hit test.** Classic: row i (i = 0 is Cancel/bottom) baseline `b = y + 31 + 16*(n-1-i)`, hit when
  `x < px < x+w` and `b-13 < py < b+3` (`vd.h:134-139`, `fg.a:138-141`). Skinned: `b = y + 33 + 16*(n-1-i)`, hit
  when `b-13 < py < b+4` (`vd.h:141-145`, `du.a:264-267, 305-307`). Cursor lookup uses `py <= b+3` inclusive in both
  styles (`fl.a:30-40`) - an off-by-one to reproduce.
- **R26 Skinned draw (`du.a:228-353`), RuneScape default.** Let `h' = h - 3`.
  1. Header 20 px: if sprites 2026/2027 are not loaded, fill `(x,y,w,20)` with `body`; else tile sprite 2026
     from `x + cap.w` `(w - 2*cap.w) / tile.w` times, draw 2027 at `x` and the horizontally mirrored 2027 at
     `x + w - cap.w` (`du.a:236-257`; mirror via `pga.c()` **unverified** as horizontal).
  2. Title "Choose Option" (`wr.C`) at `(x+3, y+14)` in text colour `0xC6B895` (`du.a:258`).
  3. Body fill `(x, y+20, w, h'-20)` colour `0x2B271C`, alpha `255-0 = 255` (`du.a:259`).
  4. Hover bar: for the hovered row with `k = true`, fill `(x, b-12, w, 16)` colour `0x6F695D`, alpha 255
     (`du.a:263-271`).
  5. Frame: bottom sprite 2029 tiled `(w - 2*corner.w)/2029.w` times at `y + h' - 2029.h`; side 2028 tiled
     `(h' - 20 - corner.h)/2028.h` times at `x` and mirrored at `x + w - side.w` from `y+20`; corner 2030 at
     `(x, y+h'-corner.h)` and mirrored at `(x+w-corner.w, y+h'-corner.h)` (`du.a:275-302`).
  6. Rows: text `option+" "+target(+icons)` at `(x+3, b)` colour `0xC6B895`, hovered and `k` -> `0xEEE5C6`
     (`du.a:303-347`); if `o`, sprite `otherlevel` at `(x + 5 + width(text), b - 12)` (`du.a:345-347`).
- **R27 Classic draw (`fg.a:119-184`), used only after CS2 5425 or before 5424 runs.** Fill whole box
  `(x,y,w,h)` with opaque `0x5D5447` (`fg.a:125`, `-10660793 = 0xFF5D5447`); fill header `(x+1, y+1, w-2, 16)` black
  (`fg.a:126`); 1 px black **outline** (not a fill) `(x+1, y+18, w-2, h-19)` (`fg.a:127` -> `r.e:253-254` -> `b` =
  outline, `cb.b:1126-1131`); title at `(x+3, y+14)` colour `0x5D5447` (`fg.a:131`); rows at `(x+3, b)` white
  `0xFFFFFF`, hovered and `k` -> yellow `0xFFFF00` (`fg.a:140-142, 175`). Body interior therefore stays `0x5D5447`.
- **R28 Icons in entry text.** For ground-item actions (`tf.a:38-43`: 6,23,45,12,25,58,1009) icons come from the
  item def (`r` = item id) field `r` (opcode 132), for entries with `u != -1` from item `u`, for NPC actions
  (`ega.a:14-17`: 48,21,30,8,18,20,1006; not the +2000 variants) from NPC field `Q` (opcode 160) of the transformed
  NPC, for loc actions (`bu.a:589-592`: 2,5,10,13,1001,44,1011) from loc field `g` (opcode 160) of the transformed
  loc. Each id maps through config `ts.T` to a sprite (`gr.x`) and is appended as `" <img=N>"` (`ci.a:90-114`).
  Applied in hover text, width and draw (`eh.a:24-54`, `tfa.a:61-92`, `fg.a:143-174`).
- **R29 Selectable flag.** Rows with `k = false` (only the greyed player line, R55) are never highlighted (`fg.a:140`,
  `du.a:267, 307`) but are still executed if clicked (`vd.h:146-158`), which is a no-op apart from R60.

### 1D. Hover text (top-left)

- **R30 When shown.** Not drawn while dragging (`mba.n != null`) or when `nba.j < 2` and no target mode
  (`eh.a:15-17`).
- **R31 Target-mode idle text.** If target mode is active and `nba.j < 2`: `fw.a + " " + vca.m + " ->"`
  (`eh.a:18-19`).
- **R32 Normal text.** Otherwise the default entry's `option + " " + target` plus icons (`eh.a:20-55`).
- **R33 More options.** If `nba.j > 2`, append `"<col=ffffff> / " + (nba.j - 2) + " more options"` (`eh.a:58-60`,
  `wr.D`).
- **R34 Draw.** If no hover-text widget is registered (`ed.a == null`, set by components with content type `pca.J`,
  `client.java:1592-1593`, `hca.a:249-254`) and game=0: b12 at `x = viewportX + 4`, baseline `viewportY + 16`
  (`qq.a`, `bm.e` are the viewport origin, `uv.a:47-48`), colour `0xFFFFFF` and shadow `0x000000`, both with alpha
  `192 + (Random(seed).nextInt() & 31)` where the seed `qe.N` changes every 1000 cycles from wall-clock time
  (`eh.a:62-66`, `la.a(int,int,int[],...):321-343`, `client.java:1265-1267`). If a widget is registered, it draws
  with that widget's font/colour/alignment (`eh.a:67-73`) - whether RS 623 has one is **unverified**.

### 1E. Scene entries (`uv.a:23-302`)

- **R40 Walk here.** If the pointer ray hits terrain inside the map (`uv.a:52-77`, stepping 0.01 along the ray;
  plane+1 under bridge flag `kca.M[1][x][y] & 2`), and not (target mode with mask bit 0x40), add
  `Walk here` (`sh.e`, default `wr.E`) with action 60, cursor `pu.q`, `q = tileX`, `s = tileY`, key 0
  (`uv.a:91`). The tile is offset by the local player's size (`uv.a:73-74`). `sh.e`/`pu.q` can be replaced by server
  packet 77 (`ii.java:1752-1759`: string if length > 2, then u16 BE cursor if length > 0, 65535 -> -1).
- **R41 Use/Cast on tile.** With target mode and mask bit 0x40: if the selected component still exists add
  `fw.a` / target `" ->"` action 57 cursor `pe.j` (`uv.a:80-86`); else clear target mode (`qd.a(74)`). No Walk here
  is added in this case.
- **R42 Face here.** Added before Walk here (so below it) only when `pca.B != 0` (`uv.a:88-90`), action 17, text
  `wr.F` "Face here", cursor -1. `pca.B` is set by server packet 114 (`ii.java:780-786`, u16 LE + u8 negated flag,
  gated by `so.a`; meaning of the u16 **unverified**).
- **R43 Entity iteration.** Entities hit-tested this frame are in list `gb.z`, sorted by descending `ub.x`
  (`qs.java:177-210`; meaning of `ub.x` believed to be draw depth, **unverified**). Each is processed in list order
  (`uv.a:95-300`). In RuneScape (`mfa.b = false`, `client.java:2177-2178`) entities on another plane are skipped
  (`uv.a:102`), so every "other plane" flag below is false in game=0.
- **R44 Co-located actors.** If the hit actor is a player/NPC standing exactly on its tile centre
  (`(x & 511) == 0` for even size, `== 256` for odd), NPCs then players (for a player primary: NPCs then other
  players; for an NPC primary: other NPCs then players) whose footprint lies inside its footprint are added first,
  then the primary itself (`uv.a:116-197`). Each actor is added once per cycle (`Dc == eba.t`).
- **R45 Ground items on a tile.** The tile's stack (`jq.u` keyed by plane/x/y) is kept sorted by value descending:
  a new item is inserted before the first item whose value is lower; value = `oba.J` (cost), times `amount+1` if
  stackable `xb == 1` (`nj.a:72-103`, `da.a:435-446`). Menu iteration goes tail -> head (`oe.d`, `oe.c(int)`
  `oe.java:118-146`, `uv.a:201, 245`), so the most valuable item's entries are added last = highest.
- **R46 Ground item entries (per item, in this order).** (a) target mode, same plane, mask bit 1, param check
  (R71): `fw.a`, target `vca.m + " -> <col=ff9040>" + name`, action 58, cursor `pe.j` (`uv.a:204-210`);
  (b) ops `p[4]..p[0]` (ground ops, default `[null,null,"Take",null,null]` from `qk.java:58/287`) with actions
  op1=6, op2=23, op3=45, op4=12, op5=25 and cursor `ega.c`, replaced by `O` if `db == idx`, by `E` if `I == idx`
  (`uv.a:211-241`); (c) `Examine` action 1009 cursor `nq.N`, `o` = other plane (`uv.a:244`). Target text is
  `"<col=ff9040>" + name` - **no amount** is shown. Key = item id, `q = tileX`, `s = tileY`.
- **R47 Loc entries.** Def resolved by id; if it has a transform list (`Db`) it is transformed with current varps
  (`fga.a(int, bn.t)`); a null transform yields no entries (`uv.a:248-253`). Then (a) target mode, same plane, mask
  bit 4, param check: action 44, target `vca.m + " -> <col=00ffff>" + name` (`uv.a:256-262`); (b) ops `W[4]..W[0]`
  with actions op1=2, op2=5, op3=10, op4=13, **op5=1001** (bottom group), cursor `ega.c`, `r` if `Pb == idx`, `Q`
  if `K == idx` (`uv.a:263-293`); (c) Examine action 1011, key = **transformed** def id `R`, cursor `nq.N`
  (`uv.a:295`). Op/use key = `ifa.a(pn,y,x)` = `baseId<<32 | 0x40000000 | rot<<20 | type<<14 | y<<7 | x`, plus
  `0x400000` if `m == 1` and the sign bit if interact type `q == 0` (`ifa.a:1708-1720`).
- **R48 Loc op gating.** Ops 150-154 are kept only on members worlds (`fga.java:756-762`); no "hidden" string
  filter exists in 623 (no `"hidden"` literal in the tree).
- **R49 NPC entries (`fe.a:25-125`).** Transform by `nb` (varbit/varp multi-NPC, `rb.a(bn.t)`); null transform -> no
  entries (`fe.a:34-36`). If `X == false` (opcode 107) -> no entries (`fe.a:37-39`). Name = `v`; if combat level
  `I != 0` append `rn.a(I, own.sd) + " (" + "level: " + I + ")"` (`fe.a:41-44`, `wr.G`). Then: (a) target: same
  plane, mask bit 2, param check -> action 20, target `vca.m + " -> <col=ffff00>" + name` (`fe.a:45-50`); (b) ops
  `ub[4]..ub[0]`, skipping "Attack" (localised `wr.B`) when `J != 0`, actions op1=48, op2=21, op3=30, op4=8, op5=18,
  cursor `ega.c` / `pb` if `fb == idx` / `r` if `q == idx` / `N` for "Attack" (`fe.a:58-89`); (c) if `J == 1`,
  "Attack" ops again with action + 2000 when `own.sd < I` (`fe.a:91-121`); (d) Examine 1006, cursor `nq.N`
  (`fe.a:124`). Target colour tag `<col=ffff00>`. Key = NPC index `xc`; `q = s = 0`. `rf.e` is constant false
  (`rf.java:28`), so the debug "n: op" relabel (`ce.a:22-36`) never applies.
- **R50 NPC `J` (attack priority mode).** Default -1 becomes 1 for RuneScape after decode (`rb.a(int):85-87`),
  opcode 158 forces 1, opcode 159 forces 0 (`rb.java:398-399, 441-445`). Ops 150-154 kept only on members worlds
  (`rb.java:448-451`).
- **R51 Level colour `rn.a(npcOrOtherLevel, ownLevel)` (`rn.a:104-131`).** `d = own - other`:
  `d < -9` ff0000; `-9..-7` ff3000; `-6..-4` ff7000; `-3..-1` ffb000; `0` ffff00; `1..3` c0ff00; `4..6` 80ff00;
  `7..9` 40ff00; `d > 9` 00ff00. Exact thresholds: `<-9`, `<-6`, `<-3`, `<0`, `>9`, `>6`, `>3`, `>0`, else.
- **R52 Players: self.** The local player only ever produces `fw.a` / `vca.m + " -> <col=ffffff>Self"` action 50
  when target mode has mask bit 0x10 (`mga.a:47-52`, `wr.P`). No ops, no Examine, no name line.
- **R53 Player name.** If `xd != 0`: `name` (xd == -1) or `name + " (skill: " + xd + ")"` (`mga.a:56-57`, `wr.H`).
  Else `name + colour + " (level: " + sd + ")"`, or `"(level: " + sd + "+" + (Bd - sd) + ")"` when `sd < Bd`
  (`mga.a:73`). Colour is `rn.a(other.sd, own.sd)` unless both have `ad != -1` and
  `|own.sd - other.sd| > max(own.ad, other.ad) + 10*min(own.sd, other.sd)/100 + 5` -> `<col=ffffff>`
  (`mga.a:59-72`). `name` = `rda.a(true)` (whether it includes titles is **unverified**).
- **R54 Player ops.** (a) target, same plane, mask bit 8 -> action 16, target `vca.m + " -> <col=ffffff>" + name`
  (`mga.a:76-78`). (b) for slot 7..0 with non-null text `pca.K[slot]`: action `nfa.v[slot]` =
  `[15, 49, 9, 4, 22, 51, 46, 47][slot]` (`nfa.java:92`) plus 2000 when: text is "Attack" (game=0) and
  `own.sd < other.sd`; but if both `id != 0`, +2000 iff `id` equal, else +0 (overrides the level test); for any
  other text, +2000 iff `ia.g[slot]` ("below Walk here") (`mga.a:80-99`). Cursor `oga.mb[slot]`, `ega.c` if -1.
  Target `"<col=ffffff>" + name`, key = player index.
- **R55 Greyed line.** For an other-plane player: one entry option `"<col=cccccc>" + name`, target "", action -1,
  `k=false`, `o=true` (`mga.a:102-104`). Unreachable in game=0 (R43).
- **R56 Walk here gets the player's name.** After a same-plane player's entries, the first action-60 entry's target is
  set to `"<col=ffffff>" + name` (`mga.a:105-115`); with several players the last processed wins.
- **R57 PlayerOption packet 11.** `str option (null-terminated), u16 LE cursor (65535 -> -1), u8 priority, u8 slot as
  128-v (1..8)`; text "null" (case-insensitive) clears; `ia.g = (priority == 0)` (`ii.java:731-748`, `un.j:665-669`,
  `un.v:633-638`). Cleared on `ld.java:97-99`.

### 1F. Minimap

- **R58 Minimap entries.** Only when not open, minimap state `wb.b` 0 or 3, pointer inside the minimap mask rows
  (`client.java:1527`). Tile from pointer, camera yaw and zoom (`client.java:1528-1549`). Target mode with mask 0x40:
  action 57 key 1 `u = component Kb`, target " ->" (`client.java:1550-1553`). Otherwise Walk here action 60 key **1**
  cursor `pu.q` (`client.java:1558`). Face here on the minimap is game=1 only (`client.java:1555-1557`).

### 1G. Widget entries (`ag.a:117-157`)

- **R60 Any execution leaves target mode.** After every dispatched action except 19 (which returns early) the
  client calls `qd.a` if target mode is active, firing the source component's `Fb` (onTargetLeave) hook
  (`uba.a:1143-1145`, `qd.a:46-66`). This includes Cancel (1003, no branch) and clicking nothing.
- **R61 Widget order.** For each widget under the pointer, appended in this order: (a) target entry action 3 if target
  mode, events bit 22 set (`aba.a(int):11-15`), mask bit 0x20, param check; target `vca.m + " -> " + kc` (no colour
  added), cursor `pe.j`; the selected widget itself is **not** excluded; (b) ops 10..6 action 1007, key = op number;
  (c) the "Use"-style entry action 19: only if events target mask `(u >> 11) & 127 != 0` (`aba.d`, `am.a:64-69`)
  and `Xc` (target verb) non-blank; option `Xc`, cursor `Cc` (`ml.a:29-41`); (d) ops 5..1 action 59, key = op
  number; (e) Continue action 11 if events bit 0, text `K` or "Continue" (`wr.n`) (`ag.a:149-155`).
- **R62 Widget op gating.** Op n (0-based) appears when (events bit `1+n` set **or** the component has an onOp hook
  `o`) and `p[n]` is non-null and non-blank after trim; with console `qa_op_test` it shows `Hidden-n`
  (`saa.a:192-206`, `ag.java:712-714`). Cursor `ac[n]` under the same gate, else -1 -> `hba.b` (`gaa.a:30-39`).
  All widget entries carry `q = fd` (slot), `s = Lc` (packed parent<<16|child), `u = Kb` (item id), target `kc`.
- **R63 Widget display order** (consequence of R5): top to bottom: target(3), Continue(11), op1..op5(59), Use(19),
  op6..op10(1007), then anything in the >=1000 group below, Cancel. Left click on a widget whose only entries are
  ops 6-10 opens the menu (R10).
- **R64 Item examine, Wear, Drop etc.** are ordinary widget ops of the inventory/equipment components (cache text +
  server events); there is no native item-examine action. Item default inventory ops are
  `[null,null,null,null,"Drop"]` (`qk.java:59/288`) but menu text comes from the component `p[]`, which the
  CS2/server set (**unverified** which CS2 copies item ops).
- **R65 Chat names, friends, clan, orbs, compass.** Not built natively: no "Add friend"/"Face North" strings exist in
  the tree; they are widget ops from cache interfaces (R61).
- **R66 Keyboard op shortcuts.** Components with key bindings (`Yb` modifier mask: 8 = no Shift/Ctrl/Alt, 1 = Ctrl
  required, 2 = Alt, 4 = Shift) fire op 1-10 directly or enter target mode (index 10) without the menu
  (`client.java:1458-1465`).

### 1H. World map
- **R67** On the world map component (`w == ffa.I`, `ts.s`), map elements with ops `vc.L[4..0]` add actions 1004,
  1010, 1012, 1008, 1002 (op5..op1), cursor -1, target = element name `z` (`rw.a(int,byte,int):53-79`). Dispatch
  fires CS2 client events only, no packet (`ib.a:10-33`). (The plan's description of `rw.java` as inventory ops is
  wrong.)

### 1I. Target modes

- **R70 Entering.** Action 19 on a widget: clear any previous target (`qd.a(50)`), then `wa.a(mask, comp, param)`:
  `gf.e = mask`, `pe.j = comp.ab` (target cursor), `qca.O = true`, `hba.b = comp.Jc`, `ad.o = Lc`, `bu.j = param`,
  `mba.z = fd`, `wt.e = Kb`, run `Ib` (onTargetEnter); `fw.a = Xc` (or "Null"), `vca.m = kc + "<col=ffffff>"`
  (`uba.a:674-686`, `wa.a:28-49`). CS2 6717 and keyboard index 10 enter it the same way (`ot.java:2253-2260`).
  While active, `hba.b` is not reset each cycle (`uba.a:497-499`).
- **R71 Param check.** If `bu.j != -1` the target must have param `bu.j` with a value different from the param's
  default `fq.e` (NPC `rb.a`, loc `fga.a`, item `oba.a`, widget `n.a`) (`fe.a:46-47`, `uv.a:206-207, 258-259`,
  `ag.a:121-122`).
- **R72 Mask bits.** 1 ground item, 2 NPC, 4 loc, 8 player, 0x10 self, 0x20 widget, 0x40 tile/minimap
  (`uv.a:207, 259, 80`, `fe.a:47`, `mga.a:48, 76`, `ag.a:122`, `client.java:1550`).
- **R73 Entries during target mode.** Target entries are added **in addition** to normal ops, Walk here (except
  R41) and Examine; R5 lifts them to the top.
- **R74 Leaving.** R60; also `qd.a` from `uv.a:83` / `client.java:1552` (selected component vanished),
  `ji.java:555-557`, `ot.java:2258`, `client.java:1462`. Right click alone does not leave it.

### 1J. Execution side effects (`uba.a(int,int,rm,int):656-1153`)

- **R80** `p >= 2000` is reduced by 2000 before dispatch (`uba.a:667-669`). `q`/`s`/`r` give the params
  (`uba.a:663-666`). Entity actions require the entity to still exist (`fq.d[index]`, `wm.x` lookups).
- **R81 Click cross.** Actions 17, 57 and scene 60 set a yellow cross (`vs.g = 1`); every packet-sending entity and
  examine action sets red (`vs.g = 2`) at the click point (`fw.e`, `as.x`); the counter `ir.n += 20` per cycle and
  the cross hides at 400 (`uba.java:483-485`). Minimap 60 (key 1) sets no cross (`uba.a:1070-1094`).
- **R82 Ctrl byte.** Every movement/interaction packet carries `1` if Ctrl is held (force run).
- **R83 Staff teleport.** If `i.e > 0` and Ctrl and Shift are held, 60/17 and the minimap drag send the console
  command `tele plane,x>>6,y>>6,x&63,y&63` instead (`uba.a:729-742, 1070-1093`, `mk.a:7-14`; `i.e` meaning
  **unverified**).
- **R84 Destination flag / path.** After entity actions the client computes a local path flag via `pea.a`/`raa.a`/
  `bm.a` (no extra packet in those methods: no `hp.a` call in `pea`, `bm`, `mk`, `ib`).

## 2. Action-code table

Byte notation: `u8`, `u8a` = v+128, `u8c` = -v, `u8s` = 128-v, `u16` BE, `u16le`, `u16a` = BE with low byte +128,
`u16lea` = low+128 then high, `i32` BE, `i32le`, `i32v1` = bytes `[>>16, >>24, v, >>8]` (server `inverse32`).
Buffer writers (class `un`): `a(byte,int)` u24; `a(int,-17414)` u16le; `a(int,byte -58)` u16a; `e(int,2)` u16lea;
`e(byte,int)` u16; `c(byte,int)` i32; `f(int,-1358200824)` i32le; `b(int,byte<=-115)` i32v1; `f(byte 58,int)` u8;
`g(v,0)` u8c; `i(-2,v)` u8s; `c(int<-38, v)` u8a (`un.java:33-761`). `ctrl` = Ctrl held, `x = vd.H+q`,
`y = jt.w+s`, `src*` = selected component (`ad.o` packed id, `mba.z` slot, `wt.e` item).

| Code | Meaning (builder) | Packet (size) | Body | Ours `CLIENT_PACKET_SIZES` |
| --- | --- | --- | --- | --- |
| -1 | greyed player line (`mga.a:103`) | none | - | - |
| 2 | loc op1 | 50 (7) | u16lea id, u16a x, u16lea y, u8c ctrl (`uba:1003-1015`) | 50:7 ok |
| 3 | use/cast on widget (`ag.a:123`) | 70 (16) | i32 target Lc, u16lea src item, u16a src slot, u16lea target Kb, u16le target fd, i32le src Lc (`vea.a:21-44`) | 70:16 ok |
| 4 | player op4 | 63 (3) | u8s ctrl, u16a index | 63:3 ok |
| 5 | loc op2 | 81 (7) | u8c ctrl, u16a id, u16le y, u16a x | 81:7 ok |
| 6 | ground op1 | 25 (7) | u8c ctrl, u16a x, u16lea id, u16le y | 25:7 ok |
| 8 | NPC op4 | 30 (3) | u16lea index, u8s ctrl | 30:3 ok |
| 9 | player op3 | 44 (3) | u16 index, u8c ctrl | 44:3 ok |
| 10 | loc op3 | 36 (7) | u8s ctrl, u16lea id, u16le x, u16 y | 36:7 ok |
| 11 | Continue | 11 (6) | u16lea slot (q), i32v1 Lc (s); only if `client.wb == null` (`dba.a:16-24`) | 11:6 ok |
| 12 | ground op4 | 51 (7) | u16a id, u16le y, u8 ctrl, u16le x | 51:7 ok |
| 13 | loc op4 | 54 (7) | u16a x, u16lea id, u8s ctrl, u16lea y | 54:7 ok |
| 15 | player op1 | 67 (3) | u8 ctrl, u16lea index | 67:3 ok |
| 16 | use/cast on player | 48 (11) | u8c ctrl, u16lea index, u16a src item, u16lea src slot, i32 src Lc | 48:11 ok |
| 17 | Face here | 26 (4) | u16le y, u16 x (`uba:729-742`) | 26:4 ok |
| 18 | NPC op5 | 32 (3) | u16a index, u8 ctrl | 32:3 ok |
| 19 | select target (widget) | none (local, R70) | - | - |
| 20 | use/cast on NPC | 60 (11) | u8s ctrl, u16a src item, i32v1 src Lc, u16lea src slot, u16a index | 60:11 ok |
| 21 | NPC op2 | 6 (3) | u16le index, u8s ctrl | 6:3 ok |
| 22 | player op5 | 27 (3) | u8c ctrl, u16le index | 27:3 ok |
| 23 | ground op2 | 24 (7) | u16 id, u8c ctrl, u16a x, u16le y | 24:7 ok |
| 25 | ground op5 | 47 (7) | u16le y, u8 ctrl, u16lea x, u16lea id | 47:7 ok |
| 30 | NPC op3 | 80 (3) | u8s ctrl, u16a index | 80:3 ok |
| 44 | use/cast on loc | 62 (15) | i32 src Lc, u16 id, u16le x, u16 y, u16 src item, u16lea src slot, u8c ctrl | 62:15 ok |
| 45 | ground op3 | 55 (7) | u16le y, u16le id, u8 ctrl, u16le x | 55:7 ok |
| 46 | player op7 | 10 (3) | u8a ctrl, u16a index | 10:3 ok |
| 47 | player op8 | 64 (3) | u8 ctrl, u16lea index | 64:3 ok |
| 48 | NPC op1 | 41 (3) | u8s ctrl, u16lea index | 41:3 ok |
| 49 | player op2 | 28 (3) | u8 ctrl, u16 index | 28:3 ok |
| 50 | use/cast on self | 48 (11) | as 16 with own index `jda.v.xc` (`uba:1121-1132`) | 48:11 ok |
| 51 | player op6 | 53 (3) | u8a ctrl, u16a index | 53:3 ok |
| 57 | use/cast on tile | 18 (12) | u16lea y, u16le x, u16a src item, i32le src Lc, u16le src slot | 18:12 ok |
| 58 | use/cast on ground item | 29 (15) | u8c ctrl, u16a src slot, u16 y, u16lea x, u16le id, i32v1 src Lc, u16a src item | 29:15 ok |
| 59 | widget op1-5 (key = op) | op1 13, op2 22, op3 23, op4 43, op5 4 (8) | i32 Lc, u16a slot, u16lea item Kb (`bda.a:43-103`, `bba.a:10-17`); requires logged in and events bit op (CS2 onOp `o` runs first regardless) | all 8 ok |
| 60 | Walk here (scene key 0) | 39 (5) | u8 ctrl, u16a x, u16 y (`ae.a:222-241`) | 39:5 ok |
| 60 | Walk here (minimap key 1) | 45 (18) | 5 bytes as 39, then u8 -1, u8 -1, u16 camera yaw `hu.g`, u8 57, u8 `oc.F`, u8 `ww.X`, u8 89, u16 `jda.v.r`, u16 `jda.v.s`, u8 63 (`uba:1073-1084`) | 45:18 ok |
| 1001 | loc op5 | 38 (7) | u8c ctrl, u16lea id, u16lea y, u16le x | 38:7 ok |
| 1002/1008/1012/1010/1004 | world-map element op1..op5 | none (CS2 events `ib.a`) | - | - |
| 1003 | Cancel | none (then R60) | - | - |
| 1006 | NPC Examine | 75 (2) | u16 transformed NPC def id `Ab`, resolved at dispatch (`uba:1025-1042`) | 75:2 ok |
| 1007 | widget op6-10 (key = op) | op6 2, op7 37, op8 78, op9 12, op10 0 (8) | as 59 | all 8 ok |
| 1009 | ground item Examine | 68 (2) | u16 item id | 68:2 ok |
| 1011 | loc Examine | 16 (2) | u16 transformed loc id (key) | 16:2 ok |
| 2000+X | de-prioritised X (NPC Attack, player ops) | same as X | - | - |

Server decoder cross-check (`~/Repositories/2010scape/packages/engine/src/game/world.ts`): Walk/MinimapWalk
(39/45, `world.ts:560-576`), examines 16/75/68 read `u16` (`world.ts:591-605`), ItemOnItem 70 (`world.ts:606-608`),
ItemOnGroundItem 29 (`world.ts:640-642`), InterfaceOnPlayer 48 (`world.ts:655-658`), ItemOnNpc 60 (`world.ts:667-668`),
ItemOnObject 62 (`world.ts:954-956`) all match the layouts above. `CLIENT_PACKET_SIZES`
(`src/game/shared/packet-sizes.ts`) matches every row. The only size-table-independent conflicts are listed in 4.

## 3. Insertion-order algorithm (pseudocode)

```
cycle():
  if !menuOpen: entries = [CANCEL]                                  # R1
  hoverCursor = targetMode ? selected.Jc : -1                        # uba.a:497-499
  traverse interface layers in component index order:               # R3
    for comp under pointer:
      if comp.clickBlocking and !menuOpen: entries = [CANCEL]        # R4
      if !menuOpen: addWidget(comp)                                  # R61
      if comp is viewport and !menuOpen: addScene()                  # R40-R56
      if comp is minimap and !menuOpen: addMinimap()                 # R58
  finalize()

add(e): if !menuOpen and len(entries) < 500: entries.append(e)       # R2 (cursor -1 -> hoverCursor)

addScene():
  if rayHitsTerrain:
    if targetMode and mask&0x40: add(target tile 57) or clearTarget
    else: if faceHereEnabled: add(17); add(Walk here 60)
  for hit in hitList (sorted by ub.x desc):
    if hit.plane != localPlane: continue                             # game=0
    if actor centred on tile: add co-located NPCs/players (once each)
    add primary: player->addPlayer, npc->addNpc, groundTile->for item tail..head: addItem, loc->addLoc

addNpc(def): def = transform(def); if null or !def.clickable: return
  name = def.name + (def.level ? rn(def.level, own) + " (level: L)" : "")
  if target and mask&2 and paramOk: add(20 "Use X -> <col=ffff00>name")
  for i in 4..0: if op[i] and !(def.J != 0 and op[i]=="Attack"): add(NPC_CODE[i])
  if def.J == 1: for i in 4..0: if op[i]=="Attack": add(NPC_CODE[i] + (own < def.level ? 2000 : 0))
  add(1006 Examine)

finalize():                                                          # R5 vd.h
  low  = [e for e in entries if e.p >= 1000]           # keeps order, Cancel first
  A    = [e for e in entries if e.p < 1000 and e.p not in {57,44,20,58,16,50,3}]
  B    = [e for e in entries if e.p in {57,44,20,58,16,50,3}]
  entries = low + A + B                                # display = reversed(entries)
  default = entries[-1] if len>1 else none             # R6 (R7 debug shift: entries[-2])
```

## 4. Contradictions with our code and open items

1. **Cancel code.** Original Cancel is 1003 (`nr.b:124`); 1006 is NPC Examine (`fe.a:124`, `uba:1025`).
   `src/ui/menu.ts:17` `Cancel: 1006` is wrong and must become 1003 before anything keys on 1006.
2. **No reorder.** Neither `src/ui/input.ts:121-128` nor `src/picking.ts` applies R5; widget target entries (3) sit
   below ops 6-10 instead of on top; scene entries are distance-sorted with closures (`picking.ts:68-92`).
3. **Menu style.** `menu.ts:84-99` draws classic geometry but fills the body black (original classic: outline only,
   body stays `0x5D5447`, R27) and adds a text shadow 0 (original: none, R20). RuneScape actually uses the skinned
   style of R26 (script 51); `menu.ts` `hd ? 26 : 22` treats `vr.vb` as an HD flag, which it is not (R23), and
   `rowAt` always uses +31/+3 (R25).
4. **CS2 5424-5427 misread.** `src/ui/widget-commands.ts:27` stores 5424 as "graphicsSprites" (it is the menu skin,
   R24); `src/login/loginCommands.ts:98-99` discards 5426/5427 (they set `ui.d`/`ega.c` default op cursor and `nq.N`
   examine cursor, `ot.java:946-954`; script 1129 pushes 36,41 and 46,-1).
5. **Use entry.** `input.ts:114` adds "Use" with fallback text when the mask is non-zero; original requires
   non-blank `Xc` (R61c). `input.ts:106` excludes the selected widget itself; original does not. No param check
   (R71). `input.ts:125` replaces Cancel in target mode; original keeps the same Cancel (R1).
6. **Ground item amount.** `picking.ts:90` appends `(amount)`; original target is `<col=ff9040>name` only (R46).
7. **Scene coverage.** No Examine entries, no level suffix, no transforms, no target entries, no Walk-here player
   name, no Face here, PlayerOption 11 stored but ignoring priority/cursor (`game-view.ts:80`, `picking.ts:81`).
8. **Owner screenshot "bold font".** Source font is `b12_full` for both rows and title (R20). If ours looks heavier,
   the cause is glyph rendering/scaling or the shadow, not the font choice (**unverified** until a pixel diff).
9. **Server naming.** Server `ClientProt.WalkHere = 26` (`packages/shared/src/protocol.ts:97`) is the client's
   "Face here" action 17, only offered when packet 114 enabled it (R42). Server decodes it as a walk
   (`world.ts:562-564`); the client name says face. Server has no decoder for client 18 (use on tile, action 57)
   in `world.ts` (grep found none) - **unverified** whether gameplay needs it.
10. **Plan text.** `rw.java` is the world-map element menu, not inventory ops (R67). The ground-item builder's
    "Use X -> Y" for items in target mode is action 58, the loc one 44, as the plan says.
11. **Unverified:** trigger of script 51; whether `pga.c()` mirrors horizontally; meaning of `ub.x` (pick order),
    `ee.e` rectangles, `i.e`, `so.a` gate of packet 114, `rda.a(true)` name format; exact per-character behaviour of
    the hover-text jitter (`nArray2[i] = i`, `la.a:331-342`); whether an `ed.a` hover-text widget exists in RS 623;
    menu close on Esc; contexts of `qj.k` callers.

## 5. Test fixtures

Notation: fixture = state -> expected rows **top to bottom** as `option | target | code | key,q,s`. Synthetic
definitions are given inline (fields named as in R-rules); "own" = local player combat level. All fixtures start
from R1 (Cancel present) and run `finalize()`. `C` = `Cancel | "" | 1003 | 0,0,0`.
`Y(n)` = `<col=ffff00>`, `W` = `<col=ffffff>`, `O` = `<col=ff9040>`, `L` = `<col=00ffff>`.

| # | Input state | Expected rows (top -> bottom) | Rules |
| --- | --- | --- | --- |
| F1 | nothing under pointer, no terrain | C | R1 |
| F2 | terrain tile (10,20) only | Walk here \| "" \| 60 \| 0,10,20; C | R40 |
| F3 | F2 + packet 77 "Go here", cursor 12 | Go here \| "" \| 60 (cursor 12); C | R40 |
| F4 | F2 + pca.B=1 | Walk here 60; Face here \| "" \| 17; C | R42, R5 |
| F5 | NPC idx 5 name Chicken level 1 ops [null,Attack,...] J=1, own 3, tile | Attack \| Y Chicken + `<col=c0ff00> (level: 1)` \| 21; Walk here 60; Examine \| same \| 1006; C | R49, R51, owner screenshot |
| F6 | F5 with own 30 | level colour `<col=00ff00>` | R51 |
| F7 | NPC Hans level 0 ops [Talk-to] | Talk-to \| Y Hans \| 48; Walk here; Examine \| Y Hans \| 1006; C | R49 |
| F8 | NPC level 10, own 10 | suffix colour ffff00 | R51 d=0 |
| F9 | own-npc = -1 | ffb000 | R51 |
| F10 | own-npc = -3 / -4 | ffb000 / ff7000 | R51 boundary |
| F11 | own-npc = -6 / -7 | ff7000 / ff3000 | R51 |
| F12 | own-npc = -9 / -10 | ff3000 / ff0000 | R51 |
| F13 | own-npc = 1 / 3 / 4 | c0ff00 / c0ff00 / 80ff00 | R51 |
| F14 | own-npc = 6 / 7 / 9 / 10 | 80ff00 / 40ff00 / 40ff00 / 00ff00 | R51 |
| F15 | NPC level 50 Attack op1, J=1, own 20 | Walk here 60; Examine 1006; Attack \| ... \| 2021; C | R49c, R5 |
| F16 | F15 with J=0 (opcode 159) | Attack 21; Walk here; Examine; C | R50 |
| F17 | F15 with own 60 | Attack 21; Walk here; Examine; C | R49c |
| F18 | NPC ops [Talk-to, Attack, Pickpocket, null, Trade], J=1, own > level | Attack 21; Talk-to 48; Pickpocket 30; Trade 18; Walk here 60; Examine 1006; C (insertion: Walk, Trade, Pickpocket, Talk-to, Attack) | R49 order |
| F19 | NPC with nb transform -> null | Walk here; C | R49 |
| F20 | NPC transform -> def "Guard" | entries use the transformed name/ops; Examine sends transformed id | R49, 1006 |
| F21 | NPC clickable X=false | Walk here; C | R49 |
| F22 | NPC all ops null | Walk here; Examine; C | R49d |
| F23 | NPC op cursor: fb=0 pb=7, op0 Talk-to | Talk-to cursor 7 | R49 |
| F24 | two NPCs centred on same tile, primary B, co-located A | B entries above A entries | R44 |
| F25 | NPC not centred (moving) overlapping another | only hit-list order applies | R44 |
| F26 | Player "Bob" level 50, own 50, options slot1 "Follow" prio1, slot3 "Trade with" prio1 | Follow \| W Bob + `<col=ffff00> (level: 50)` \| 15; Trade with \| ... \| 9; Walk here \| W Bob \| 60; C | R54, R56 |
| F27 | F26 + packet slot 2 (index 1) "Attack" prio 1, other level 50, own 40 | Follow 15; Trade with 9; Walk here \| W Bob \| 60; Attack 2049; C | R54 |
| F28 | F27 with own 60 | Attack 49 above Walk here | R54 |
| F29 | F27 both id=3 (same team), own 60 | Attack 2049 | R54 override |
| F30 | F27 ids 3 and 4, own 40 | Attack 49 (override drops level rule) | R54 |
| F31 | option "Challenge" with priority byte 0 | Challenge at 2000+code under Walk here | R54, R57 |
| F32 | PlayerOption packet text "null" slot 2 | slot 2 removed | R57 |
| F33 | Player cursor 65535 | cursor -1 -> hover cursor | R57 |
| F34 | Player xd=-1 | target W name (no level) | R53 |
| F35 | Player xd=1200 | "name (skill: 1200)" | R53 |
| F36 | Player sd 100, Bd 103 | "(level: 100+3)" | R53 |
| F37 | Both ad=5, own 60, other 75 | diff 15 not > 5+6+5=16 -> rn colour ff7000 | R53 |
| F38 | Both ad=1, own 60, other 75 | diff 15 > 1+6+5=12 -> `<col=ffffff>` | R53 |
| F39 | Self under pointer, no target | Walk here; C | R52 |
| F40 | Self, target mask 0x10, verb Cast, name `<col=00ff00>Cure Me` | Cast \| `<col=00ff00>Cure Me<col=ffffff> -> <col=ffffff>Self` \| 50; Walk here; C | R52, R5 |
| F41 | Two players on pointer, P1 then P2 in hit list | Walk here target = W P2 name | R56 |
| F42 | Tile stack: item A (cost 10, not stackable), item B (cost 1, stackable, amount 99 -> value 100); default ops | Take \| O B \| 45; Take \| O A \| 45; Walk here; Examine \| O B \| 1009; Examine \| O A \| 1009; C | R45, R46 |
| F43 | ground item with default ops | Take 45 (op3) | R46 |
| F44 | ground item amount 5 | target has no "(5)" | R46 |
| F45 | ground item with op5 cursor E (I=4) | cursor E | R46 |
| F46 | Loc door ops [Open,null,null,null,null] | Open \| L Door \| 2; Walk here; Examine \| L Door \| 1011; C | R47 |
| F47 | Loc ops [Open,null,null,null,Inspect] | Open 2; Walk here 60; Examine 1011; Inspect 1001; C (low group insertion Cancel, Inspect, Examine) | R47, R5 |
| F48 | Loc with transform -> null | Walk here; C | R47 |
| F49 | Loc transformed by varbit | ops/name from transformed def; examine key = transformed id; op key high word = base id | R47 |
| F50 | Loc op on non-members world opcode 150 | absent | R48 |
| F51 | hit list [loc L ops [Open], NPC N ops [Talk-to], tile with item I] | Take I 45; Talk-to N 48; Open L 2; Walk here; Examine I 1009; Examine N 1006; Examine L 1011; C | R5, R43 |
| F52 | Target: item "Bronze dagger" mask 2 on Chicken | Use \| `<col=ff9040>Bronze dagger<col=ffffff> -> <col=ffff00>Chicken...` \| 20; Attack 21; Walk here; Examine; C | R73, R5 |
| F53 | Target mask without bit 2 on NPC | normal NPC rows only | R72 |
| F54 | Target with param id p, NPC lacks p | no 20 entry | R71 |
| F55 | Target mask 0x40 on terrain | Use \| " ->" \| 57; C (no Walk here) | R41 |
| F56 | Target mask 4 on loc | 44 entry on top | R47a |
| F57 | Target mask 1 on ground item | 58 entry on top | R46a |
| F58 | Target mask 8 on player | 16 on top; then player ops; Walk here W name | R54 |
| F59 | Target mode (verb Use, component name kc), nothing under pointer | rows C; hover text `"Use " + kc + "<col=ffffff> ->"` | R31, R70 |
| F60 | Widget ops op1 Wield, op10 Examine (events bits 1 and 10), mask 0, Continue off | Wield 59 (key 1); Examine 1007 (key 10); C | R61, R63 |
| F61 | Widget with target verb Xc "Use", mask non-zero, ops [Eat,_,_,_,Drop] | Eat 59/1; Drop 59/5; Use 19; C | R61c |
| F62 | Widget mask non-zero but Xc blank | no 19 entry | R61c |
| F63 | Widget op text present but events bit off and no onOp | op absent | R62 |
| F64 | Widget op events bit off but onOp hook set | op present | R62 |
| F65 | Widget op text "  " | absent | R62 |
| F66 | Widget only ops 6-10, left click | menu opens (R10), nothing executed | R10 |
| F67 | Widget Continue bit 0, K null | Continue 11 top | R61e |
| F68 | Target mode on widget with bit 22 and mask 0x20 | target 3 at top above Continue/ops | R63 |
| F69 | Click-blocking (cd) component above viewport | rows only from components after it | R4 |
| F70 | two overlapping components A (index 0) and B (index 1) | B's entries above A's | R3 |
| F71 | Minimap point, no target | Walk here 60 key 1; C | R58 |
| F72 | Minimap with target mask 0x40 | 57 key 1 target " ->"; C | R58 |
| F73 | F5 with own 30 (4 entries) | hover text `Attack <col=ffff00>Chicken<col=00ff00> (level: 1)<col=ffffff> / 2 more options` | R32, R33 |
| F74 | count 2 | no "more options" | R33 |
| F75 | menu width: entries text widths 80, 120 | w = max(width("Choose Option"),120)+8 | R21 |
| F76 | open at x=10, w=100, frame 765 | x = 0 | R22 |
| F77 | open at y=480, n=5, frame 503 | y = 503-101 = 402 | R22 |
| F78 | skinned hit test row i | baseline y+33+16(n-1-i), band (b-13,b+4) | R25 |
| F79 | Dispatch p=2021 | sends NPC op2 packet (2021-2000=21) | R80 |
| F80 | Cancel while target mode | target cleared, no packet | R60 |
| F81 | Ctrl held, Walk here q=10 s=20, base (3200,3200) | packet 39 body `01 0C 0A 0C 94` | R82, table |
| F82 | NPC Examine on transformed NPC | packet 75 `u16 transformedId` | table |

Every packet row in section 2 also needs one byte-assert fixture (M7). F81: x = 3210 = 0x0C8A, `u16a` -> `0C 0A`
(0x8A + 0x80 = 0x10A, low byte 0x0A); y = 3220 = 0x0C94, `u16` -> `0C 94`.

### Screenshot cases (reference client vs ours, crop menu + hover text)

1. Chicken in Lumbridge, right-click (matches `local/ref-owner/menu-chicken-original.png`).
2. Hans in Lumbridge castle courtyard (Talk-to / Walk here / Examine / Cancel).
3. NPC with higher level than the test account (Attack below Examine, R49c), e.g. a Lumbridge guard if higher.
4. Lumbridge castle door (loc ops + Examine, cyan target).
5. Ground item pile of two different items dropped by the test account (value order, no amounts).
6. Second test account as other player (player options from server, Walk here with player name).
7. Inventory item right-click (widget ops 1-5, Use, op10 Examine).
8. Item selected ("Use X ->") hover text with nothing under pointer.
9. Item selected over an NPC (Use X -> NPC on top).
10. Spell selected over terrain with tile mask (no Walk here).
11. Menu near the right and bottom edges (clamping, R22).
12. Hover text with "/ N more options" on a crowded tile.

## Appendix A: how script 51 values were obtained

Read-only scan of `~/Repositories/2010scape/local/cache` index 12 with the server's
`packages/cache/src/store.ts` + `clientscript.ts` (scratch script, not committed): script 51 pushes the 11 ints
`2828060, 0, 7301469, 0, 2026, 2027, 2029, 2028, 2030, 13023381, 15656390` then op 5424; script 1129 pushes
`36, 41` -> 5426 and `46, -1` -> 5427. No script uses 5425. Mapping of the 11 ints to fields: `ot.java:913-924`
(`jn.O, gr.m, raa.p, fs.p, qt.g, jea.b, eea.h, aj.l, vaa.r, gca.G, ok.f`).
