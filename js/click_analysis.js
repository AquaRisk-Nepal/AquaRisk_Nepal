/* ------------------------------------------------------------------
 * Click analysis: coordinates popup + Turf.js 30 m / 100 m buffers + building count + slope + clay
 * + side drawer (source type, approximate depth, wellhead condition)
 * + Copy / Share Result button
 * Requires: leaflet.js, turf.min.js, data/kath_centroids_16.js,
 *           data/kathmandu_slope_grid.js, data/kathmandu_clay_grid.js
 * Uses the global `map` created in index.html.
 * ------------------------------------------------------------------ */
(function () {
    // ---------------- CONFIG ----------------
    var CONFIG = {
        buildingsVar: 'json_kath_centroids_16',
        buffers: [
            { id: 'b30',  meters: 30,  label: '30 m buffer',  classes: [
                [1, 'rgba(6,81,6,0.5)'], [3, 'rgba(152,236,66,0.5)'], [7, 'rgba(255,236,23,0.5)'],
                [15, 'rgba(231,113,72,0.5)'], [Infinity, 'rgba(255,23,31,0.5)'] ] },
            { id: 'b100', meters: 100, label: '100 m buffer', classes: [
                [5, 'rgba(6,81,6,0.5)'], [20, 'rgba(152,236,66,0.5)'], [40, 'rgba(255,236,23,0.5)'],
                [75, 'rgba(255,158,23,0.5)'], [Infinity, 'rgba(255,23,31,0.5)'] ] }
        ],
        outlineColor: 'rgba(35,35,35,0.5)',
        slopeMinDeg: 0,
        slopeMaxDeg: 90,
        slopeClasses: [[5, 'Flat / gentle'], [15, 'Moderate'], [30, 'Steep'], [45, 'Very steep'], [91, 'Extreme']],
        clayMin: 0,
        clayMax: 100,
        clayUnit: '%',
        clayClasses: [[20, 'Low'], [40, 'Moderate'], [101, 'High']],
        // ---- Field-test drawer options ----
        sourceTypes: ['Dug well', 'Shallow tube well', 'Stone spout', 'Deep borehole'],
        depthOptions: ['< 30 m', '30\u201360 m', '> 60 m', 'Unknown'],
        conditionOptions: ['Sealed apron', 'Unsealed / ponding']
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

    // ---------------- CLAY GRID ----------------
    var clayGrid = null;
    if (typeof CLAY_GRID !== 'undefined') {
        var cbin = atob(CLAY_GRID.data);
        var cvals = new Uint8Array(cbin.length);
        for (var k = 0; k < cbin.length; k++) cvals[k] = cbin.charCodeAt(k);
        clayGrid = { w: CLAY_GRID.width, h: CLAY_GRID.height, x0: CLAY_GRID.originX, y0: CLAY_GRID.originY,
                     dx: CLAY_GRID.pixelW, dy: CLAY_GRID.pixelH, nodata: CLAY_GRID.nodata, v: cvals };
    } else {
        console.warn('CLAY_GRID not loaded: clay will be unavailable.');
    }

    var R = 6378137;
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

    function slopeAtPoint(lng, lat) {
        if (!grid) return null;
        var m = toMerc(lng, lat);
        var col = Math.floor((m[0] - grid.x0) / grid.dx);
        var row = Math.floor((m[1] - grid.y0) / grid.dy);
        var v = pixelAt(col, row);
        return v === null ? null : { raw: v, deg: toDeg(v) };
    }

    function clayAtPoint(lng, lat) {
        if (!clayGrid) return null;
        var m = toMerc(lng, lat);
        var col = Math.floor((m[0] - clayGrid.x0) / clayGrid.dx);
        var row = Math.floor((m[1] - clayGrid.y0) / clayGrid.dy);
        if (col < 0 || row < 0 || col >= clayGrid.w || row >= clayGrid.h) return null;
        var v = clayGrid.v[row * clayGrid.w + col];
        if (v === clayGrid.nodata) return null;
        var val = CONFIG.clayMin + (v - 1) / 254 * (CONFIG.clayMax - CONFIG.clayMin);
        var label = CONFIG.clayClasses[CONFIG.clayClasses.length - 1][1];
        for (var i = 0; i < CONFIG.clayClasses.length; i++) {
            if (val < CONFIG.clayClasses[i][0]) { label = CONFIG.clayClasses[i][1]; break; }
        }
        return { raw: v, val: val, label: label };
    }

    function slopeInPolygon(poly) {
        if (!grid) return null;
        var bb = turf.bbox(poly);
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

    // ---------------- BUILDINGS ----------------
    function countBuildings(poly) {
        var data = window[CONFIG.buildingsVar];
        if (!data || !data.features) return null;
        var bb = turf.bbox(poly), n = 0;
        for (var i = 0; i < data.features.length; i++) {
            var g = data.features[i].geometry;
            if (!g || g.type !== 'Point') continue;
            var x = g.coordinates[0], y = g.coordinates[1];
            if (x < bb[0] || x > bb[2] || y < bb[1] || y > bb[3]) continue;
            if (turf.booleanPointInPolygon(g.coordinates, poly)) n++;
        }
        return n;
    }
    function buildingClass(cfg, n) {
        if (n === null) return null;
        for (var i = 0; i < cfg.classes.length; i++) {
            if (n <= cfg.classes[i][0]) {
                var lo = i === 0 ? 0 : cfg.classes[i - 1][0] + 1, hi = cfg.classes[i][0];
                var txt = hi === Infinity ? lo + '+' : (lo === hi ? String(lo) : (i === 0 ? '\u2264 ' + hi : lo + ' \u2013 ' + hi));
                return { color: cfg.classes[i][1], range: txt };
            }
        }
        return null;
    }
    if (typeof window[CONFIG.buildingsVar] === 'undefined') console.warn('Building centroids not loaded: building counts will be unavailable.');

    // ---------------- MAP LAYERS ----------------
    map.createPane('pane_click_analysis');
    map.getPane('pane_click_analysis').style.zIndex = 620;
    var bufferGroup = L.layerGroup().addTo(map);
    var markerLayer = L.layerGroup().addTo(map);
    var enabled = {};
    CONFIG.buffers.forEach(function (b) { enabled[b.id] = true; });
    var last = null;

    function dms(v, pos, neg) {
        var h = v >= 0 ? pos : neg; v = Math.abs(v);
        var d = Math.floor(v), m = Math.floor((v - d) * 60), s = ((v - d) * 60 - m) * 60;
        return d + '\u00b0 ' + m + '\u2032 ' + s.toFixed(1) + '\u2033 ' + h;
    }
    function fmtDeg(x) { return x.toFixed(1) + '\u00b0'; }

    function analyse(latlng) {
        var lng = latlng.lng, lat = latlng.lat;
        var pt = turf.point([lng, lat]);
        var res = { lat: lat, lng: lng, point: slopeAtPoint(lng, lat), clay: clayAtPoint(lng, lat), buffers: [] };
        CONFIG.buffers.forEach(function (cfg) {
            var poly = turf.buffer(pt, cfg.meters, { units: 'meters', steps: 64 });
            var n = countBuildings(poly);
            res.buffers.push({ cfg: cfg, poly: poly, slope: slopeInPolygon(poly), buildings: n, cls: buildingClass(cfg, n) });
        });
        return res;
    }

    // ---------------- FIELD-TEST DRAWER STATE ----------------
    var drawerState = { sourceType: '', depth: '', condition: '' };
    function resetDrawerState() {
        drawerState = { sourceType: '', depth: '', condition: '' };
    }

    function optionsHtml(list, selected) {
        var h = '<option value="">\u2014 select \u2014</option>';
        list.forEach(function (o) {
            h += '<option value="' + o + '"' + (o === selected ? ' selected' : '') + '>' + o + '</option>';
        });
        return h;
    }

    // ---------------- POPUP HTML ----------------
    function popupHtml(res) {
        var h = '<div class="ca-popup">' +
            '<div class="ca-main">' +
            '<div class="ca-name">' + (res.name ? res.name : 'Unnamed location') + '</div>' +
            '<div class="ca-sub">Click analysis</div><table>' +
            '<tr><td>Latitude</td><td>' + res.lat.toFixed(6) + '</td></tr>' +
            '<tr><td>Longitude</td><td>' + res.lng.toFixed(6) + '</td></tr>';
            // '<tr><td colspan="2" class="ca-dms">' + dms(res.lat, 'N', 'S') + ', ' + dms(res.lng, 'E', 'W') + '</td></tr>';
        h += '<tr><td colspan="2"><strong>Buildings</strong></td></tr>';
        res.buffers.forEach(function (b) {
            h += '<tr><td>' + b.cfg.label + '</td><td>' + (b.buildings === null
                ? '<em>no data</em>'
                : '<span class="ca-sw" style="background:' + b.cls.color + '"></span><strong>' + b.buildings + '</strong> building' + (b.buildings === 1 ? '' : 's') );
                //   '<br><small>class ' + b.cls.range + '</small>') + '</td></tr>';
        });
        h += '<tr><td colspan="2"><strong>Slope</strong></td></tr>';
        if (res.point) {
            h += '<tr><td>At point</td><td>~' + fmtDeg(res.point.deg) + ' (' + slopeClass(res.point.deg) + ')<br><small>grey index ' + res.point.raw + '/255</small></td></tr>';
        } else {
            h += '<tr><td colspan="2"><em>No slope data here (outside the slope raster).</em></td></tr>';
        }
        // res.buffers.forEach(function (b) {
        //     var s = b.slope;
        //     h += '<tr><td>' + b.cfg.label + '</td><td>' + (s
        //         ? 'mean ~' + fmtDeg(s.meanDeg) + '<br><small>range ' + fmtDeg(s.minDeg) + ' \u2013 ' + fmtDeg(s.maxDeg) + ', ' + s.n + ' px</small>'
        //         : '<em>no data</em>') + '</td></tr>';
        // });
        h += '<tr><td colspan="2"><strong>Clay content</strong></td></tr>';
        if (res.clay) {
            h += '<tr><td>At point</td><td>~' + res.clay.val.toFixed(1) + ' ' + CONFIG.clayUnit + ' (' + res.clay.label + ')<br><small>grey index ' + res.clay.raw + '/255</small></td></tr>';
        } else {
            h += '<tr><td colspan="2"><em>No clay data at this location.</em></td></tr>';
        }
        h += '</table></div>';

        // ---- side drawer: field-test attributes ----
        h += '<div class="ca-drawer">' +
            '<div class="ca-drawer-title">Field Test</div>' +
            '<label class="ca-field"><span>Source Type</span>' +
            '<select id="ca-sourceType">' + optionsHtml(CONFIG.sourceTypes, drawerState.sourceType) + '</select></label>' +
            '<label class="ca-field"><span>Approx. Depth</span>' +
            '<select id="ca-depth">' + optionsHtml(CONFIG.depthOptions, drawerState.depth) + '</select></label>' +
            '<label class="ca-field"><span>Wellhead Condition</span>' +
            '<select id="ca-condition">' + optionsHtml(CONFIG.conditionOptions, drawerState.condition) + '</select></label>' +
            '</div>';

        // ---- footer: Copy / Share Result ----
        h += '<div class="ca-actions">' +
            '<button id="ca-copy-btn" class="ca-btn" type="button">\u2398 Copy / Share Result</button>' +
            '</div>' +
            '</div>'; // .ca-popup
        return h;
    }

    // ---------------- RESULT TEXT FOR COPY/SHARE ----------------
    function resultText(res) {
        var lines = [];
        lines.push('Location: ' + (res.name ? res.name : 'Unnamed location'));
        lines.push('Lat/Lng: ' + res.lat.toFixed(6) + ', ' + res.lng.toFixed(6));
        lines.push('DMS: ' + dms(res.lat, 'N', 'S') + ', ' + dms(res.lng, 'E', 'W'));
        lines.push('');
        lines.push('Buildings:');
        res.buffers.forEach(function (b) {
            lines.push('  ' + b.cfg.label + ': ' + (b.buildings === null ? 'no data'
                : b.buildings + ' buildings (class ' + b.cls.range + ')'));
        });
        lines.push('Slope:');
        lines.push('  At point: ' + (res.point
            ? '~' + fmtDeg(res.point.deg) + ' (' + slopeClass(res.point.deg) + ')'
            : 'no data'));
        res.buffers.forEach(function (b) {
            var s = b.slope;
            lines.push('  ' + b.cfg.label + ': ' + (s
                ? 'mean ~' + fmtDeg(s.meanDeg) + ' (range ' + fmtDeg(s.minDeg) + ' - ' + fmtDeg(s.maxDeg) + ', ' + s.n + ' px)'
                : 'no data'));
        });
        lines.push('Clay:');
        lines.push('  At point: ' + (res.clay
            ? '~' + res.clay.val.toFixed(1) + ' ' + CONFIG.clayUnit + ' (' + res.clay.label + ')'
            : 'no data'));
        lines.push('');
        lines.push('Field test:');
        lines.push('  Source Type: ' + (drawerState.sourceType || '(not set)'));
        lines.push('  Approx. Depth: ' + (drawerState.depth || '(not set)'));
        lines.push('  Wellhead Condition: ' + (drawerState.condition || '(not set)'));
        return lines.join('\n');
    }

    function copyResult(res) {
        var text = resultText(res);
        function fallbackCopy() {
            var ta = document.createElement('textarea');
            ta.value = text;
            ta.setAttribute('readonly', '');
            ta.style.position = 'fixed';
            ta.style.opacity = '0';
            document.body.appendChild(ta);
            ta.select();
            try { document.execCommand('copy'); } catch (e) {}
            document.body.removeChild(ta);
        }
        function toast(msg) {
            var t = document.createElement('div');
            t.className = 'ca-toast';
            t.textContent = msg;
            document.body.appendChild(t);
            setTimeout(function () { t.classList.add('show'); }, 10);
            setTimeout(function () {
                t.classList.remove('show');
                setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 250);
            }, 1800);
        }
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(function () {
                toast('Result copied to clipboard');
            }, function () {
                fallbackCopy();
                toast('Result copied to clipboard');
            });
        } else {
            fallbackCopy();
            toast('Result copied to clipboard');
        }
    }

    // ---------------- BIND DRAWER EVENTS AFTER POPUP OPENS ----------------
    function bindDrawer(popupEl, res) {
        if (!popupEl) return;
        var sEl = popupEl.querySelector('#ca-sourceType');
        var dEl = popupEl.querySelector('#ca-depth');
        var cEl = popupEl.querySelector('#ca-condition');
        if (sEl) sEl.addEventListener('change', function () { drawerState.sourceType = sEl.value; });
        if (dEl) dEl.addEventListener('change', function () { drawerState.depth = dEl.value; });
        if (cEl) cEl.addEventListener('change', function () { drawerState.condition = cEl.value; });
        var btn = popupEl.querySelector('#ca-copy-btn');
        if (btn) btn.addEventListener('click', function () { copyResult(res); });
    }

    function render() {
        bufferGroup.clearLayers();
        if (!last) return;
        last.buffers.slice().sort(function (a, b) { return b.cfg.meters - a.cfg.meters; }).forEach(function (b) {
            if (!enabled[b.cfg.id]) return;
            L.geoJSON(b.poly, {
                pane: 'pane_click_analysis', interactive: false,
                style: { color: CONFIG.outlineColor, opacity: 1, weight: 1, fill: true, fillOpacity: 1,
                         fillColor: b.cls ? b.cls.color : 'rgba(150,150,150,0.4)' }
            }).addTo(bufferGroup);
        });
    }

    // ---------------- LOCATION NAME ----------------
    var NAME_DATA = ['json_Kathmandu_7', 'json_npl_admin2_5'];
    var REPLACED_POPUP_LAYERS = ['layer_Kathmandu_7'];
    var OWN_POPUP_LAYERS = ['layer_hf__8', 'layer_kath_sch_9', 'layer_top_100m_buffers_2_10', 'layer_top_30m_buffers_2_11',
        'layer_kath_top_wells_12', 'layer_mWater_100m_buffers_2_13', 'layer_mWater_30m_buffers_2_14',
        'layer_mWater_wells__15', 'layer_kath_centroids_16'];

    REPLACED_POPUP_LAYERS.forEach(function (n) {
        var l = window[n];
        if (l && l.eachLayer) l.eachLayer(function (x) { x.unbindPopup(); });
    });
    OWN_POPUP_LAYERS.forEach(function (n) {
        var l = window[n];
        if (l && l.eachLayer) l.eachLayer(function (x) { x.options.bubblingMouseEvents = false; });
    });

    function locationName(lng, lat) {
        var pt = turf.point([lng, lat]);
        for (var d = 0; d < NAME_DATA.length; d++) {
            var data = window[NAME_DATA[d]];
            if (!data || !data.features) continue;
            for (var i = 0; i < data.features.length; i++) {
                try {
                    if (turf.booleanPointInPolygon(pt, data.features[i])) {
                        var nm = data.features[i].properties['adm2_name'];
                        if (nm) return nm;
                    }
                } catch (err) {}
            }
        }
        return null;
    }

    function clearAll() {
        last = null;
        bufferGroup.clearLayers();
        markerLayer.clearLayers();
        resetDrawerState();
    }
    map.on('popupclose', function (e) {
        if (e.popup && e.popup._isClickAnalysis) clearAll();
    });

    map.on('click', function (e) {
        resetDrawerState();
        last = analyse(e.latlng);
        last.name = locationName(e.latlng.lng, e.latlng.lat);
        var popup = L.popup({ className: 'ca-leaflet-popup', maxWidth: 460 })
            .setLatLng(e.latlng).setContent(popupHtml(last));
        popup._isClickAnalysis = true;
        popup.on('add', function () {
            setTimeout(function () {
                bindDrawer(popup.getElement(), last);
            }, 0);
        });
        popup.openOn(map);
        markerLayer.clearLayers();
        L.circleMarker(e.latlng, { pane: 'pane_click_analysis', radius: 4, color: '#000', weight: 1, fillColor: '#fff', fillOpacity: 1, interactive: false }).addTo(markerLayer);
        render();
    });

    // ---------------- STYLES ----------------
    var css = document.createElement('style');
    css.textContent =
        '.ca-leaflet-popup .leaflet-popup-content{margin:8px 10px;min-width:0}' +
        '.ca-popup{display:flex;flex-direction:row;flex-wrap:wrap;gap:12px;align-items:flex-start;font-family:sans-serif;font-size:12px}' +
        '.ca-main{min-width:0}' +
        '.ca-name{font-size:14px;font-weight:bold}' +
        '.ca-sub{color:#777;font-size:11px;margin:2px 0 4px;border-top:1px solid #ddd;padding-top:3px}' +
        '.ca-popup table{border-collapse:collapse;margin-top:4px}' +
        '.ca-popup td{padding:2px 6px 2px 0;vertical-align:top}' +
        '.ca-popup .ca-dms{color:#555;font-size:11px}' +
        '.ca-popup .ca-sw{display:inline-block;width:11px;height:11px;border:1px solid rgba(35,35,35,.6);margin-right:5px;vertical-align:-1px}' +
        '.ca-drawer{border-left:1px solid #ddd;padding-left:10px;min-width:170px;display:flex;flex-direction:column;gap:6px}' +
        '.ca-drawer-title{font-weight:bold;font-size:13px;margin-bottom:2px;color:#333}' +
        '.ca-field{display:flex;flex-direction:column;gap:2px;font-size:11px;color:#444}' +
        '.ca-field > span{font-weight:600;color:#333}' +
        '.ca-field select{width:100%;padding:3px 4px;border:1px solid #bbb;border-radius:3px;background:#fff;font-size:12px}' +
        '.ca-actions{display:flex;flex-direction:row;gap:8px;margin-top:8px;padding-top:8px;border-top:1px solid #ddd;flex-basis:100%;order:99}' +
        '.ca-btn{cursor:pointer;padding:5px 10px;border:1px solid #2e7d32;background:#e8f5e9;color:#1b5e20;border-radius:4px;font-size:12px;font-weight:600}' +
        '.ca-btn:hover{background:#d4edda}' +
        '.ca-toast{position:fixed;left:50%;bottom:30px;transform:translateX(-50%) translateY(20px);background:#323232;color:#fff;' +
        'padding:8px 14px;border-radius:4px;font-size:12px;z-index:10000;opacity:0;transition:opacity .2s,transform .2s;pointer-events:none}' +
        '.ca-toast.show{opacity:1;transform:translateX(-50%) translateY(0)}';
    document.head.appendChild(css);
})();