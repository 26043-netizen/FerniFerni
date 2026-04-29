const entryPanel = document.getElementById("entry-panel");
const appShell = document.getElementById("app-shell");
const entryStatus = document.getElementById("entry-status");
const roomCodeEl = document.getElementById("room-code");
const selfNameEl = document.getElementById("self-name");
const memberCountEl = document.getElementById("member-count");
const memberListEl = document.getElementById("member-list");
const locationStatusEl = document.getElementById("location-status");
const focusTitleEl = document.getElementById("focus-title");
const detailBarEl = document.getElementById("detail-bar");
const leaveRoomBtn = document.getElementById("leave-room");
const copyCodeBtn = document.getElementById("copy-code");
const fitMembersBtn = document.getElementById("fit-members");
const mapEl = document.getElementById("map");
const openBrowserLinkEl = document.getElementById("open-browser-link");
const openBrowserLinkRoomEl = document.getElementById("open-browser-link-room");
const copyPageLinkBtn = document.getElementById("copy-page-link");
const copyBrowserLinkRoomBtn = document.getElementById("copy-browser-link-room");

const tabs = [...document.querySelectorAll(".tab")];
const forms = [...document.querySelectorAll(".form")];

const sessionKey = "tracelink-session";
let session = loadSession();
let roomState = null;
let memberMarkers = new Map();
let focusedToken = null;
let locationWatchId = null;
let eventSource = null;
let map = null;
let hasAutoFramedMap = false;

hydrateSiteLinks();
initializeMap();

tabs.forEach((tab) => {
  tab.addEventListener("click", () => switchMode(tab.dataset.mode));
});

document.getElementById("create-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const data = new FormData(event.currentTarget);
  await enterRoom("/api/rooms/create", { name: data.get("name") });
});

document.getElementById("join-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const data = new FormData(event.currentTarget);
  await enterRoom("/api/rooms/join", {
    name: data.get("name"),
    code: String(data.get("code")).trim(),
  });
});

leaveRoomBtn.addEventListener("click", async () => {
  if (!session) {
    return;
  }

  try {
    await fetch(`/api/rooms/${session.code}/leave`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: session.token }),
    });
  } catch {
    // Ignore and continue local cleanup.
  }

  stopLocationSharing();
  disconnectStream();
  clearSession();
  roomState = null;
  renderRoom();
});

copyCodeBtn.addEventListener("click", async () => {
  if (!session?.code) {
    return;
  }

  const copied = await copyText(session.code);
  flashButton(copyCodeBtn, copied ? "Copied" : "Press and hold to copy");
});

copyPageLinkBtn.addEventListener("click", async () => {
  const copied = await copyText(buildShareUrl());
  flashButton(copyPageLinkBtn, copied ? "Link copied" : "Press and hold to copy");
});

copyBrowserLinkRoomBtn.addEventListener("click", async () => {
  const copied = await copyText(buildShareUrl());
  flashButton(copyBrowserLinkRoomBtn, copied ? "Link copied" : "Press and hold to copy");
});

fitMembersBtn.addEventListener("click", () => fitMembers());

window.addEventListener("beforeunload", () => {
  stopLocationSharing();
  disconnectStream();
});

if (session) {
  restoreSession();
} else {
  switchMode("create");
  renderRoom();
}

function loadSession() {
  try {
    return JSON.parse(localStorage.getItem(sessionKey) || "null");
  } catch {
    return null;
  }
}

function saveSession(nextSession) {
  session = nextSession;
  localStorage.setItem(sessionKey, JSON.stringify(nextSession));
}

function clearSession() {
  session = null;
  localStorage.removeItem(sessionKey);
}

function switchMode(mode) {
  tabs.forEach((tab) => tab.classList.toggle("active", tab.dataset.mode === mode));
  forms.forEach((form) => form.classList.toggle("active", form.id === `${mode}-form`));
}

async function enterRoom(url, payload) {
  setEntryStatus("Connecting to private server...");

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error || "Unable to connect.");
    }

    saveSession(data.session);
    roomState = data.room;
    focusedToken = data.session.token;
    renderRoom();
    connectStream();
    startLocationSharing();
    setEntryStatus("Connected. Waiting for location permission.");
  } catch (error) {
    setEntryStatus(error.message || "Unable to connect.");
  }
}

async function restoreSession() {
  try {
    const response = await fetch(`/api/rooms/${session.code}?token=${encodeURIComponent(session.token)}`);
    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error || "Session expired.");
    }

    roomState = data.room;
    focusedToken = session.token;
    renderRoom();
    connectStream();
    startLocationSharing();
  } catch (error) {
    clearSession();
    setEntryStatus(error.message || "Session expired.");
    renderRoom();
  }
}

