/* Minimal QR Code encoder: byte mode, error correction M, versions 1-10 (up to 213 bytes). */
(function (root) {
  // Per version: [ecPerBlock, blocks1, data1, blocks2, data2]
  var BLOCKS = [null,
    [10, 1, 16, 0, 0], [16, 1, 28, 0, 0], [26, 1, 44, 0, 0], [18, 2, 32, 0, 0], [24, 2, 43, 0, 0],
    [16, 4, 27, 0, 0], [18, 4, 31, 0, 0], [22, 2, 38, 2, 39], [22, 3, 36, 2, 37], [26, 4, 43, 1, 44]];
  var ALIGN = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];

  var EXP = [], LOG = [];
  for (var i = 0, x = 1; i < 255; i++) {
    EXP[i] = x; LOG[x] = i;
    x <<= 1; if (x & 256) x ^= 0x11d;
  }
  function mul(a, b) { return a && b ? EXP[(LOG[a] + LOG[b]) % 255] : 0; }

  function ecBytes(data, len) {
    var gen = [1];
    for (var i = 0; i < len; i++) {
      var next = gen.concat(0);
      for (var j = 0; j < gen.length; j++) next[j + 1] ^= mul(gen[j], EXP[i]);
      gen = next;
    }
    var rem = data.concat(new Array(len).fill(0));
    for (var k = 0; k < data.length; k++) {
      var f = rem[k];
      if (f) for (var m = 0; m < gen.length; m++) rem[k + m] ^= mul(gen[m], f);
    }
    return rem.slice(data.length);
  }

  function capacity(v) { var b = BLOCKS[v]; return b[1] * b[2] + b[3] * b[4]; }

  function codewords(bytes, v) {
    var bits = [];
    function put(value, n) { for (var i = n - 1; i >= 0; i--) bits.push((value >>> i) & 1); }
    put(4, 4);
    put(bytes.length, v < 10 ? 8 : 16);
    bytes.forEach(function (b) { put(b, 8); });
    var total = capacity(v) * 8;
    put(0, Math.min(4, total - bits.length));
    while (bits.length % 8) bits.push(0);
    var data = [];
    for (var i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(''), 2));
    for (var p = 0; data.length < capacity(v); p++) data.push(p % 2 ? 0x11 : 0xec);

    var cfg = BLOCKS[v], blocks = [], ecs = [], at = 0;
    for (var n = 0; n < cfg[1] + cfg[3]; n++) {
      var size = n < cfg[1] ? cfg[2] : cfg[4];
      var block = data.slice(at, at + size);
      at += size;
      blocks.push(block);
      ecs.push(ecBytes(block, cfg[0]));
    }
    var result = [], longest = Math.max(cfg[2], cfg[4]);
    for (var c = 0; c < longest; c++) blocks.forEach(function (b) { if (c < b.length) result.push(b[c]); });
    for (var e = 0; e < cfg[0]; e++) ecs.forEach(function (b) { result.push(b[e]); });
    return result;
  }

  function bch(value, poly, shift) {
    var d = value << shift;
    var top = 31 - Math.clz32(poly);
    while (d && 31 - Math.clz32(d) >= top) d ^= poly << (31 - Math.clz32(d) - top);
    return (value << shift) | d;
  }

  var MASKS = [
    function (r, c) { return (r + c) % 2 === 0; },
    function (r) { return r % 2 === 0; },
    function (r, c) { return c % 3 === 0; },
    function (r, c) { return (r + c) % 3 === 0; },
    function (r, c) { return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0; },
    function (r, c) { return (r * c) % 2 + (r * c) % 3 === 0; },
    function (r, c) { return ((r * c) % 2 + (r * c) % 3) % 2 === 0; },
    function (r, c) { return ((r + c) % 2 + (r * c) % 3) % 2 === 0; }
  ];

  function build(words, v, mask) {
    var size = v * 4 + 17;
    var m = [], fixed = [];
    for (var i = 0; i < size; i++) { m.push(new Array(size).fill(0)); fixed.push(new Array(size).fill(false)); }
    function set(r, c, dark) { m[r][c] = dark ? 1 : 0; fixed[r][c] = true; }

    function finder(r, c) {
      for (var y = -1; y <= 7; y++) for (var x = -1; x <= 7; x++) {
        if (r + y < 0 || r + y >= size || c + x < 0 || c + x >= size) continue;
        var ring = Math.max(Math.abs(y - 3), Math.abs(x - 3));
        set(r + y, c + x, ring !== 2 && ring !== 4);
      }
    }
    finder(0, 0); finder(0, size - 7); finder(size - 7, 0);

    for (var t = 8; t < size - 8; t++) { set(6, t, t % 2 === 0); set(t, 6, t % 2 === 0); }

    ALIGN[v].forEach(function (r) {
      ALIGN[v].forEach(function (c) {
        if (fixed[r][c] && !((r === 6 && c !== 6) || (c === 6 && r !== 6))) return;
        if ((r === 6 && c === 6) || (r === 6 && c === size - 7) || (r === size - 7 && c === 6)) return;
        for (var y = -2; y <= 2; y++) for (var x = -2; x <= 2; x++) set(r + y, c + x, Math.max(Math.abs(y), Math.abs(x)) !== 1);
      });
    });

    // Format information (level M = 00) and the fixed dark module.
    var fmt = bch(mask, 0x537, 10) ^ 0x5412;
    for (var f = 0; f < 15; f++) {
      var bit = (fmt >>> f) & 1;
      if (f < 6) set(f, 8, bit); else if (f < 8) set(f + 1, 8, bit); else set(size - 15 + f, 8, bit);
      if (f < 8) set(8, size - 1 - f, bit); else if (f < 9) set(8, 15 - f, bit); else set(8, 14 - f, bit);
    }
    set(size - 8, 8, 1);

    if (v >= 7) {
      var ver = bch(v, 0x1f25, 12);
      for (var k = 0; k < 18; k++) {
        var vb = (ver >>> k) & 1, a = Math.floor(k / 3), b = size - 11 + (k % 3);
        set(a, b, vb); set(b, a, vb);
      }
    }

    var index = 0, up = true;
    for (var col = size - 1; col > 0; col -= 2) {
      if (col === 6) col--;
      for (var step = 0; step < size; step++) {
        var row = up ? size - 1 - step : step;
        for (var side = 0; side < 2; side++) {
          var cc = col - side;
          if (fixed[row][cc]) continue;
          var d = index < words.length * 8 ? (words[index >> 3] >>> (7 - (index & 7))) & 1 : 0;
          index++;
          m[row][cc] = d ^ (MASKS[mask](row, cc) ? 1 : 0);
        }
      }
      up = !up;
    }
    return m;
  }

  function penalty(m) {
    var n = m.length, score = 0, dark = 0;
    for (var pass = 0; pass < 2; pass++) {
      for (var r = 0; r < n; r++) {
        var line = '';
        for (var c = 0; c < n; c++) line += pass ? m[c][r] : m[r][c];
        (line.match(/0{5,}|1{5,}/g) || []).forEach(function (run) { score += run.length - 2; });
        for (var i = 0; i + 11 <= n; i++) {
          var part = line.substr(i, 11);
          if (part === '10111010000' || part === '00001011101') score += 40;
        }
      }
    }
    for (var y = 0; y < n; y++) for (var x = 0; x < n; x++) {
      dark += m[y][x];
      if (y < n - 1 && x < n - 1) {
        var s = m[y][x] + m[y + 1][x] + m[y][x + 1] + m[y + 1][x + 1];
        if (s === 0 || s === 4) score += 3;
      }
    }
    return score + Math.floor(Math.abs(dark * 20 / (n * n) - 10)) * 10;
  }

  function matrix(text, forceMask) {
    var bytes = Array.from(new TextEncoder().encode(text));
    var v = 1;
    while (v <= 10 && bytes.length + (v < 10 ? 2 : 3) > capacity(v)) v++;
    if (v > 10) throw new Error('QR: text too long');
    var words = codewords(bytes, v);
    if (forceMask !== undefined) return build(words, v, forceMask);
    var best = null, bestScore = Infinity;
    for (var mask = 0; mask < 8; mask++) {
      var m = build(words, v, mask), s = penalty(m);
      if (s < bestScore) { best = m; bestScore = s; }
    }
    return best;
  }

  function svg(text) {
    var m = matrix(text), n = m.length, d = '';
    for (var r = 0; r < n; r++) for (var c = 0; c < n; c++) if (m[r][c]) d += 'M' + (c + 4) + ' ' + (r + 4) + 'h1v1h-1z';
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + (n + 8) + ' ' + (n + 8) +
      '" shape-rendering="crispEdges" role="img" aria-label="QR"><rect width="100%" height="100%" fill="#fff"/><path fill="#000" d="' + d + '"/></svg>';
  }

  root.QR = { svg: svg, matrix: matrix };
})(typeof window !== 'undefined' ? window : globalThis);
