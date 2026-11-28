import { getState, isLocked } from "../lib/storage.js";
import { formatCountdown } from "../lib/time.js";

// The site you tried to open. It's passed unencoded as the last query param, so take everything
// after "url=" (it may itself contain ?, & or #). Only http(s) targets are ever followed.
function originalUrl() {
  const i = location.href.indexOf("?url=");
  if (i === -1) return null;
  const raw = location.href.slice(i + 5);
  try {
    const u = new URL(raw);
    return u.protocol === "http:" || u.protocol === "https:" ? u.href : null;
  } catch {
    return null;
  }
}

const target = originalUrl();
const reason = new URLSearchParams(location.search).get("reason");
if (reason === "extensions") {
  document.getElementById("headline").textContent = "Extension settings are locked while you study.";
}

let session = null;
let loaded = false;

async function load() {
  ({ session } = await getState());
  loaded = true;
  tick();
}

function tick() {
  if (!loaded) return;
  const cd = document.getElementById("countdown");
  const until = document.getElementById("until");
  if (!isLocked(session)) {
    // Past the end time but the background hasn't removed the rules yet: wait for it
    // (storage.onChanged fires when it clears the session), or we'd bounce straight back here.
    if (session && Date.now() >= session.end) {
      cd.textContent = "";
      until.textContent = "Unlocking…";
      return;
    }
    // Session over (or this is a refresh after it ended): go back to where you were.
    if (target) {
      location.replace(target);
      return;
    }
    cd.textContent = "";
    until.textContent = "Your session has ended.";
    return;
  }
  cd.textContent = formatCountdown(session.end - Date.now());
  until.textContent = `left · unlocks at ${new Date(session.end).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
}

chrome.storage.onChanged.addListener((_c, area) => area === "local" && load());
setInterval(tick, 1000);
load();
