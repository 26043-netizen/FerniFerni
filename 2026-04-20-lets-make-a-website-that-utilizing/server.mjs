import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const publicDir = path.join(__dirname, "public");
const port = process.env.PORT || 3000;
const host = process.env.HOST || "0.0.0.0";

const rooms = new Map();
const clients = new Map();

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

function json(res, statusCode, payload) {
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(payload));
}

function sendSse(res, event, data) {
  res.write(`event: ${event}\n`);
  res.write(`data: ${JSON.stringify(data)}\n\n`);
}

function broadcastRoom(roomCode) {
  const room = rooms.get(roomCode);
  const listeners = clients.get(roomCode);

  if (!room || !listeners) {
    return;
  }

  for (const listener of [...listeners]) {
    const member = getMember(room, listener.token);

    if (!member || !member.active) {
      sendSse(listener.res, "room:removed", { code: roomCode });
      listener.res.end();
      listeners.delete(listener);
      continue;
    }

    sendSse(listener.res, "room:update", serializeRoom(room));
  }
}

function serializeRoom(room) {
  return {
    code: room.code,
    createdAt: room.createdAt,
    hostToken: room.creatorToken,
    members: [...room.members.values()]
      .filter((member) => member.active)
      .map((member) => ({
        token: member.token,
        name: member.name,
        joinedAt: member.joinedAt,
        lastSeenAt: member.lastSeenAt,
        color: member.color,
        location: member.location,
        isHost: member.token === room.creatorToken,
      })),
  };
}

function makeToken(size = 12) {
  return randomBytes(size).toString("hex");
}

function makeRoomCode() {
  return `${Math.floor(100000 + Math.random() * 900000)}`;
}

function makeColor() {
  const palette = [
    "#f25f5c",
    "#247ba0",
    "#70c1b3",
    "#ff9f1c",
    "#6c5ce7",
    "#2d6a4f",
    "#ef476f",
    "#118ab2",
  ];
  return palette[Math.floor(Math.random() * palette.length)];
}

function getMember(room, token) {
  if (!room || !token) {
    return null;
  }
  return room.members.get(token) || null;
}

async function parseBody(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(chunk);
  }

  if (!chunks.length) {
    return {};
  }

  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return null;
  }
}

async function serveStatic(req, res) {
  let pathname = new URL(req.url, `http://${req.headers.host}`).pathname;
  if (pathname === "/") {
    pathname = "/index.html";
  }

  const filePath = path.join(publicDir, pathname);
  if (!filePath.startsWith(publicDir)) {
    json(res, 403, { error: "Forbidden" });
    return;
  }

  try {
    const contents = await readFile(filePath);
    const ext = path.extname(filePath);
    res.writeHead(200, {
      "Content-Type": mimeTypes[ext] || "application/octet-stream",
      "Cache-Control": "no-store",
    });
    res.end(contents);
  } catch {
    if (pathname !== "/index.html") {
      try {
        const indexHtml = await readFile(path.join(publicDir, "index.html"));
        res.writeHead(200, {
          "Content-Type": mimeTypes[".html"],
          "Cache-Control": "no-store",
        });
        res.end(indexHtml);
        return;
      } catch {
        json(res, 404, { error: "Not found" });
        return;
      }
    }

    json(res, 404, { error: "Not found" });
  }
}