function setEntryStatus(message) {
  entryStatus.textContent = message;
}

function setLocationStatus(message) {
  locationStatusEl.textContent = message;
}

function renderRoom() {
  const hasSession = Boolean(session && roomState);
  entryPanel.classList.toggle("hidden", hasSession);
  appShell.classList.toggle("hidden", !hasSession);

  if (hasSession && map) {
    window.requestAnimationFrame(() => map.resize());
  }

  if (!hasSession) {
    roomCodeEl.textContent = "------";
    selfNameEl.textContent = "Member";
    memberCountEl.textContent = "0 online";
    memberListEl.innerHTML = "";
    focusTitleEl.textContent = "Waiting for location data";
    detailBarEl.textContent = "Live coordinates, accuracy, and last update time appear here as members share their position.";
    hasAutoFramedMap = false;
    clearMarkers();
    return;
  }

  roomCodeEl.textContent = session.code;
  selfNameEl.textContent = session.name;

  const activeMembers = roomState.members || [];
  memberCountEl.textContent = `${activeMembers.length} online`;

  if (!focusedToken || !activeMembers.some((member) => member.token === focusedToken)) {
    focusedToken = activeMembers[0]?.token || null;
  }

  memberListEl.innerHTML = "";
  activeMembers.forEach((member) => {
    const card = document.createElement("div");
    card.className = `member ${member.token === focusedToken ? "active" : ""}`;
    card.innerHTML = `
      <div class="member-summary">
        <header>
          <div class="member-title">
            <strong>${escapeHtml(member.name)}</strong>
            ${member.isHost ? '<span class="host-badge">Host</span>' : ""}
          </div>
          <span class="member-tag" style="background:${member.color}"></span>
        </header>
        <span>${member.location ? "Sharing live location" : "No coordinates yet"}</span>
        <span>${formatMemberMeta(member)}</span>
      </div>
      <div class="member-actions">
        <button class="ghost member-focus" type="button">Focus</button>
        ${canKickMember(member) ? '<button class="danger member-kick" type="button">Kick Out</button>' : ""}
      </div>
    `;

    card.querySelector(".member-focus").addEventListener("click", () => {
      focusedToken = member.token;
      renderRoom();
      if (member.location && map) {
        map.flyTo({
          center: [member.location.longitude, member.location.latitude],
          zoom: 14,
        });
      }
    });

    const kickButton = card.querySelector(".member-kick");
    if (kickButton) {
      kickButton.addEventListener("click", async () => {
        await kickMember(member);
      });
    }

    memberListEl.appendChild(card);
  });

  syncMarkers(activeMembers);
  updateFocusCard();
}

function hydrateSiteLinks() {
  const url = buildShareUrl();
  openBrowserLinkEl.href = url;
  openBrowserLinkRoomEl.href = url;
}

function buildShareUrl() {
  return `${window.location.origin}${window.location.pathname}`;
}

function initializeMap() {
  if (!window.maplibregl) {
    setMapUnavailable("The live map could not load here, but the room controls still work.");
    return;
  }

  try {
    map = new window.maplibregl.Map({
      container: "map",
      style: {
        version: 8,
        sources: {
          osm: {
            type: "raster",
            tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
            tileSize: 256,
            attribution: "&copy; OpenStreetMap contributors",
          },
        },
        layers: [
          {
            id: "osm",
            type: "raster",
            source: "osm",
          },
        ],
      },
      center: [-73.9312, 40.7306],
      zoom: 2.2,
    });

    map.addControl(new window.maplibregl.NavigationControl(), "top-right");
    map.on("load", () => {
      if (session && roomState) {
        map.resize();
        syncMarkers(roomState.members || []);
      }
    });
    map.on("zoom", () => {
      updateMarkerScales();
    });
  } catch {
    map = null;
    setMapUnavailable("The map failed to initialize in this browser, but the rest of the page is still available.");
  }
}

function setMapUnavailable(message) {
  mapEl.classList.add("map-unavailable");
  mapEl.innerHTML = `<div>${escapeHtml(message)}</div>`;
}

