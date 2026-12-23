# CS2 opcode coverage (static scan)

Scope: opcode literals handled in `src/ui/*.ts` and `src/login/loginCommands.ts`,
found by `rg` over `case N:`, `opcode === N`, `includes`/`Set` membership and
range checks. Line numbers are as scanned; re-check after edits.

STUB = yes when the handler is a no-op, consumes operands and discards them,
pushes a constant, or throws "Unsupported". `this.stub()` calls are included.
Range-based handlers are listed as one row with the range.

Excluded: `src/ui/vm.ts` operand-mode switch (cases 0-6, not opcodes), the
`src/ui/runtime.ts` server-packet switch (`PACKETS`, not CS2), and the
`src/ui/script.ts` interpreter ops.

Widget ids 2000-2499 and 2500-2505, 2600-2612, 2700-2701, 2800-2802 are
remapped by `-1000` to the 1000-1499 setters at `src/ui/widget-commands.ts:53-55`
and are not listed separately.

## Table 1: opcodes handled in src/ui and src/login

| number | file:line | handler summary | STUB? |
| --- | --- | --- | --- |
| 1000 | src/ui/widget-commands.ts:96 | set widget x/y and modes | no |
| 1001 | src/ui/widget-commands.ts:97 | set widget width/height and modes | no |
| 1003 | src/ui/widget-commands.ts:98 | set widget hidden flag | no |
| 1004 | src/ui/widget-commands.ts:99 | set aspect ratio | no |
| 1005 | src/ui/widget-commands.ts:100 | set no-click-through flag | no |
| 1100 | src/ui/widget-commands.ts:101 | set scroll x/y | no |
| 1101 | src/ui/widget-commands.ts:102 | set colour | no |
| 1102 | src/ui/widget-commands.ts:102 | set filled flag | no |
| 1103 | src/ui/widget-commands.ts:103 | set transparency | no |
| 1104 | src/ui/widget-commands.ts:103 | set line width | no |
| 1105 | src/ui/widget-commands.ts:104 | set sprite | no |
| 1106 | src/ui/widget-commands.ts:104 | set sprite angle | no |
| 1107 | src/ui/widget-commands.ts:104 | set tiled flag | no |
| 1108 | src/ui/widget-commands.ts:105 | set model id | no |
| 1109 | src/ui/widget-commands.ts:106 | set model offsets/angles/zoom | no |
| 1110 | src/ui/widget-commands.ts:107 | set animation | no |
| 1111 | src/ui/widget-commands.ts:108 | set model flag | no |
| 1112 | src/ui/widget-commands.ts:109 | set text | no |
| 1113 | src/ui/widget-commands.ts:109 | set font | no |
| 1114 | src/ui/widget-commands.ts:110 | set text alignment and line height | no |
| 1115 | src/ui/widget-commands.ts:111 | set text shadow flag | no |
| 1116 | src/ui/widget-commands.ts:111 | set outline | no |
| 1117 | src/ui/widget-commands.ts:111 | set shadow | no |
| 1118 | src/ui/widget-commands.ts:112 | set vertical flip | no |
| 1119 | src/ui/widget-commands.ts:112 | set horizontal flip | no |
| 1120 | src/ui/widget-commands.ts:113 | set scroll width/height | no |
| 1122 | src/ui/widget-commands.ts:114 | set sprite alpha flag | no |
| 1123 | src/ui/widget-commands.ts:114 | set model zoom | no |
| 1124 | src/ui/widget-commands.ts:115 | set line direction flag | no |
| 1125 | src/ui/widget-commands.ts:115 | set model offsets | no |
| 1126 | src/ui/widget-commands.ts:116 | set max lines | no |
| 1200 | src/ui/widget-commands.ts:117 | set item model/count (shared block) | no |
| 1201 | src/ui/widget-commands.ts:133 | set model type 2 | no |
| 1202 | src/ui/widget-commands.ts:134 | set model type 3, no model | no |
| 1203 | src/ui/widget-commands.ts:135 | set model type 6 | no |
| 1204 | src/ui/widget-commands.ts:136 | set model type 5 | no |
| 1205 | src/ui/widget-commands.ts:117 | set item count mode (shared block) | no |
| 1208 | src/ui/widget-commands.ts:117 | set item alternate (shared block) | no |
| 1209 | src/ui/widget-commands.ts:117 | set item count/alternate (shared block) | no |
| 1212 | src/ui/widget-commands.ts:117 | set item count mode 1 (shared block) | no |
| 1213 | src/ui/widget-commands.ts:117 | set item count mode 1 (shared block) | no |
| 1300 | src/ui/widget-commands.ts:137 | set option text (index 1-10) | no |
| 1301 | src/ui/widget-commands.ts:138 | set drag parent | no |
| 1302 | src/ui/widget-commands.ts:139 | set drag render behaviour | no |
| 1303 | src/ui/widget-commands.ts:140 | set drag dead zone | no |
| 1304 | src/ui/widget-commands.ts:140 | set drag dead time | no |
| 1305 | src/ui/widget-commands.ts:141 | set op base text | no |
| 1306 | src/ui/widget-commands.ts:141 | set target name | no |
| 1307 | src/ui/widget-commands.ts:142 | clear options | no |
| 1308 | src/ui/widget-commands.ts:143 | set target cursors | no |
| 1309 | src/ui/widget-commands.ts:144 | set option cursor | no |
| 1310 | src/ui/widget-commands.ts:145 | set target verb | no |
| 1311 | src/ui/widget-commands.ts:145 | set pause cursor | no |
| 1312 | src/ui/widget-commands.ts:146 | set keyboard binding (with slot args) | no |
| 1313 | src/ui/widget-commands.ts:146 | set keyboard binding (shared block) | no |
| 1314 | src/ui/widget-commands.ts:151 | set mouse-over cursor | no |
| 1400-1412, 1414-1430 | src/ui/widget-commands.ts:61-74 | store listener hook (generic, 30 ids) | no |
| 1499 | src/ui/widget-commands.ts:152 | clear all listeners | no |
| 1500 | src/ui/widget-commands.ts:79 | get widget x | no |
| 1501 | src/ui/widget-commands.ts:79 | get widget y | no |
| 1502 | src/ui/widget-commands.ts:80 | get widget width | no |
| 1503 | src/ui/widget-commands.ts:80 | get widget height | no |
| 1504 | src/ui/widget-commands.ts:81 | get hidden flag | no |
| 1505 | src/ui/widget-commands.ts:81 | get parent id | no |
| 1600 | src/ui/widget-commands.ts:82 | get scroll x | no |
| 1601 | src/ui/widget-commands.ts:82 | get scroll y | no |
| 1602 | src/ui/widget-commands.ts:83 | get text | no |
| 1603 | src/ui/widget-commands.ts:83 | get scroll width | no |
| 1604 | src/ui/widget-commands.ts:83 | get scroll height | no |
| 1605 | src/ui/widget-commands.ts:84 | get model zoom | no |
| 1606 | src/ui/widget-commands.ts:84 | get model angle X | no |
| 1607 | src/ui/widget-commands.ts:84 | get model angle Z | no |
| 1608 | src/ui/widget-commands.ts:84 | get model angle Y | no |
| 1609 | src/ui/widget-commands.ts:85 | get transparency | no |
| 1610 | src/ui/widget-commands.ts:85 | get projection offset X | no |
| 1611 | src/ui/widget-commands.ts:85 | get projection offset Y | no |
| 1612 | src/ui/widget-commands.ts:86 | get sprite | no |
| 1613 | src/ui/hostCommands.ts:160 | get param of active component | no |
| 1614 | src/ui/widget-commands.ts:86 | get sprite angle | no |
| 1700 | src/ui/widget-commands.ts:87 | get item id | no |
| 1701 | src/ui/widget-commands.ts:87 | get item count | no |
| 1702 | src/ui/widget-commands.ts:87 | get child index | no |
| 1800 | src/ui/widget-commands.ts:88 | get widget settings bits | no |
| 1801 | src/ui/widget-commands.ts:89 | get option text | no |
| 1802 | src/ui/widget-commands.ts:90 | get op base text | no |
| 1127 | src/ui/hostCommands.ts:168 | set param on component | no |
| 2127 | src/ui/hostCommands.ts:168 | set param on component by uid | no |
| 100 | src/ui/widget-commands.ts:28 | create child widget | no |
| 101 | src/ui/widget-commands.ts:32 | remove active widget | no |
| 102 | src/ui/widget-commands.ts:33 | clear children | no |
| 200 | src/ui/widget-commands.ts:34 | select widget by id and child | no |
| 201 | src/ui/widget-commands.ts:34 | select widget by pointer | no |
| 2702 | src/ui/widget-commands.ts:40 | attachment exists check | no |
| 2703 | src/ui/widget-commands.ts:42 | first free child slot | no |
| 2704 | src/ui/widget-commands.ts:41 | attachment group match | no |
| 2705 | src/ui/widget-commands.ts:41 | attachment group match | no |
| 1927 | src/ui/widget-commands.ts:43 | trigger resize event on active widget | no |
| 2927 | src/ui/widget-commands.ts:43 | trigger resize event on given widget | no |
| 2613 | src/ui/widget-commands.ts:56,59 | explicit getter: sprite angle | no |
| 2614 | src/ui/widget-commands.ts:56,60 | explicit getter: model id | no |
| 5424 | src/ui/widget-commands.ts:27 | set graphics sprite list | no |
| 4000 | src/ui/math.ts:35 | add | no |
| 4001 | src/ui/math.ts:36 | subtract | no |
| 4002 | src/ui/math.ts:37 | multiply | no |
| 4003 | src/ui/math.ts:38 | divide | no |
| 4004 | src/ui/math.ts:19 | random int below bound | no |
| 4005 | src/ui/math.ts:19 | random int inclusive bound | no |
| 4006 | src/ui/math.ts:24 | linear interpolate | no |
| 4007 | src/ui/math.ts:39 | add percent (BigInt) | no |
| 4008 | src/ui/math.ts:40 | set bit | no |
| 4009 | src/ui/math.ts:41 | clear bit | no |
| 4010 | src/ui/math.ts:42 | test bit | no |
| 4011 | src/ui/math.ts:43 | remainder, checked | no |
| 4012 | src/ui/math.ts:44 | power | no |
| 4013 | src/ui/math.ts:45 | inverse power (root) | no |
| 4014 | src/ui/math.ts:46 | bitwise and | no |
| 4015 | src/ui/math.ts:47 | bitwise or | no |
| 4016 | src/ui/math.ts:48 | min | no |
| 4017 | src/ui/math.ts:49 | max | no |
| 4018 | src/ui/math.ts:28 | multiply then divide, 32-bit | no |
| 4100 | src/ui/strings.ts:13 | append int to string | no |
| 4101 | src/ui/strings.ts:14 | concatenate strings | no |
| 4102 | src/ui/strings.ts:15 | append signed int | no |
| 4103 | src/ui/strings.ts:16 | lowercase | no |
| 4104 | src/ui/strings.ts:17 | format date from day count | no |
| 4105 | src/ui/strings.ts:21 | select string by gender | no |
| 4106 | src/ui/strings.ts:22 | int to string | no |
| 4107 | src/ui/hostCommands.ts:157 | compare strings | no |
| 4108 | src/ui/runtime.ts:80-85 | wrapped text line count | no |
| 4109 | src/ui/runtime.ts:80-85 | wrapped text max line width | no |
| 4110 | src/ui/strings.ts:23 | select string by flag | no |
| 4111 | src/ui/strings.ts:24 | escape angle brackets | no |
| 4112 | src/ui/strings.ts:25 | append char | no |
| 4113 | src/ui/strings.ts:26; src/login/loginCommands.ts:118 | printable-char test | no |
| 4114 | src/ui/strings.ts:27 | alphanumeric test | no |
| 4115 | src/ui/strings.ts:28 | alphabetic test | no |
| 4116 | src/ui/strings.ts:29 | digit test | no |
| 4117 | src/ui/strings.ts:30 | string length | no |
| 4118 | src/ui/strings.ts:31 | substring | no |
| 4119 | src/ui/strings.ts:36 | strip tags | no |
| 4120 | src/ui/strings.ts:37 | index of char | no |
| 4121 | src/ui/strings.ts:38 | index of string | no |
| 4122 | src/ui/strings.ts:39 | char to lowercase | no |
| 4123 | src/ui/strings.ts:39 | char to uppercase | no |
| 4124 | src/ui/hostCommands.ts:158 | format number with separators | no |
| 4125 | src/ui/runtime.ts:80-85 | text measured width | no |
| 4200 | src/ui/item-queries.ts:37 | item name | no |
| 4201 | src/ui/item-queries.ts:38 | ground option text | no |
| 4202 | src/ui/item-queries.ts:39 | inventory option text | no |
| 4203 | src/ui/item-queries.ts:40 | item value | no |
| 4204 | src/ui/item-queries.ts:41 | stackable flag | no |
| 4205 | src/ui/item-queries.ts:42 | unnoted item id | no |
| 4206 | src/ui/item-queries.ts:43 | noted item id | no |
| 4207 | src/ui/item-queries.ts:44 | members flag | no |
| 4208 | src/ui/hostCommands.ts:175 | item param read | no |
| 4209 | src/ui/hostCommands.ts:182 | item option cursor, always -1 | yes |
| 4500 | src/ui/hostCommands.ts:183 | struct param read | no |
| 6200 | src/ui/viewport.ts:43 | set FOV range | no |
| 6201 | src/ui/viewport.ts:47 | set zoom range | no |
| 6202 | src/ui/viewport.ts:51 | set aspect and FOV limits | no |
| 6203 | src/ui/viewport.ts:59 | fit viewport to scene size | no |
| 6204 | src/ui/viewport.ts:64 | push zoom range | no |
| 6205 | src/ui/viewport.ts:65 | push FOV range | no |
| 3300 | src/ui/queries.ts:40 | game cycle | no |
| 3301 | src/ui/queries.ts:31-38 | inventory slot item id | no |
| 3302 | src/ui/queries.ts:31-38 | inventory slot amount | no |
| 3303 | src/ui/queries.ts:31-38 | inventory slot total of item | no |
| 3304 | src/ui/queries.ts:41 | inventory size | no |
| 3305 | src/ui/queries.ts:42 | skill level | no |
| 3306 | src/ui/queries.ts:43 | skill base level | no |
| 3307 | src/ui/queries.ts:44 | skill experience | no |
| 3308 | src/ui/queries.ts:45 | pack position | no |
| 3309 | src/ui/queries.ts:46 | unpack x | no |
| 3310 | src/ui/queries.ts:47 | unpack plane | no |
| 3311 | src/ui/queries.ts:48 | unpack y | no |
| 3312 | src/ui/queries.ts:49 | members flag | no |
| 3313 | src/ui/queries.ts:31-38 | inventory slot item id (other container) | no |
| 3314 | src/ui/queries.ts:31-38 | inventory slot amount (other container) | no |
| 3315 | src/ui/queries.ts:31-38 | inventory slot total (other container) | no |
| 3316 | src/ui/queries.ts:50 | player rights | no |
| 3317 | src/ui/hostCommands.ts:136 | system-update countdown (cycles left) | yes |
| 3318 | src/ui/queries.ts:51 | world id | no |
| 3321 | src/ui/queries.ts:52 | run energy | no |
| 3322 | src/ui/queries.ts:53 | carried weight | no |
| 3323 | src/ui/hostCommands.ts:137 | constant 0 | yes |
| 3326 | src/ui/hostCommands.ts:138 | local combat level, constant 3 | yes |
| 3327 | src/ui/hostCommands.ts:139 | local player female, constant 0 | yes |
| 3329 | src/ui/hostCommands.ts:140 | constant 0 | yes |
| 3335 | src/ui/hostCommands.ts:141 | language, constant 0 | yes |
| 3338 | src/login/loginCommands.ts:26 | GPU benchmark time, constant 100 | yes |
| 3340 | src/ui/hostCommands.ts:142 | window focused check | no |
| 3341 | src/login/loginCommands.ts:27 | applet param, constant 0 | yes |
| 3400 | src/ui/queries.ts:59 | enum string lookup | no |
| 3408 | src/ui/queries.ts:64 | enum typed lookup | no |
| 3409 | src/ui/queries.ts:71 | enum contains int | no |
| 3410 | src/ui/queries.ts:76 | enum contains string | no |
| 3411 | src/ui/queries.ts:81 | enum size | no |
| 3100 | src/ui/hostCommands.ts:130 | add game message to chat | no |
| 3103 | src/ui/hostCommands.ts:131 | close interfaces request, stubbed | yes |
| 3107 | src/ui/hostCommands.ts:132 | send command/chat text, stubbed | yes |
| 3111 | src/login/loginCommands.ts:125 | open sub-interface | no |
| 3112 | src/login/loginCommands.ts:126 | close sub-interface | no |
| 3113 | src/login/loginCommands.ts:127 | open URL, not followed | yes |
| 3114 | src/login/loginCommands.ts:128 | consume 2 ints and string | yes |
| 3115 | src/login/loginCommands.ts:129 | consume display-mode request | yes |
| 3200-3209 | src/ui/hostCommands.ts:115 | audio play requests (shared block) | no |
| 3600 | src/ui/hostCommands.ts:145 | friend count, constant 0 | yes |
| 3601 | src/ui/hostCommands.ts:146 | friend name/world, empty | yes |
| 3602 | src/ui/hostCommands.ts:147 | friend lookup, constant 0 | yes |
| 3605 | src/ui/hostCommands.ts:133 | friend add, stubbed | yes |
| 3607 | src/ui/hostCommands.ts:133 | friend remove, stubbed | yes |
| 3609 | src/ui/hostCommands.ts:148 | is friend, constant 0 | yes |
| 3610 | src/ui/hostCommands.ts:149 | friend-related string, empty | yes |
| 3611 | src/ui/hostCommands.ts:150 | clan chat name, empty | yes |
| 3612 | src/ui/hostCommands.ts:151 | clan member count, 0 | yes |
| 3613 | src/ui/hostCommands.ts:149 | friend-related string, empty | yes |
| 3614 | src/ui/hostCommands.ts:152 | constant 0 | yes |
| 3615 | src/ui/hostCommands.ts:152 | constant 0 | yes |
| 3616 | src/ui/hostCommands.ts:143 | constant 1 | yes |
| 3618 | src/ui/hostCommands.ts:143 | constant 1 | yes |
| 3619 | src/ui/hostCommands.ts:133 | friend rank, stubbed | yes |
| 3620 | src/ui/hostCommands.ts:134 | stubbed | yes |
| 3621 | src/ui/hostCommands.ts:153 | ignore count, 0 | yes |
| 3622 | src/ui/hostCommands.ts:154 | ignore entry, empty | yes |
| 3623 | src/ui/hostCommands.ts:148 | is ignored, constant 0 | yes |
| 3624 | src/ui/hostCommands.ts:152 | constant 0 | yes |
| 3625 | src/ui/hostCommands.ts:155 | clan owner, empty | yes |
| 3626 | src/ui/hostCommands.ts:149 | constant empty string | yes |
| 3629 | src/ui/hostCommands.ts:143 | constant 1 | yes |
| 3632 | src/ui/hostCommands.ts:149 | constant empty string | yes |
| 3633 | src/ui/hostCommands.ts:149 | constant empty string | yes |
| 5000 | src/ui/hostCommands.ts:191 | public chat filter get | no |
| 5001 | src/ui/hostCommands.ts:192 | set chat filters | no |
| 5003 | src/ui/hostCommands.ts:200 | chat line text | no |
| 5004 | src/ui/hostCommands.ts:201 | chat line type; also queries.ts:55 | no |
| 5005 | src/ui/hostCommands.ts:197 | private chat filter get | no |
| 5006 | src/ui/hostCommands.ts:212 | set chat type | no |
| 5008 | src/ui/hostCommands.ts:213 | send public chat | no |
| 5009 | src/ui/hostCommands.ts:214 | send private chat | no |
| 5010 | src/ui/hostCommands.ts:202 | chat display name | no |
| 5011 | src/ui/hostCommands.ts:203 | chat sender name | no |
| 5012 | src/ui/hostCommands.ts:204 | chat line id | no |
| 5015 | src/ui/hostCommands.ts:210 | local player name | no |
| 5016 | src/ui/hostCommands.ts:198 | trade filter get | no |
| 5017 | src/ui/hostCommands.ts:211 | chat history length | no |
| 5018 | src/ui/hostCommands.ts:205 | chat line uid | no |
| 5019 | src/ui/hostCommands.ts:206 | chat prefixed text | no |
| 5020 | src/ui/hostCommands.ts:210; src/login/loginCommands.ts:51 | local player name (login handler also matches) | no |
| 5023 | src/ui/hostCommands.ts:207 | chat line time | no |
| 5024 | src/ui/hostCommands.ts:208 | chat line time (alias) | no |
| 5025 | src/ui/hostCommands.ts:209 | chat raw text | no |
| 5050 | src/ui/hostCommands.ts:216 | constant empty string | yes |
| 5051 | src/ui/hostCommands.ts:217 | constant 0 | yes |
| 5052 | src/ui/hostCommands.ts:218 | constant 0 | yes |
| 5053 | src/ui/hostCommands.ts:217 | constant 0 | yes |
| 5054 | src/ui/hostCommands.ts:218 | constant 0 | yes |
| 5055 | src/ui/hostCommands.ts:216 | constant empty string | yes |
| 5056 | src/ui/hostCommands.ts:217 | constant 0 | yes |
| 5057 | src/ui/hostCommands.ts:218 | constant 0 | yes |
| 5062 | src/ui/hostCommands.ts:218 | constant 0 | yes |
| 5102 | src/ui/hostCommands.ts:219 | modifier key held, constant 0 | yes |
| 5303 | src/login/loginCommands.ts:95 | display size from mode | no |
| 5302 | src/login/loginCommands.ts:28 | display mode count, constant 2 | yes |
| 5305 | src/login/loginCommands.ts:29 | current display mode, constant 0 | yes |
| 5306 | src/ui/queries.ts:54 | display mode | no |
| 5307 | src/login/loginCommands.ts:96 | consume one int | yes |
| 5308 | src/login/loginCommands.ts:97 | preference 6101 | no |
| 5309 | src/login/loginCommands.ts:96 | consume one int | yes |
| 5411 | src/login/loginCommands.ts:92 | exit applet, no-op | yes |
| 5420 | src/ui/queries.ts:58 | restricted applet flag | no |
| 5426 | src/login/loginCommands.ts:98 | consume two ints | yes |
| 5427 | src/login/loginCommands.ts:99 | consume two ints | yes |
| 5428 | src/ui/hostCommands.ts:220 | constant 0 after consuming args | yes |
| 5429 | src/login/loginCommands.ts:88 | no-op | yes |
| 5430 | src/login/loginCommands.ts:88 | no-op | yes |
| 5431 | src/login/loginCommands.ts:88 | no-op | yes |
| 5405 | src/login/loginCommands.ts:110 | allocate camera spline | no |
| 5406 | src/login/loginCommands.ts:111 | set camera spline point | no |
| 5407 | src/login/loginCommands.ts:115 | spline segment count | no |
| 5500 | src/login/loginCommands.ts:102 | camera move-to | no |
| 5501 | src/login/loginCommands.ts:103 | camera look-at | no |
| 5502 | src/login/loginCommands.ts:104 | camera start spline | no |
| 5503 | src/login/loginCommands.ts:109 | camera reset | no |
| 5507 | src/ui/hostCommands.ts:221 | stubbed | yes |
| 5508 | src/ui/hostCommands.ts:221 | stubbed | yes |
| 5509 | src/ui/hostCommands.ts:221 | stubbed | yes |
| 5510 | src/ui/hostCommands.ts:221 | stubbed | yes |
| 5600 | src/login/loginCommands.ts:52 | login to world, uses username/password | no |
| 5601 | src/login/loginCommands.ts:88 | no-op | yes |
| 5602 | src/login/loginCommands.ts:77 | reset pending responses | no |
| 5604 | src/login/loginCommands.ts:89 | consume one string | yes |
| 5605 | src/login/loginCommands.ts:90 | consume two strings | yes |
| 5606 | src/login/loginCommands.ts:78 | set enter response pending | no |
| 5607 | src/login/loginCommands.ts:79 | world response code | no |
| 5608 | src/login/loginCommands.ts:82 | retry seconds | no |
| 5609 | src/login/loginCommands.ts:81 | enter response code | no |
| 5610 | src/login/loginCommands.ts:84 | push five empty strings | yes |
| 5611 | src/login/loginCommands.ts:83 | extra response code | no |
| 5612 | src/login/loginCommands.ts:68 | enter world from lobby | no |
| 5613 | src/login/loginCommands.ts:79 | world response code (alias) | no |
| 5615 | src/login/loginCommands.ts:60 | login to lobby | no |
| 5616 | src/login/loginCommands.ts:76 | to login screen | no |
| 5617 | src/login/loginCommands.ts:80 | lobby response code | no |
| 5618 | src/login/loginCommands.ts:91 | consume one int | yes |
| 5619 | src/login/loginCommands.ts:91 | consume one int | yes |
| 5620 | src/login/loginCommands.ts:87 | constant 0 | yes |
| 5621 | src/login/loginCommands.ts:90 | consume two items | yes |
| 5622 | src/login/loginCommands.ts:88 | no-op | yes |
| 5623 | src/login/loginCommands.ts:85 | no session key, constant 0 | yes |
| 5624 | src/login/loginCommands.ts:86 | user flow bits | no |
| 6001-6039 except 6026 | src/login/loginCommands.ts:160-163 | preference setters; unmodelled ones consumed | partial |
| 6018 | src/ui/hostCommands.ts:121 | set effects volume | no |
| 6019 | src/ui/hostCommands.ts:122 | set music volume | no |
| 6020 | src/ui/hostCommands.ts:123 | set area volume | no |
| 6037 | src/ui/hostCommands.ts:124 | set voice volume | no |
| 6101-6145 | src/login/loginCommands.ts:165 | preference getters (range) | no |
| 6118 | src/ui/hostCommands.ts:125 | get effects volume | no |
| 6119 | src/ui/hostCommands.ts:126 | get music volume | no |
| 6120 | src/ui/hostCommands.ts:127 | get area volume | no |
| 6142 | src/ui/hostCommands.ts:128 | get voice volume | no |
| 6300 | src/login/loginCommands.ts:138 | current minute count | no |
| 6301 | src/login/loginCommands.ts:139 | current day count | no |
| 6302 | src/login/loginCommands.ts:140 | encode date | no |
| 6303 | src/login/loginCommands.ts:144 | current year | no |
| 6304 | src/login/loginCommands.ts:145 | leap-year check | no |
| 6405 | src/login/loginCommands.ts:32 | constant 0 (CONSTANT_GETTERS) | yes |
| 6406 | src/login/loginCommands.ts:32 | constant 0 (CONSTANT_GETTERS) | yes |
| 6500 | src/login/loginCommands.ts:148 | world list current, constant 1 | yes |
| 6501 | src/login/loginCommands.ts:149 | push world list | no |
| 6502 | src/login/loginCommands.ts:149 | push world list | no |
| 6503 | src/login/loginCommands.ts:150 | consume args, push 0 | yes |
| 6504 | src/login/loginCommands.ts:151 | consume one int | yes |
| 6505 | src/login/loginCommands.ts:152 | constant 0 | yes |
| 6506 | src/login/loginCommands.ts:153; src/ui/hostCommands.ts:222 | world list entry, pick by id | no |
| 6507 | src/login/loginCommands.ts:154 | consume four ints | yes |
| 6508 | src/login/loginCommands.ts:155 | no-op | yes |
| 6509 | src/login/loginCommands.ts:156 | consume one int | yes |
| 6510 | src/ui/queries.ts:56; src/login/loginCommands.ts:33 | world flags; login-screen constant 0 | no |
| 6601 | src/login/loginCommands.ts:34 | constant 0 (CONSTANT_GETTERS) | yes |
| 6900 | src/ui/hostCommands.ts:223 | constant 0 | yes |
| 6901 | src/login/loginCommands.ts:132 | member days | no |
| 6902 | src/login/loginCommands.ts:133 | recovery question days | no |
| 6903 | src/login/loginCommands.ts:134 | unread messages | no |
| 6904 | src/login/loginCommands.ts:135 | last login days | no |
| 6905 | src/login/loginCommands.ts:136 | last login address | no |
| 6906-6912 | src/login/loginCommands.ts:137 | lobby extra values (range) | no |
| 6910 | src/ui/queries.ts:57; loginCommands.ts:137 | account credit (also lobby extra) | no |
| 7000 | src/login/loginCommands.ts:167 | constant 1, 0 | yes |
| 7001-7006 | src/login/loginCommands.ts:170 | no-op (range) | yes |
| 7007 | src/login/loginCommands.ts:168 | constant 0 | yes |
| 7008 | src/login/loginCommands.ts:169; :35 | constant 4 | yes |