function cleanDisconnectedSse(roomCode, res) {
  const listeners = clients.get(roomCode);
  if (!listeners) {
    return;
  }

  for (const listener of listeners) {
    if (listener.res === res) {
      listeners.delete(listener);
    }
  }

  if (listeners.size === 0) {
    clients.delete(roomCode);
  }
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const segments = url.pathname.split("/").filter(Boolean);

  if (req.method === "POST" && url.pathname === "/api/rooms/create") {
    const body = await parseBody(req);
    if (!body || !body.name?.trim()) {
      json(res, 400, { error: "A display name is required." });
      return;
    }

    let code = makeRoomCode();
    while (rooms.has(code)) {
      code = makeRoomCode();
    }

    const token = makeToken();
    const member = {
      token,
      name: body.name.trim().slice(0, 40),
      joinedAt: new Date().toISOString(),
      lastSeenAt: null,
      active: true,
      color: makeColor(),
      location: null,
    };

    const room = {
      code,
      createdAt: new Date().toISOString(),
      creatorToken: token,
      members: new Map([[token, member]]),
    };

    rooms.set(code, room);
    json(res, 201, {
      room: serializeRoom(room),
      session: { code, token, name: member.name },
    });
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/rooms/join") {
    const body = await parseBody(req);
    if (!body || !body.name?.trim() || !body.code?.trim()) {
      json(res, 400, { error: "A name and verification code are required." });
      return;
    }

    const code = body.code.trim();
    const room = rooms.get(code);
    if (!room) {
      json(res, 404, { error: "That server code was not found." });
      return;
    }

    const token = makeToken();
    const member = {
      token,
      name: body.name.trim().slice(0, 40),
      joinedAt: new Date().toISOString(),
      lastSeenAt: null,
      active: true,
      color: makeColor(),
      location: null,
    };

    room.members.set(token, member);
    broadcastRoom(code);

    json(res, 200, {
      room: serializeRoom(room),
      session: { code, token, name: member.name },
    });
    return;
  }

  if (req.method === "GET" && segments[0] === "api" && segments[1] === "rooms" && segments[3] === "stream") {
    const roomCode = segments[2];
    const room = rooms.get(roomCode);
    const token = url.searchParams.get("token");
    const member = getMember(room, token);

    if (!room || !member || !member.active) {
      json(res, 401, { error: "Unauthorized room session." });
      return;
    }

    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store",
      Connection: "keep-alive",
    });

    if (!clients.has(roomCode)) {
      clients.set(roomCode, new Set());
    }
    clients.get(roomCode).add({ res, token });

    sendSse(res, "room:update", serializeRoom(room));
    const heartbeat = setInterval(() => {
      res.write(": heartbeat\n\n");
    }, 15000);

    req.on("close", () => {
      clearInterval(heartbeat);
      cleanDisconnectedSse(roomCode, res);
      res.end();
    });
    return;
  }

  if (req.method === "GET" && segments[0] === "api" && segments[1] === "rooms" && segments.length === 3) {
    const roomCode = segments[2];
    const room = rooms.get(roomCode);
    const token = url.searchParams.get("token");
    const member = getMember(room, token);

    if (!room || !member || !member.active) {
      json(res, 401, { error: "Unauthorized room session." });
      return;
    }

    json(res, 200, { room: serializeRoom(room) });
    return;
  }

  if (req.method === "POST" && segments[0] === "api" && segments[1] === "rooms" && segments[3] === "location") {
    const roomCode = segments[2];
    const room = rooms.get(roomCode);
    const body = await parseBody(req);
    const member = getMember(room, body?.token);

    if (!room || !member || !member.active) {
      json(res, 401, { error: "Unauthorized room session." });
      return;
    }

    const latitude = Number(body.latitude);
    const longitude = Number(body.longitude);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
      json(res, 400, { error: "Valid coordinates are required." });
      return;
    }

    member.lastSeenAt = new Date().toISOString();
    member.location = {
      latitude,
      longitude,
      accuracy: Number.isFinite(Number(body.accuracy)) ? Number(body.accuracy) : null,
      heading: Number.isFinite(Number(body.heading)) ? Number(body.heading) : null,
      speed: Number.isFinite(Number(body.speed)) ? Number(body.speed) : null,
      updatedAt: member.lastSeenAt,
    };

    broadcastRoom(roomCode);
    json(res, 200, { ok: true });
    return;
  }

  if (req.method === "POST" && segments[0] === "api" && segments[1] === "rooms" && segments[3] === "leave") {
    const roomCode = segments[2];
    const room = rooms.get(roomCode);
    const body = await parseBody(req);
    const member = getMember(room, body?.token);

    if (!room || !member || !member.active) {
      json(res, 401, { error: "Unauthorized room session." });
      return;
    }

    member.active = false;
    broadcastRoom(roomCode);
    json(res, 200, { ok: true });
    return;
  }

  if (req.method === "POST" && segments[0] === "api" && segments[1] === "rooms" && segments[3] === "kick") {
    const roomCode = segments[2];
    const room = rooms.get(roomCode);
    const body = await parseBody(req);
    const requester = getMember(room, body?.token);
    const target = getMember(room, body?.memberToken);

    if (!room || !requester || !requester.active) {
      json(res, 401, { error: "Unauthorized room session." });
      return;
    }

    if (requester.token !== room.creatorToken) {
      json(res, 403, { error: "Only the host can remove members." });
      return;
    }

    if (!target || !target.active) {
      json(res, 404, { error: "That member is no longer active." });
      return;
    }

    if (target.token === requester.token) {
      json(res, 400, { error: "Use leave room instead of kicking yourself." });
      return;
    }

    target.active = false;
    broadcastRoom(roomCode);
    json(res, 200, { ok: true });
    return;
  }

  serveStatic(req, res);
});

server.listen(port, host, () => {
  console.log(`Live location app running at http://localhost:${port}`);
  console.log(`Listening on ${host}:${port} for other devices on your network.`);
});
