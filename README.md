# Study Mode

A Chrome extension that blocks distracting sites during study sessions you schedule, and tracks how long you study each day.

- **Block lists.** Choose which sites to block in Settings, and keep separate lists (Study, Work, ...). Subdomains are blocked too.
- **Sessions until a time of day.** Pick an end time later today in the popup and confirm. If you have more than one list, pick which one to block. The session starts right away and there is no stop button. You can add sites to the blocked list during a session but you can't remove any.
- **Scheduled study times.** Under the block lists in Settings, add study times the way you'd set an alarm: a start and end time, the days it repeats (or none, to run once), and the list to block. Each can be switched on and off. A study time that starts while another session is running joins it: the block only ever gets longer or covers more sites.
- **Lock.** With the Windows helper installed, the block is enforced by Chrome policy. Disabling or removing the extension doesn't lift it, and `chrome://extensions` can't be opened until the session ends.
- **Stats.** Today, last 7 days, current streak, a minutes-per-day bar chart, and a GitHub-style heatmap of the days you studied over the past year.
- **Private.** Everything is stored on your device (`chrome.storage.local`, plus a registry key and a state file for the helper). There's no account, no server and no network requests.

## Install

### 1. Load the extension

1. Open `chrome://extensions` and turn on **Developer mode** (top right).
2. Click **Load unpacked** and select the `extension/` folder of this repo.
3. Pin Study Mode from the puzzle-piece menu so the popup is one click away.

The extension's ID is always `ocbphdcahkadnijgmlncceaklpdjjpkk` because the manifest carries a fixed `key`. The helper only talks to that ID.

### 2. Install the lock helper (Windows, recommended)

Without the helper, the extension still blocks sites, but it can be switched off from Chrome's menu. To make sessions impossible to quit early:

1. Open PowerShell (it asks for administrator rights itself).
2. Run:
   ```powershell
   powershell -ExecutionPolicy Bypass -File "C:\path\to\study-mode\native-host\install.ps1"
   ```
3. Restart Chrome. The "Lock helper not installed" warning in the popup should go away.

The installer does four things:

| What | Where |
|---|---|
| Copies the helper scripts | `C:\Program Files\StudyMode` |
| Registers the native messaging host `com.studymode.lock` | `HKLM\SOFTWARE\Google\Chrome\NativeMessagingHosts` |
| Creates Chrome's `URLBlocklist` policy key and lets your account edit it | `HKLM\SOFTWARE\Policies\Google\Chrome\URLBlocklist` |
| Creates the lock state folder | `C:\ProgramData\StudyMode` |

To remove the helper, run `C:\Program Files\StudyMode\uninstall.ps1` as administrator. It refuses while a session is running.

## How a session works

1. You pick an end time in the popup. It must be later today (up to 23:59). The session always starts now.
2. Clicking **Start studying** shows how long your sites will be blocked and until when. Nothing is blocked until you click **Confirm**.
3. The extension adds `declarativeNetRequest` rules that redirect blocked sites to a countdown page, and redirects any tabs that already have them open.
4. If the helper is installed, the extension asks it to lock. The helper writes your sites plus `chrome://extensions` into Chrome's `URLBlocklist` policy, then registers a **StudyMode Unlock** scheduled task.
5. At the end time the extension removes its rules and saves the session to your history, and the scheduled task removes the policy entries. After each change the helper asks Windows for a policy refresh. Without it, Chrome only re-reads its policy every 15 minutes, and a finished session's sites stay on "This page is blocked".

Sessions follow the clock, not time spent at the computer. If you close the laptop or quit Chrome and come back before the end time, your sites are still blocked. If you come back after it, they're unblocked: Chrome's missed alarms fire on wake, and the helper's task runs on wake, at logon and when you unlock Windows.

### What counts as study time

Every minute inside a session counts, whatever tab is open. A session that runs past midnight is split between the two days.

## Limits

No browser extension can fully stop someone who has administrator rights on their own PC. Study Mode makes quitting a session hard, not impossible:

- **"Remove from Chrome" in the toolbar menu still works.** Chrome only honours force-install policies for Chrome Web Store extensions on PCs that aren't joined to a domain. With the helper installed, your sites stay blocked and `chrome://extensions` stays locked until the session ends. But removing the extension also deletes its local data, including your study history.
- **A Windows administrator can edit the registry or delete the scheduled task.** The helper refuses to unlock early, but it can't stop you editing its files or registry keys by hand.
- **Other browsers aren't covered.** The policy applies to Google Chrome only.
- While policy entries are present, Chrome shows "Managed by your organization". This is expected and disappears once the policy is empty.

## Development

```bash
npm test      # unit tests for time/site helpers (Node 18+, no dependencies)
npm run icons # regenerate extension/icons/*.png
```

```
extension/
  manifest.json        MV3 manifest (fixed key → stable extension ID)
  background.js        session lifecycle, blocking rules, alarms, helper bridge
  lib/                 storage, time, site and schedule helpers (all but storage are pure + tested)
  popup/               list and end time picker, countdown
  options/             block lists, scheduled study times and stats (charts.js draws the SVG charts)
  blocked/             page shown in place of a blocked site
native-host/
  install.ps1          one-time admin install
  host.bat, host.ps1   native messaging host (lock / unlock / status)
  common.ps1           policy, state and scheduled-task logic
  unlock.ps1           run by the scheduled task at the end time
  uninstall.ps1        removes the helper (refuses during a session)
tests/                 node --test suites
```