async function copyText(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to manual copy strategies.
  }

  try {
    const input = document.createElement("textarea");
    input.value = text;
    input.setAttribute("readonly", "");
    input.style.position = "fixed";
    input.style.opacity = "0";
    document.body.appendChild(input);
    input.focus();
    input.select();

    const copied = document.execCommand("copy");
    document.body.removeChild(input);
    if (copied) {
      return true;
    }
  } catch {
    // Fall through to prompt.
  }

  window.prompt("Copy this text:", text);
  return false;
}

function flashButton(button, nextLabel) {
  const previous = button.dataset.originalLabel || button.textContent;
  button.dataset.originalLabel = previous;
  button.textContent = nextLabel;
  window.setTimeout(() => {
    button.textContent = button.dataset.originalLabel || previous;
  }, 1600);
}

function formatMemberMeta(member) {
  if (!member.location?.updatedAt) {
    return "Waiting for the first update";
  }

  return `Updated ${new Date(member.location.updatedAt).toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
  })}`;
}

function connectStream() {
  disconnectStream();
  if (!session) {
    return;
  }

  eventSource = new EventSource(`/api/rooms/${session.code}/stream?token=${encodeURIComponent(session.token)}`);
  eventSource.addEventListener("room:update", (event) => {
    roomState = JSON.parse(event.data);
    renderRoom();
  });
  eventSource.addEventListener("room:removed", () => {
    stopLocationSharing();
    disconnectStream();
    clearSession();
    roomState = null;
    focusedToken = null;
    setEntryStatus("You were removed from the room by the host.");
    renderRoom();
  });
  eventSource.onerror = () => {
    setLocationStatus("Trying to reconnect to the server...");
  };
}

function disconnectStream() {
  if (eventSource) {
    eventSource.close();
    eventSource = null;
  }
}

