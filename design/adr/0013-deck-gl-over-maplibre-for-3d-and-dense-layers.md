# 0013. deck.gl over MapLibre for dense and 3D layers, not Cesium

Status: Accepted (Plan 17); changes the README's Cesium 3D view

## Context
The README plans a Cesium 3D view and deck.gl layers for dense pictures. Cesium is a second map engine: its own camera, its own layers, its own drawing tools and about 30 MB of assets, and its default imagery and terrain come from Cesium ion, which needs an account and a network. Nizam's map, drawings, access rules, offline copies and tile packages are all built on MapLibre.

## Decision
Dense and 3D layers are drawn with deck.gl on the MapLibre map (`@deck.gl/maplibre`), loaded only when an operator turns one on. The first layers are a density heatmap, aircraft per hexagon and every aircraft's path over the last 30 minutes, built in the browser from the pictures the operator already received. The 3D view tilts the same map and draws aircraft at their altitude with deck.gl, rather than switching to another globe.

## Consequences
- One map engine: drawing, selection, the air-gapped basemap and tile packages work the same in 2D and 3D, and nothing needs an outside account.
- The layers only ever show what the operator was sent, so classification rules need nothing new.
- No terrain or globe view. If operators need terrain, MapLibre's terrain from a DEM tile package is the next step before considering Cesium.
