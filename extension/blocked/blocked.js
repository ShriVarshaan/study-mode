import { getState, isLocked } from "../lib/storage.js";
import { formatCountdown } from "../lib/time.js";

if (new URLSearchParams(location.search).get("reason") === "extensions") {
  document.getElementById("headline").textContent = "Extension settings are locked while you study.";
}

let session = null;
async function load() {
  ({ session } = await getState());
  tick();
}

function tick() {
  const cd = document.getElementById("countdown");
  const until = document.getElementById("until");
  if (!isLocked(session)) {
    cd.textContent = "";
    until.textContent = "Your session has ended. Go back and reload the page.";
    return;
  }
  cd.textContent = formatCountdown(session.end - Date.now());
  until.textContent = `left · unlocks at ${new Date(session.end).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
}

chrome.storage.onChanged.addListener((_c, area) => area === "local" && load());
setInterval(tick, 1000);
load();
