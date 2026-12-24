# Push notifications (iPhone)

A cron run with news (or one that fails) reaches paired iPhones as a notification, even when the
phone is locked or Open Bot is closed. Tapping it opens the chat it came from. A run that answers
`NOTHING_TO_REPORT` sends nothing, as before.

The gateway sends these itself, straight to Apple's push service (APNs), with an Apple push key you
keep in its data directory. No Expo or third-party push service is involved.

## How it fits together

- **Phone**: once notifications are allowed, the app gets its APNs device token and posts it to
  `POST /api/push/register`, authorized with its own paired-device token. With notifications
  turned off it posts `{ "token": null }`, and signing out does the same. It re-checks each time
  the app comes to the foreground.
- **Gateway**: the token is saved on that device's row (`devices.push_token`), so only paired
  devices receive pushes, and **revoking a device stops them**. The owner token can't register.
- **Sending** (`apps/gateway/src/push.ts`): when a quiet cron turn ends with something to report,
  the orchestrator sends `{ title: bot name, subtitle: "Cron · <name>", body: the reply as plain
  text }` to every registered phone. A token is first tried in production, then in the sandbox
  (development-signed builds get sandbox tokens), and the environment that worked is remembered.
  A token that Apple rejects as dead (410, or unknown to both environments) is dropped.
- **Muted bots**: which bots are muted is this phone's own, so it's sent along with the token
  (`devices.push_muted`), again whenever it changes. Their crons send it nothing.
- **No duplicates**: the push's `apns-collapse-id` and the app's own banner for the same moment
  share one id (`<threadId>:<lastVisibleSeq>`). While the app is open, it leaves the push to its
  own banner, which knows whether that chat is already on screen.

## 1. Gateway: an APNs key

You need a paid Apple Developer Program membership, because free personal teams can't use push.

1. In <https://developer.apple.com/account/resources/identifiers/list>, open the App ID
   `dev.openbot.mobile` (or create it) and enable **Push Notifications**.
2. Under **Keys**, create a key with **Apple Push Notifications service (APNs)** enabled. Download
   the `.p8` (you can download it only once) and note its **Key ID**. Your **Team ID** is under
   Membership.
3. On the gateway host:

   ```sh
   mkdir -p ~/.open-bot/apns && chmod 700 ~/.open-bot/apns
   install -m 600 ~/Downloads/AuthKey_XXXXXXXXXX.p8 ~/.open-bot/apns/AuthKey.p8
   printf '{ "keyId": "XXXXXXXXXX", "teamId": "YYYYYYYYYY" }\n' > ~/.open-bot/apns/config.json
   systemctl --user restart open-bot-gateway
   journalctl --user -u open-bot-gateway | grep 'push:'   # "push: APNs ready (team …)"
   ```

   You can use environment variables instead: `OPEN_BOT_APNS_KEY_FILE`, `OPEN_BOT_APNS_KEY_ID`,
   `OPEN_BOT_APNS_TEAM_ID`, and `OPEN_BOT_APNS_TOPIC` (default `dev.openbot.mobile`, the bundle id).
   One key works for both the sandbox and production.

Without a key, push stays off. The app says so under Settings → Notifications, and everything else
works as before.

## 2. iPhone: a new native build

Push needs the `aps-environment` entitlement, which over-the-air updates can't add. The app's
version went to **0.2.0** (its runtime version), so installs on 0.1.0 keep getting only 0.1.0 updates
and never receive JavaScript that expects push.

On a Mac with Xcode, signed into the same team:

```sh
pnpm install
cd apps/mobile
export EXPO_PUBLIC_GATEWAY_URL=https://<gateway>.ts.net:8448
curl -s "$EXPO_PUBLIC_GATEWAY_URL/api/app-updates/certificate" > /tmp/open-bot-updates.pem
export OPEN_BOT_UPDATES_CERT=/tmp/open-bot-updates.pem
npx expo prebuild --platform ios --clean     # writes ios/ with the push entitlement
npx expo run:ios --device --configuration Release
```

In Xcode (`ios/OpenBot.xcworkspace` → target → Signing & Capabilities), pick your team and check
that **Push Notifications** appears. Automatic signing adds it to the provisioning profile. A build
installed this way is development-signed and gets sandbox tokens; TestFlight and ad hoc builds get
production tokens. The gateway handles both.

Then, on the phone: open Open Bot, allow notifications if asked (Settings → Notifications should
read "Crons with news also reach this iPhone…"), and keep it paired. After that, ship JavaScript
changes as usual with `pnpm publish-update` (now for runtime 0.2.0).

## Checking it

- `sqlite3 ~/.open-bot/gateway.sqlite "select name, push_env, push_token is not null from devices"`
  shows which devices are registered. `push_env` fills in after the first successful send.
- To try it, use a cron's **Test** on a bot whose instruction will produce news. Lock the phone,
  run Test from another device, and the notification should arrive and open the chat.
- `journalctl --user -u open-bot-gateway | grep push` shows failures (for example `APNs 403
  InvalidProviderToken`: a wrong key id or team id; `BadDeviceToken` in both environments: a build
  signed by a different team).
