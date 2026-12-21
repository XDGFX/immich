#!/bin/zsh
set -euo pipefail

here=${0:a:h}
bin="$HOME/.local/bin/immich-edit"
support="$HOME/Library/Application Support/Immich Edit"
app="$HOME/Applications/Immich Edit.app"
agent_label=app.immich-edit.watch
agent="$HOME/Library/LaunchAgents/$agent_label.plist"
bridge_binary='^/Applications/Adobe Bridge [0-9]+/Adobe Bridge [0-9]+\.app/Contents/MacOS/Adobe Bridge [0-9]+$'
bun=$(command -v bun || echo "$HOME/.bun/bin/bun")

mkdir -p "${bin:h}" "$support/queue" "$HOME/Applications" "${agent:h}"

"$bun" build --compile "$here/immich-edit.ts" --outfile "$bin"

handler=$(mktemp -d)/handler.applescript
cat > "$handler" <<EOF
on open location theURL
	do shell script quoted form of "$bin" & " open " & quoted form of theURL & " >> " & quoted form of "$support/open.log" & " 2>&1 &"
end open location
EOF
rm -rf "$app"
osacompile -o "$app" "$handler"
plist="$app/Contents/Info.plist"
/usr/libexec/PlistBuddy -c "Set :CFBundleIdentifier app.immich-edit.handler" "$plist" 2>/dev/null \
  || /usr/libexec/PlistBuddy -c "Add :CFBundleIdentifier string app.immich-edit.handler" "$plist"
/usr/libexec/PlistBuddy -c "Add :LSUIElement bool true" "$plist"
/usr/libexec/PlistBuddy -c "Add :CFBundleURLTypes array" "$plist"
/usr/libexec/PlistBuddy -c "Add :CFBundleURLTypes:0 dict" "$plist"
/usr/libexec/PlistBuddy -c "Add :CFBundleURLTypes:0:CFBundleURLName string Immich Edit" "$plist"
/usr/libexec/PlistBuddy -c "Add :CFBundleURLTypes:0:CFBundleURLSchemes array" "$plist"
/usr/libexec/PlistBuddy -c "Add :CFBundleURLTypes:0:CFBundleURLSchemes:0 string immich-edit" "$plist"
codesign --force --sign - "$app"
/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f "$app"

cat > "$agent" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$agent_label</string>
  <key>ProgramArguments</key><array><string>$bin</string><string>watch</string></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>$support/watch.log</string>
  <key>StandardErrorPath</key><string>$support/watch.log</string>
</dict>
</plist>
EOF
launchctl bootout "gui/$(id -u)/$agent_label" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$agent"

bridge_was_running=false
if pgrep -f "$bridge_binary" > /dev/null; then
  bridge_was_running=true
  osascript -e 'tell application id "com.adobe.bridge" to quit' || true
  for _ in {1..30}; do pgrep -f "$bridge_binary" > /dev/null || break; sleep 1; done
fi

bridges=(/Applications/Adobe\ Bridge\ */Adobe\ Bridge\ *.app(N))
if (( ${#bridges} == 0 )); then
  echo "No Adobe Bridge in /Applications; install one and run this again." >&2
  exit 1
fi
hash=$(shasum -a 256 "$here/immich-edit.jsx" | cut -d' ' -f1)
for bridge in $bridges; do
  year=${${bridge:t:r}##* }
  major=$(defaults read "$bridge/Contents/Info" CFBundleShortVersionString | cut -d. -f1)
  prefs=com.adobe.bridge$major
  scripts="$HOME/Library/Application Support/Adobe/Bridge $year/Startup Scripts"
  mkdir -p "$scripts"
  cp "$here/immich-edit.jsx" "$scripts/immich-edit.jsx"
  if ! defaults read "$prefs" PermittedStartupScripts 2>/dev/null | grep -q "immich-edit$hash"; then
    defaults write "$prefs" PermittedStartupScripts -array-add "immich-edit$hash"
  fi
  defaults write "$prefs" StartupScriptsLoadedSuccessfully -bool true
  echo "Set up ${bridge:t:r}"
done

if $bridge_was_running; then
  open -g -b com.adobe.bridge
fi

echo "Installed. Store an API key once with: $bin login <server-url> <api-key>"
