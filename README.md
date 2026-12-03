# AI Hub page

The web page for a private, self-hosted personal AI hub. This repo holds only the page: no
code for the hub, no data, no keys and no addresses. When you open it, it asks for your hub's
address and access token and keeps them in that browser only. The hub itself is reachable only
over Tailscale, so the page works only on devices signed in to that tailnet.

Map drawing uses Cytoscape.js and the fCoSE layout (cytoscape-fcose, cose-base, layout-base), all MIT licensed; see the files in vendor/.
