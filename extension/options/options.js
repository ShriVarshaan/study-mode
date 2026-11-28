import { getState, setSites, isLocked } from "../lib/storage.js";
import { normalizeSite, mergeSites } from "../lib/sites.js";

const form = document.getElementById("addForm");
const input = document.getElementById("siteInput");
const errorEl = document.getElementById("formError");
const list = document.getElementById("siteList");
const empty = document.getElementById("emptyList");
const lockNotice = document.getElementById("lockNotice");

async function render() {
  const { sites, session } = await getState();
  const locked = isLocked(session);
  lockNotice.classList.toggle("hidden", !locked);
  empty.classList.toggle("hidden", sites.length > 0);
  list.replaceChildren(...sites.map((site) => {
    const li = document.createElement("li");
    const name = document.createElement("span");
    name.textContent = site;
    const remove = document.createElement("button");
    remove.textContent = "Remove";
    remove.disabled = locked;
    remove.title = locked ? "Sites can't be removed during a session" : `Stop blocking ${site}`;
    remove.addEventListener("click", async () => {
      const state = await getState();
      if (isLocked(state.session)) return render();
      await setSites(state.sites.filter((s) => s !== site));
    });
    li.append(name, remove);
    return li;
  }));
}

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const site = normalizeSite(input.value);
  if (!site) {
    errorEl.textContent = "That doesn't look like a website. Try something like youtube.com.";
    errorEl.classList.remove("hidden");
    return;
  }
  errorEl.classList.add("hidden");
  const { sites } = await getState();
  await setSites(mergeSites(sites, [site]));
  input.value = "";
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local") render();
});
render();
