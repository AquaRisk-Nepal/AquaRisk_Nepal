/* ------------------------------------------------------------------
 * Click analysis: coordinates popup + Turf.js 30 m / 100 m buffers + slope
 * Requires: leaflet.js, turf.min.js, data/kathmandu_slope_grid.js
 * Uses the global `map` created in index.html.
 * ------------------------------------------------------------------ */
(function () {
    // ---------------- CONFIG ----------------
    var CONFIG = {
        buffers: [
            { id: 'b30',  meters: 30,  color: '#ff7800', fillOpacity: 0.25, label: '30 m buffer'  },
            { id: 'b100', meters: 100, color: '#1e90ff', fillOpacity: 0.15, label: '100 m buffer' }
        ],
        // The PNG is an 8-bit grey stretch (1-255) of the slope raster, not real degrees.
        // Set these to the min/max slope (degrees) of the ORIGINAL raster (QGIS > Layer
        // Properties > Information / Histogram) so the degree estimate is correct.
        slopeMinDeg: 0,
        slopeMaxDeg: 90,
        // Slope classes in degrees: [upper limit, label]
        slopeClasses: [[5, 'Flat / gentle'], [15, 'Moderate'], [30, 'Steep'], [45, 'Very steep'], [91, 'Extreme']]
    };

    // ---------------- SLOPE GRID ----------------
    var grid = null;
    if (typeof SLOPE_GRID !== 'undefined') {
        var bin = atob(SLOPE_GRID.data);
        var vals = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) vals[i] = bin.charCodeAt(i);
        grid = { w: SLOPE_GRID.width, h: SLOPE_GRID.height, x0: SLOPE_GRID.originX, y0: SLOPE_GRID.originY,
                 dx: SLOPE_GRID.pixelW, dy: SLOPE_GRID.pixelH, nodata: SLOPE_GRID.nodata, v: vals };
    } else {
        console.warn('SLOPE_GRID not loaded: slope will be unavailable.');
    }

    var R = 6378137; // EPSG:3857 sphere radius
    function toMerc(lng, lat) {
        return [R * lng * Math.PI / 180, R * Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360))];
    }
    function fromMerc(x, y) {
        return [x / R * 180 / Math.PI, (2 * Math.atan(Math.exp(y / R)) - Math.PI / 2) * 180 / Math.PI];
    }
    function pixelAt(col, row) {
        if (!grid || col < 0 || row < 0 || col >= grid.w || row >= grid.h) return null;
        var v = grid.v[row * grid.w + col];
        return v === grid.nodata ? null : v;
    }
    function toDeg(v) {
        return CONFIG.slopeMinDeg + (v - 1) / 254 * (CONFIG.slopeMaxDeg - CONFIG.slopeMinDeg);
    }
    function slopeClass(deg) {
        for (var i = 0; i < CONFIG.slopeClasses.length; i++) {
            if (deg < CONFIG.slopeClasses[i][0]) return CONFIG.slopeClasses[i][1];
        }
        return CONFIG.slopeClasses[CONFIG.slopeClasses.length - 1][1];
    }

    // slope at a single point
    function slopeAtPoint(lng, lat) {
        if (!grid) return null;
        var m = toMerc(lng, lat);
        var col = Math.floor((m[0] - grid.x0) / grid.dx);
        var row = Math.floor((m[1] - grid.y0) / grid.dy);
        var v = pixelAt(col, row);
        return v === null ? null : { raw: v, deg: toDeg(v) };
    }

    // slope statistics inside a Turf polygon (pixel centres that fall inside)
    function slopeInPolygon(poly) {
        if (!grid) return null;
        var bb = turf.bbox(poly); // [minX, minY, maxX, maxY] in lng/lat
        var a = toMerc(bb[0], bb[1]), b = toMerc(bb[2], bb[3]);
        var c0 = Math.floor((a[0] - grid.x0) / grid.dx), c1 = Math.floor((b[0] - grid.x0) / grid.dx);
        var r0 = Math.floor((b[1] - grid.y0) / grid.dy), r1 = Math.floor((a[1] - grid.y0) / grid.dy);
        var sum = 0, n = 0, min = 255, max = 0;
        for (var r = r0; r <= r1; r++) {
            for (var c = c0; c <= c1; c++) {
                var v = pixelAt(c, r);
                if (v === null) continue;
                var ll = fromMerc(grid.x0 + (c + 0.5) * grid.dx, grid.y0 + (r + 0.5) * grid.dy);
                if (!turf.booleanPointInPolygon(turf.point(ll), poly)) continue;
                sum += v; n++;
                if (v < min) min = v;
                if (v > max) max = v;
            }
        }
        if (!n) return null;
        return { n: n, meanDeg: toDeg(sum / n), minDeg: toDeg(min), maxDeg: toDeg(max) };
    }

    // ---------------- MAP LAYERS ----------------
    map.createPane('pane_click_analysis');
    map.getPane('pane_click_analysis').style.zIndex = 620;
    var bufferGroup = L.layerGroup().addTo(map);
    var markerLayer = L.layerGroup().addTo(map);
    var enabled = {};
    CONFIG.buffers.forEach(function (b) { enabled[b.id] = true; });
    var last = null; // last analysis result

    function dms(v, pos, neg) {
        var h = v >= 0 ? pos : neg; v = Math.abs(v);
        var d = Math.floor(v), m = Math.floor((v - d) * 60), s = ((v - d) * 60 - m) * 60;
        return d + '\u00b0 ' + m + '\u2032 ' + s.toFixed(1) + '\u2033 ' + h;
    }
    function fmtDeg(x) { return x.toFixed(1) + '\u00b0'; }

    function analyse(latlng) {
        var lng = latlng.lng, lat = latlng.lat;
        var pt = turf.point([lng, lat]);
        var res = { lat: lat, lng: lng, point: slopeAtPoint(lng, lat), buffers: [] };
        CONFIG.buffers.forEach(function (cfg) {
            var poly = turf.buffer(pt, cfg.meters, { units: 'meters', steps: 64 });
            res.buffers.push({ cfg: cfg, poly: poly, slope: slopeInPolygon(poly) });
        });
        return res;
    }

    function popupHtml(res) {
        var h = '<div class="ca-popup"><div class="ca-name">' + (res.name ? res.name : 'Unnamed location') + '</div>' +
            '<div class="ca-sub">Click analysis</div><table>' +
            '<tr><td>Latitude</td><td>' + res.lat.toFixed(6) + '</td></tr>' +
            '<tr><td>Longitude</td><td>' + res.lng.toFixed(6) + '</td></tr>';
        //     '<tr><td colspan="2" class="ca-dms">' + dms(res.lat, 'N', 'S') + ', ' + dms(res.lng, 'E', 'W') + '</td></tr>';
            h += '<tr><td colspan="2"><strong>Slope</strong></td></tr>';
        if (res.point) {
            h += '<tr><td>At point</td><td>~' + fmtDeg(res.point.deg) + ' (' + slopeClass(res.point.deg) + ')</td></tr>';
            // h += '<tr><td>At point</td><td>~' + fmtDeg(res.point.deg) + ' (' + slopeClass(res.point.deg) + ') <br> <small>grey index ' + res.point.raw + '/255</small>/* </td></tr>';
        } else {
            h += '<tr><td colspan="2"><em>No slope data here (outside the slope raster).</em></td></tr>';
        }
        res.buffers.forEach(function (b) {
            // var s = b.slope;
            // h += '<tr><td>' + b.cfg.label + '</td><td>' + (s
            //     ? 'mean ~' + fmtDeg(s.meanDeg) + '<br><small>range ' + fmtDeg(s.minDeg) + ' \u2013 ' + fmtDeg(s.maxDeg) + ', ' + s.n + ' px</small>'
            //     : '<em>no data</em>') + '</td></tr>';
        });
        return h + '</table></div>';
    }

    function render() {
        bufferGroup.clearLayers();
        if (!last) return;
        // draw the larger buffer first so the smaller one sits on top
        last.buffers.slice().sort(function (a, b) { return b.cfg.meters - a.cfg.meters; }).forEach(function (b) {
            if (!enabled[b.cfg.id]) return;
            L.geoJSON(b.poly, {
                pane: 'pane_click_analysis', interactive: false,
                style: { color: b.cfg.color, weight: 2, fillColor: b.cfg.color, fillOpacity: b.cfg.fillOpacity }
            }).addTo(bufferGroup);
        });
    }

    // ---------------- LOCATION NAME ----------------
    // the district popups that used to show only the name are replaced by this combined popup
    if (typeof layer_npl_admin2_1 !== 'undefined') {
        layer_npl_admin2_1.eachLayer(function (l) { l.unbindPopup(); });
    }
    function locationName(lng, lat) {
        if (typeof json_npl_admin2_1 === 'undefined') return null;
        var pt = turf.point([lng, lat]), feats = json_npl_admin2_1.features;
        for (var i = 0; i < feats.length; i++) {
            try {
                if (turf.booleanPointInPolygon(pt, feats[i])) return feats[i].properties['adm2_name'] || null;
            } catch (err) {}
        }
        return null;
    }

    function clearAll() {
        last = null;
        bufferGroup.clearLayers();
        markerLayer.clearLayers();
    }
    // closing the popup removes the buffers and marker
    map.on('popupclose', function (e) {
        if (e.popup && e.popup._isClickAnalysis) clearAll();
    });

    map.on('click', function (e) {
        last = analyse(e.latlng);
        last.name = locationName(e.latlng.lng, e.latlng.lat);
        var popup = L.popup({ className: 'ca-leaflet-popup', maxWidth: 300 }).setLatLng(e.latlng).setContent(popupHtml(last));
        popup._isClickAnalysis = true;
        popup.openOn(map); // closes the previous popup (which clears) before we draw the new result
        markerLayer.clearLayers();
        L.circleMarker(e.latlng, { pane: 'pane_click_analysis', radius: 4, color: '#000', weight: 1, fillColor: '#fff', fillOpacity: 1, interactive: false }).addTo(markerLayer);
        render();
    });

    // ---------------- STYLES ----------------
    var css = document.createElement('style');
    css.textContent =
        '.ca-name{font-size:14px;font-weight:bold}' +
        '.ca-sub{color:#777;font-size:11px;margin:2px 0 4px;border-top:1px solid #ddd;padding-top:3px}' +
        '.ca-popup table{border-collapse:collapse;margin-top:4px}' +
        '.ca-popup td{padding:2px 6px 2px 0;vertical-align:top}' +
        '.ca-popup .ca-dms{color:#555;font-size:11px}';
    document.head.appendChild(css);
})();
