// Regenerates docs/coverage/packets.md from src/game/shared/opcodes.ts: bun tools/gen-packet-coverage.ts
import { OPCODES, coverageTable } from '../src/game/shared/opcodes.ts';
const count = (s: string) => OPCODES.filter(o => o.status === s).length;
const doc = `# Server packet coverage (revision 623)

Source of truth: the original client's packet loop (\`ii.java\` in \`local/reference/623-clean-cfr\`), zone dispatcher \`rca.java\`,
widget state queue \`uba.java\`; sizes in \`src/game/shared/packet-sizes.ts\`. Generated from \`src/game/shared/opcodes.ts\`
by \`bun tools/gen-packet-coverage.ts\`; tests in \`tests/packets-misc.test.ts\` pin every layout.

- ${OPCODES.length} opcodes: ${count('handled')} handled, ${count('original')} ignored or unsupported in the original, ${count('unhandled')} unhandled.
- "Sent by server" is from the 2010scape server's \`ServerOp\` enum; everything marked "no" is implemented from the client decompile only
  (headless decoders pinned by tests, **native-client-unverified**).
- An opcode with status \`unhandled\` (33, 60, 102) is skipped by the size table and logged once by the session
  (\`[rs623] unhandled server opcode N\`), so the stream never desyncs.

## Intentional gaps

- **Quick chat text (23, 29, 32, 65)**: structure decoded, but the quick-chat message tables are not decoded from the cache, so the line is
  dropped unless \`SocialDeps.quickChat\` is provided. Chat 18 (Huffman text, type 24) renders fully.
- **43 / 71 at top level**: the size table says 6 bytes but the original reader consumes 8; the original would desync, so they are only
  decoded inside zone group 74 (where the sub-operation size is 8).
- **22, 75, 97**: the original does nothing useful (22 returns false; 75 clears an internal cache; 97 skips 28 bytes).
- **Widget state 13/14/16 (55, 41, 88)**: stored on the widget (\`widgetState13/14/16\`); the client has no visible consumer for 13, and 14/16
  write unnamed fields. Model type 7 (38) is set but the widget model renderer has no type 7 source.
- **Interface angle (66)** does not apply the 32/size rescale the client does for item models.
- **Projectile source entity (20)**: decoded and passed on as \`source\`; the attachment-point offset is not applied.
- **87, 15, 42, 47, 53, 81, 49, 73**: decoded into \`world.misc\` (config byte, enum key, flags, strings); their only consumers are client
  internals (CS2 getters, cookies) that have no gameplay effect here.

${coverageTable()}
`;
await Bun.write(new URL('../docs/coverage/packets.md', import.meta.url), doc);
