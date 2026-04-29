# TraceLink

TraceLink is a lightweight prototype for private, code-based live location sharing between invited users.

## What it does

- One user creates a private server.
- The app generates a six-digit verification code.
- Another device enters that code to join the same server.
- Every member in the server can share their live browser geolocation.
- Everyone in the room can see all connected members on one live map.
- Any member can leave the room at any time.

## Current serving mode

Right now this app is served by a custom local Node HTTP server in [server.mjs](/Users/fernandodavid/Documents/Codex/2026-04-20-lets-make-a-website-that-utilizing/server.mjs). It is not a `file://` app and it is not deployed to Vercel or Netlify yet.

By default it runs on:

```bash
http://localhost:3000
```

That works on your own computer, but browser geolocation on other devices normally requires HTTPS.

## Run it locally

```bash
node server.mjs
```

Then open [http://localhost:3000](http://localhost:3000) in two browser windows, or open the same server from another device using the computer's LAN IP address.

Optional:

```bash
HOST=0.0.0.0 PORT=3000 node server.mjs
```

## Notes

- This prototype stores rooms in server memory only. If the server restarts, rooms disappear.
- Location sharing depends on the browser Geolocation API, so browsers will ask for permission.
- The map uses MapLibre GL and OpenStreetMap tiles loaded from public CDNs in the browser.
- For production use, you would want persistent storage, stronger authentication, HTTPS, room expiration rules, and clearer consent controls.

## Fastest HTTPS option

The fastest working HTTPS solution for this specific app is a named Cloudflare Tunnel.

Why this is the best fit here:

- This project uses a custom Node server, in-memory rooms, and Server-Sent Events.
- Vercel or Netlify would require converting the backend into serverless or another hosted runtime.
- Cloudflare Tunnel keeps your existing app exactly as-is and puts HTTPS in front of it.

Important:

- Cloudflare Quick Tunnels are not the right fit for this app because Cloudflare documents that Quick Tunnels do not support Server-Sent Events.
- Use a named tunnel instead.

## HTTPS setup with Cloudflare Tunnel

### 1. Create a named tunnel in Cloudflare

In Cloudflare Dashboard:

1. Go to `Networking` -> `Tunnels`
2. Create a new tunnel
3. Choose a public hostname such as `tracelink.yourdomain.com`
4. Point it to `http://localhost:3000`
5. Copy the tunnel token

### 2. Add the token locally

```bash
export CLOUDFLARE_TUNNEL_TOKEN=your_tunnel_token_here
```

You can also copy [.env.example](/Users/fernandodavid/Documents/Codex/2026-04-20-lets-make-a-website-that-utilizing/.env.example) and store the token wherever you normally keep local env vars.

### 3. Install `cloudflared`

Follow Cloudflare's install instructions for your OS.

### 4. Start the HTTPS version

```bash
./scripts/share-https.sh
```

This script:

- starts your local Node server on port `3000`
- starts a named Cloudflare Tunnel using your token
- keeps the HTTPS version live until you stop the command

### 5. Open it from another device

Once the tunnel is running, use the HTTPS hostname you created in Cloudflare, for example:

```bash
https://tracelink.yourdomain.com
```

Open that HTTPS link on your phone or another computer. Because it is HTTPS, browser geolocation can work there once the user grants permission.

## Included helper files

- [package.json](/Users/fernandodavid/Documents/Codex/2026-04-20-lets-make-a-website-that-utilizing/package.json) adds `start` and `share:https` scripts.
- [scripts/share-https.sh](/Users/fernandodavid/Documents/Codex/2026-04-20-lets-make-a-website-that-utilizing/scripts/share-https.sh) starts the local server and the named Cloudflare Tunnel together.
- [.env.example](/Users/fernandodavid/Documents/Codex/2026-04-20-lets-make-a-website-that-utilizing/.env.example) shows the required tunnel token variable.
