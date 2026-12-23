#!/bin/bash
# LaunchAgent for the official instance only (label com.2010scape-web.official): keeps `tools/official.sh run` alive across crashes,
# terminal/app closes and reboots-with-login. usage: tools/official-launchd.sh install|uninstall|status
set -eu
cd "$(dirname "$0")/.."
ROOT=$PWD; LABEL=com.2010scape-web.official
PLIST=$HOME/Library/LaunchAgents/$LABEL.plist; DOM=gui/$(id -u)
case "${1:-}" in
  install)
    mkdir -p "$HOME/Library/LaunchAgents" local/official/logs
    cat > "$PLIST" <<PL
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array><string>/bin/bash</string><string>$ROOT/tools/official.sh</string><string>run</string></array>
  <key>WorkingDirectory</key><string>$ROOT</string>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>/opt/homebrew/bin:$HOME/.bun/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string><key>HOME</key><string>$HOME</string></dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>20</integer>
  <key>ExitTimeOut</key><integer>60</integer>
  <key>StandardOutPath</key><string>$ROOT/local/official/logs/super.log</string>
  <key>StandardErrorPath</key><string>$ROOT/local/official/logs/super.log</string>
</dict></plist>
PL
    plutil -lint "$PLIST"
    launchctl print "$DOM/$LABEL" >/dev/null 2>&1 || launchctl bootstrap "$DOM" "$PLIST"
    echo "installed $PLIST";;
  uninstall) launchctl bootout "$DOM/$LABEL" 2>/dev/null || true; rm -f "$PLIST"; echo removed;;
  status) launchctl print "$DOM/$LABEL" 2>&1 | head -15;;
  *) echo "usage: $0 install|uninstall|status"; exit 2;;
esac