## Table 2: opcodes named in 2010scape-client docs but not in Table 1

Scan: `rg -n -i opcode docs/native-interface-runtime.md` returns no matches.
The doc does name numeric ids (`rg -n` over numbers 3-5 digits). Excluded as
non-opcode numbers: 390 and 844 (pixel geometry), 516 (bank slots).
Opcodes named in the doc that are already in Table 1: 1613, 1614, 2613, 2614,
6200-6205. `docs/interfaces*.md` does not exist in the client repo.

| number | doc location | status |
| --- | --- | --- |
| 1465 | 2010scape-client docs/native-interface-runtime.md:64 | unverified (script id or opcode; no handler in src/ui) |
| 1472 | 2010scape-client docs/native-interface-runtime.md:64 | unverified (script id or opcode; no handler in src/ui) |

The cache-derived set of 573 opcodes is not scanned here, so the set of
unhandled opcodes cannot be counted from this repo.

## Notes

- Shadowed in `loginCommands.ts`: 5020 and 6300 cases and CONSTANT_GETTERS
  6205 are dead or overridden by earlier handlers in the same dispatch.
- Dual handlers: 4113 (strings and login), 5004 (hostCommands and queries),
  6506 (login and hostCommands), 6510 (queries and login constant), 6910
  (queries and login lobby extra). Order depends on `runtime.ts:79-88`.
- `loginCommands` `6001-6039 except 6026` consumes unmodelled prefs silently.

## Counts

- Table 1: 351 rows covering 472 distinct opcode numbers (range rows expanded:
  1400-1430 minus 1413, 6001-6039 minus 6026, 6101-6145, 6906-6912, 7001-7006).
- Table 1 STUB yes: 89 rows. Partial (6001-6039): 1 row, not counted as yes.
- Table 2: 2 unverified opcodes (1465, 1472).

## W06 update

Superseded by the generated audit `docs/coverage/cs2-missing.md` (`bun tools/audit-cs2.ts`, needs the scratch
server on 59310). 573 distinct opcodes are used by the cache; 0 have no handler. 109 are "seam-only": exact stack
effect from `ot.java` in `src/ui/clientCommands.ts`, counted in `ClientCommands.unsupported` until a subsystem
supplies the state through `ClientHost` (friends/ignore: W13, camera/world list: W11, audio: audio worker, world map: W18).
