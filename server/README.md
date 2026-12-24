# Plant Hub guest service

Lets invited phones use the plants, and nothing else in Home Assistant. Phones never get a Home Assistant login.

- `guest.mjs`: one file, Node 22 or newer, no packages.
- Listens on 127.0.0.1:8130. Give it its own public hostname through the tunnel, never the Home Assistant one.
- Needs a long-lived Home Assistant key of an administrator (writing the shared list requires one) in a file only the service can read. Never put it in this repository.
- `/data/state.json` holds approved phones, with hashes of their keys only.

```
docker run -d --name plant-hub-guests --restart unless-stopped --network host --user 1000:1000 \
  --read-only --cap-drop ALL --security-opt no-new-privileges --memory 256m \
  -v /home/hero/plant-hub-guests/guest.mjs:/srv/guest.mjs:ro \
  -v /home/hero/homeassistant/www/plant-hub:/app:ro \
  -v /home/hero/plant-hub-guests/ha_token:/run/ha_token:ro \
  -v /home/hero/plant-hub-guests/data:/data \
  -e PUBLIC_URL=https://YOUR-GUEST-HOSTNAME \
  node:22-alpine node /srv/guest.mjs
```

The page itself updates with the app. `guest.mjs` does not update by itself: copy the new file and restart the container.
