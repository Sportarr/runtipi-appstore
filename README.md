# Sportarr Runtipi App Store

The official [Runtipi](https://runtipi.io) app store for [Sportarr](https://sportarr.net), the sports PVR for Usenet and BitTorrent.

## Add this store to Runtipi

Runtipi v4.0.0 and above supports custom app stores.

1. In your Runtipi dashboard, open **Settings** and click **App Stores**
2. Click **Add App Store**
3. Paste this repository URL and give the store a name, for example `Sportarr`

```
https://github.com/Sportarr/runtipi-appstore
```

Sportarr then appears in your app store list, ready to install.

## Apps

| App | Description |
| --- | ----------- |
| [Sportarr](https://github.com/Sportarr/Sportarr) | Sports PVR for Usenet and BitTorrent. Track leagues, grab events, record live IPTV, and organize your sports library for Plex, Jellyfin, and Emby. |

## Updates

This store follows the Sportarr releases by itself. A job looks for a new release every six hours and updates the app once the new image is on Docker Hub. The job fails when the image is still missing two days after a release, so that the fault shows on the Actions page.

## Links

- [Website](https://sportarr.net)
- [Wiki and install guide](https://wiki.sportarr.net/getting-started/installation/)
- [GitHub repository](https://github.com/Sportarr/Sportarr)
- [Discord](https://discord.gg/YjHVWGWjjG)