function startLocationSharing() {
  if (!navigator.geolocation || !session) {
    setLocationStatus("This browser does not support geolocation.");
    return;
  }

  stopLocationSharing();
  setLocationStatus("Requesting live location access...");

  locationWatchId = navigator.geolocation.watchPosition(
    async (position) => {
      const payload = {
        token: session.token,
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
        accuracy: position.coords.accuracy,
        heading: position.coords.heading,
        speed: position.coords.speed,
      };

      try {
        await fetch(`/api/rooms/${session.code}/location`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        setLocationStatus(`Live sharing enabled. Accuracy ${Math.round(position.coords.accuracy)} m.`);
      } catch {
        setLocationStatus("Unable to send your latest location update.");
      }
    },
    (error) => {
      setLocationStatus(error.code === 1
        ? "Location permission was denied."
        : "Location updates are temporarily unavailable.");
    },
    {
      enableHighAccuracy: true,
      maximumAge: 2000,
      timeout: 10000,
    },
  );
}

function stopLocationSharing() {
  if (locationWatchId !== null) {
    navigator.geolocation.clearWatch(locationWatchId);
    locationWatchId = null;
  }
}

function syncMarkers(members) {
  if (!map || !window.maplibregl) {
    return;
  }

  const activeTokens = new Set();

  members.forEach((member) => {
    if (!member.location) {
      return;
    }

    activeTokens.add(member.token);
    const lngLat = [member.location.longitude, member.location.latitude];
    let markerEntry = memberMarkers.get(member.token);

    if (!markerEntry) {
      const dot = document.createElement("div");
      dot.className = "user-marker";
      markerEntry = createMarkerEntry(dot, member, lngLat);
      memberMarkers.set(member.token, markerEntry);
    } else {
      markerEntry.marker.setLngLat(lngLat);
      markerEntry.popup.setHTML(buildPopup(member));
      decorateMarker(markerEntry.marker.getElement(), member);
    }

    toggleFocusedMarker(markerEntry.marker.getElement(), member.token === focusedToken);
  });

  for (const [token, entry] of memberMarkers.entries()) {
    if (!activeTokens.has(token)) {
      entry.marker.remove();
      memberMarkers.delete(token);
    }
  }

  if (members.some((member) => member.token === focusedToken && member.location)) {
    const focusedMember = members.find((member) => member.token === focusedToken);
    focusTitleEl.textContent = `${focusedMember.name} is in focus`;
  } else if (members.some((member) => member.location)) {
    focusTitleEl.textContent = "Live member map";
  } else {
    focusTitleEl.textContent = "Waiting for location data";
  }

  updateMarkerScales();
  ensureVisibleMembers(members);
}

function fitMembers() {
  if (!map || !window.maplibregl) {
    detailBarEl.textContent = "The map view is unavailable in this browser, but member updates are still coming through.";
    return;
  }

  const membersWithLocation = (roomState?.members || []).filter((member) => member.location);
  if (!membersWithLocation.length) {
    return;
  }

  if (membersWithLocation.length === 1) {
    const onlyMember = membersWithLocation[0];
    map.flyTo({
      center: [onlyMember.location.longitude, onlyMember.location.latitude],
      zoom: 14,
    });
    return;
  }

  const bounds = new window.maplibregl.LngLatBounds();
  membersWithLocation.forEach((member) => {
    bounds.extend([member.location.longitude, member.location.latitude]);
  });
  map.fitBounds(bounds, { padding: 64, maxZoom: 14 });
}

function updateFocusCard() {
  const focusedMember = (roomState?.members || []).find((member) => member.token === focusedToken);
  if (!focusedMember || !focusedMember.location) {
    detailBarEl.textContent = "Live coordinates, accuracy, and last update time appear here as members share their position.";
    return;
  }

  detailBarEl.textContent = `${focusedMember.name}: ${focusedMember.location.latitude.toFixed(5)}, ${focusedMember.location.longitude.toFixed(5)} | Accuracy ${
    focusedMember.location.accuracy ? `${Math.round(focusedMember.location.accuracy)} m` : "unknown"
  } | Updated ${new Date(focusedMember.location.updatedAt).toLocaleTimeString()}`;
}

function buildPopup(member) {
  return `
    <strong>${escapeHtml(member.name)}</strong><br />
    ${member.isHost ? "Host<br />" : ""}
    ${member.location.latitude.toFixed(5)}, ${member.location.longitude.toFixed(5)}<br />
    Updated ${new Date(member.location.updatedAt).toLocaleTimeString()}
  `;
}

function clearMarkers() {
  for (const { marker } of memberMarkers.values()) {
    marker.remove();
  }
  memberMarkers.clear();
}

function createMarkerEntry(element, member, lngLat) {
  decorateMarker(element, member);
  const popup = new window.maplibregl.Popup({ offset: 20 }).setHTML(buildPopup(member));
  const marker = new window.maplibregl.Marker({
    element,
    anchor: "bottom",
  }).setLngLat(lngLat).setPopup(popup).addTo(map);

  return { marker, popup };
}

function decorateMarker(element, member) {
  element.style.background = member.color;
  element.innerHTML = `
    <span class="user-marker-label">${escapeHtml(buildMarkerLabel(member))}</span>
    <span class="user-marker-core"></span>
  `;
}

function toggleFocusedMarker(element, isFocused) {
  element.classList.toggle("is-focused", isFocused);
}

function updateMarkerScales() {
  if (!map) {
    return;
  }

  const zoom = map.getZoom();
  const scale = clamp(1 + (7 - zoom) * 0.12, 0.95, 1.8);

  for (const [token, { marker }] of memberMarkers.entries()) {
    const markerScale = token === focusedToken ? scale + 0.16 : scale;
    marker.getElement().style.setProperty("--marker-scale", markerScale.toFixed(3));
  }
}

function ensureVisibleMembers(members) {
  if (!map) {
    return;
  }

  const membersWithLocation = members.filter((member) => member.location);
  if (!membersWithLocation.length) {
    return;
  }

  if (!hasAutoFramedMap) {
    hasAutoFramedMap = true;
    fitMembers();
    return;
  }

  const focusedMember = membersWithLocation.find((member) => member.token === focusedToken) || membersWithLocation[0];
  const focusedLngLat = [focusedMember.location.longitude, focusedMember.location.latitude];
  const bounds = map.getBounds();

  if (!bounds.contains(focusedLngLat)) {
    if (membersWithLocation.length === 1) {
      map.easeTo({
        center: focusedLngLat,
        zoom: Math.max(map.getZoom(), 14),
        duration: 700,
      });
      return;
    }

    fitMembers();
  }
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function buildMarkerLabel(member) {
  if (member.token === session?.token) {
    return "You";
  }

  return member.name;
}

function canKickMember(member) {
  return roomState?.hostToken === session?.token && member.token !== session?.token;
}

async function kickMember(member) {
  if (!session || !canKickMember(member)) {
    return;
  }

  setLocationStatus(`Removing ${member.name} from the room...`);

  try {
    const response = await fetch(`/api/rooms/${session.code}/kick`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        token: session.token,
        memberToken: member.token,
      }),
    });
    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error || "Unable to remove that member.");
    }

    setLocationStatus(`${member.name} was removed from the room.`);
  } catch (error) {
    setLocationStatus(error.message || "Unable to remove that member.");
  }
}

function escapeHtml(value) {
  return String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}
