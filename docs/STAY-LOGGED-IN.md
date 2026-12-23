# Stay logged in

The login box has a "Stay logged in" checkbox, off by default. It keeps the username and a token issued by the server, never the
password. The protocol and the server rules are in the server repository, docs/protocol-623.md, "Remembered login".

## What the player sees

- Ticked, then a normal login: the account is remembered on this device. Next time both fields are filled in; one press of Log In
  (or Enter) logs in. Nothing ever logs in by itself, so a logout stays on the title screen.
- "Forget me", or unticking the box while an account is remembered: removes it from the device and revokes it on the server.
- An expired or revoked login: "Your saved login has expired. Please enter your password." The username stays filled in.
- Typing in either field replaces the filled-in password as a whole.
- One account per server. Logging in to another account with the box ticked replaces the first and revokes its token.

## How it works

| File | Role |
| --- | --- |
| `src/game/shared/login-token.ts` | Login block (original 10, extended 11) and the token record in the reply |
| `src/login/remembered.ts` | localStorage `rs623-remembered-logins`: `{ [socket URL]: { username, token } }` |
| `src/login/rememberPanel.ts` | Checkbox and link in interface 596, filled-in fields, expiry dialog |
| `src/lobby/account.ts` | Credential of the next login, and what an accepted or refused one means |
| `src/lobby/flow.ts` | Uses it for the lobby (19), world (16) and reconnect (18) logins |

- The filled-in password is a fixed run of no-break spaces, so the original scripts accept it and draw asterisks. It is never sent.
- The server replaces the token at every lobby and world login; the client stores the new one at once. A token refused because
  another tab replaced it is retried with the stored one.
- A typed password stays in memory until the player is back on the title screen (as before), for the world login and reconnects.
- A login without the box sends the original block, byte for byte. A server without the extension answers 10 to the extended one;
  the client then repeats the login with the original block and remembers nothing.

## Limits

- Anyone who can use the browser profile, or run script on this origin, can use the token until it is revoked or expires. It is
  shown to the network only in encrypted form, but the login key is 512 bits: serve the client over HTTPS/WSS.
- If the server cannot be reached, "Forget me" clears the device but the token stays valid until it expires (30 days unused).
- Clearing the site data signs the device out without revoking the token.

Tests: `tests/remembered-login.test.ts`, `bun tests/remember-login-flow.ts [--mobile [--portrait]]` (needs a server with the extension).
