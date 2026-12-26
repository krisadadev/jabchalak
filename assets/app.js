(function () {
  'use strict';
  var app = document.getElementById('app');
  var SITE = 'จับฉลากของขวัญ';
  // Set only in the single-file build (tools/build-single.js): no server, so no phone registration.
  var LOCAL = window.JC_LOCAL;
  var HOME = LOCAL ? location.pathname.split('/').pop() : './';
  function asset(name) { return window.JC_ASSETS ? window.JC_ASSETS[name] : 'assets/' + name + '?v=29'; }
  var reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------- state ---------- */
  // Each room is one event on the server (it owns the list of people). This browser keeps the draw result.
  // people: {id, name, gift}; picks: [{by, got}] ids, in draw order; first: id of the first drawer
  var params = new URLSearchParams(location.search);
  var store = {
    get: function (k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } },
    set: function (k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } },
    del: function (k) { try { localStorage.removeItem(k); } catch (e) { /* ignore */ } }
  };
  function blank() { return { code: '', key: '', name: '', people: [], first: null, picks: [], started: false }; }
  function rooms() { return store.get('jabchalak_rooms') || []; }
  function loadRoom(code) {
    var s = store.get('jabchalak_room_' + code);
    return s && s.key && Array.isArray(s.people) && Array.isArray(s.picks) ? s : null;
  }
  function addRoom(room) {
    store.set('jabchalak_room_' + room.code, room);
    store.set('jabchalak_rooms', [room.code].concat(rooms().filter(function (c) { return c !== room.code; })));
  }
  function forgetRoom(code) {
    store.del('jabchalak_room_' + code);
    store.set('jabchalak_rooms', rooms().filter(function (c) { return c !== code; }));
  }
  var state = blank();
  var rolling = false, muted = false;
  var base = '', syncTimer = null, onSync = null;

  function save() {
    if (state.code && !store.set('jabchalak_room_' + state.code, state)) toast('เบราว์เซอร์นี้บันทึกข้อมูลไม่ได้ อย่าปิดหรือรีเฟรชหน้า');
  }
  function person(id) { return state.people.find(function (p) { return p.id === id; }); }
  function finished() { return state.started && state.people.length > 1 && state.picks.length === state.people.length; }
  function current() {
    if (!state.picks.length) return state.first;
    return state.picks[state.picks.length - 1].got;
  }
  // Gifts that the current drawer may draw. The first drawer's gift is kept until last,
  // so the chain can never close early or leave someone with their own gift.
  function pool() {
    var taken = new Set(state.picks.map(function (p) { return p.got; }));
    var left = state.people.filter(function (p) { return !taken.has(p.id) && p.id !== current() && p.id !== state.first; });
    return left.length ? left : [person(state.first)];
  }

  /* ---------- helpers ---------- */
  function el(tag, attrs) {
    var node = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      var v = attrs[k];
      if (v === null || v === undefined || v === false) return;
      if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), v);
      else if (k === 'class') node.className = v;
      else node.setAttribute(k, v === true ? '' : v);
    });
    Array.prototype.slice.call(arguments, 2).forEach(function add(c) {
      if (Array.isArray(c)) c.forEach(add);
      else if (c !== null && c !== undefined && c !== false) node.append(c);
    });
    return node;
  }
  function randomInt(n) {
    var buf = new Uint32Array(1), limit = Math.floor(4294967296 / n) * n;
    do { crypto.getRandomValues(buf); } while (buf[0] >= limit);
    return buf[0] % n;
  }
  function toast(message) {
    var t = el('div', { class: 'toast', role: 'status' }, message);
    document.body.append(t);
    setTimeout(function () { t.remove(); }, 3200);
  }

  /* ---------- server ---------- */
  function api(action, data) {
    if (LOCAL) return LOCAL(action, data);
    return fetch('api.php', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Jabchalak': '1' },
      body: JSON.stringify(Object.assign({ action: action }, data))
    }).then(function (r) {
      return r.json().catch(function () { throw new Error('เซิร์ฟเวอร์ตอบผิดรูปแบบ (ต้องมี PHP)'); }).then(function (j) {
        if (!j.ok) { var e = new Error(j.error); e.status = r.status; throw e; }
        return j;
      });
    });
  }
  function fail(e) { toast(e.message || 'ติดต่อเซิร์ฟเวอร์ไม่ได้'); }
  function hostApi(action, data) { return api(action, Object.assign({ code: state.code, key: state.key }, data)); }
  function sync() {
    return hostApi('list').then(function (r) {
      base = r.base;
      state.people = r.people;
      save();
      if (onSync) onSync();
    }).catch(function (e) {
      if (e.status === 404 && !state.picks.length && state.first === null) { forgetRoom(state.code); location.href = HOME; }
      throw e;
    });
  }
  function watch(update) {
    onSync = update;
    clearTimeout(syncTimer);
    var warned = false;
    (function tick() {
      clearTimeout(syncTimer);
      var run = rolling ? Promise.resolve() : sync().then(function () { warned = false; }, function (e) { if (!warned) fail(e); warned = true; });
      run.then(function () { clearTimeout(syncTimer); syncTimer = setTimeout(tick, 2000); });
    })();
  }

  /* ---------- sound ---------- */
  var audio = null, sound = null;
  // Browsers only allow sound after a tap, so this is called from the taps that need it.
  function play(name, a, b, c) {
    if (muted && !sound) return;
    try {
      if (!sound) {
        audio = new (window.AudioContext || window.webkitAudioContext)();
        sound = Sound(audio);
      }
      if (audio.state === 'suspended') audio.resume();
      if (name) return sound[name](a, b, c);
    } catch (e) { /* audio not available */ }
  }
  function beep(freq, at, length, volume) { play('bar', freq, at, volume * 1.5); }

  /* ---------- snow and confetti ---------- */
  var sky = document.getElementById('sky'), ctx = sky.getContext('2d'), flakes = [], bits = [];
  function resize() {
    sky.width = innerWidth; sky.height = innerHeight;
    flakes = Array.from({ length: 0 }, function () {
      return { x: Math.random() * innerWidth, y: Math.random() * innerHeight, r: Math.random() * 2.2 + 0.8, p: Math.random() * 6 };
    });
    if (reducedMotion) paint(0);
  }
  function paint(t) {
    ctx.clearRect(0, 0, sky.width, sky.height);
    flakes.forEach(function (s, i) {
      ctx.fillStyle = ['#f78f7a', '#8ea2f7', '#ffd585', '#c9b5f5', '#7fd0c4'][i % 5];
      if (!reducedMotion) {
        s.y += 0.25 + s.r * 0.25; s.x += Math.sin(t / 1400 + s.p) * 0.3;
        if (s.y > sky.height + 4) { s.y = -4; s.x = Math.random() * sky.width; }
      }
      ctx.globalAlpha = 0.45;
      ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, 7); ctx.fill();
    });
    bits = bits.filter(function (b) { return b.life-- > 0; });
    bits.forEach(function (b) {
      b.vy += 0.12; b.vx *= 0.985; b.x += b.vx; b.y += b.vy; b.a += b.spin;
      ctx.save(); ctx.translate(b.x, b.y); ctx.rotate(b.a);
      ctx.globalAlpha = Math.min(1, b.life / 30); ctx.fillStyle = b.c;
      if (b.round) { ctx.beginPath(); ctx.arc(0, 0, 5, 0, 7); ctx.fill(); } else ctx.fillRect(-4, -6, 8, 12);
      ctx.restore();
    });
    ctx.globalAlpha = 1;
    if (!reducedMotion) requestAnimationFrame(paint);
  }
  function burstAt(x, y, amount) {
    if (reducedMotion) return;
    var colors = ['#f78f7a', '#8ea2f7', '#ffd585', '#c9b5f5', '#7fd0c4'];
    for (var i = 0; i < amount; i++) {
      var angle = Math.random() * Math.PI * 2, speed = Math.random() * 9 + 2;
      bits.push({ x: x, y: y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 3, round: i % 3 === 0,
        a: 0, spin: Math.random() * 0.3 - 0.15, c: colors[i % colors.length], life: 80 + Math.random() * 60 });
    }
  }
  function burstFrom(node, amount) {
    var r = node.getBoundingClientRect();
    burstAt(r.left + r.width / 2, r.top + r.height * 0.4, amount);
  }
  function finale() {
    [0, 350, 700, 1100, 1500].forEach(function (wait, i) {
      setTimeout(function () { burstAt(innerWidth * [0.2, 0.7, 0.45, 0.85, 0.3][i], innerHeight * [0.3, 0.25, 0.4, 0.45, 0.5][i], 34); }, wait);
    });
    play('finale');
  }
  addEventListener('resize', resize);
  resize();
  requestAnimationFrame(paint);

  /* ---------- shared parts ---------- */
  function garland() {
    return '';
  }
  // Text that arrives letter by letter. A Thai consonant keeps its vowel and tone marks.
  function letters(text, colourful) {
    text = String(text);
    var parts = window.Intl && Intl.Segmenter
      ? Array.from(new Intl.Segmenter('th', { granularity: 'grapheme' }).segment(text), function (x) { return x.segment; })
      : text.match(/[\s\S][\u0E31\u0E33-\u0E3A\u0E47-\u0E4E]*/g) || [];
    if (reducedMotion && !colourful || parts.length > 24) return el('b', { class: 'letters' }, text);
    return el('b', { class: 'letters' }, el('span', { class: 'sr' }, text),
      el('span', { 'aria-hidden': 'true' }, parts.map(function (part, i) {
        var letter = el('i', { class: colourful ? 'c' + i % 5 : '' }, part === ' ' ? '\u00a0' : part);
        letter.style.animationDelay = i * 45 + 'ms';
        return letter;
      })));
  }
  function mark(text, tone) { return el('mark', { class: 'm' + tone }, text); }
  function replay(node, name) { node.classList.remove(name); void node.offsetWidth; node.classList.add(name); }
  function tag(gift) { return el('span', { class: 'tag t' + (gift % 5) }, gift); }
  function topBar() {
    return el('header', { class: 'top' },
      el('a', { class: 'brand', href: HOME }, SITE),
      el('span', { class: 'room-name' }, state.name || 'ห้อง ' + state.code));
  }

  /* ---------- home ---------- */
  function scene() {
    var art = el('div', { class: 'art', 'aria-hidden': 'true' }, el('img', { class: 'ground', src: asset('gift-shadow.webp'), alt: '' }));
    ['ring-a', 'ball-a', 'ring-b', 'ball-b', 'ball-a'].forEach(function (name, i) {
      art.append(el('img', { class: 'bit b' + i, src: asset(name + '.webp'), alt: '' }));
    });
    [0, 1, 2, 3].forEach(function (i) {
      var hop = el('span', {}, el('img', { src: asset('gift-' + i + '.webp'), alt: '' }));
      art.append(el('div', { class: 'g g' + i, onclick: function () {
        replay(hop, 'hop');
        burstFrom(hop, 16);
        beep([392, 494, 587, 740][i], 0, 0.25, 0.12); beep([392, 494, 587, 740][i] * 1.5, 0.09, 0.3, 0.1);
      } }, hop));
    });
    if (!reducedMotion && matchMedia('(hover: hover)').matches) addEventListener('pointermove', function (e) {
      art.style.setProperty('--x', (e.clientX / innerWidth * 2 - 1).toFixed(3));
      art.style.setProperty('--y', (e.clientY / innerHeight * 2 - 1).toFixed(3));
    }, { passive: true });
    return art;
  }
  function reveal(nodes) {
    if (!window.IntersectionObserver) return;
    var seen = new IntersectionObserver(function (list) {
      list.forEach(function (x) { if (x.isIntersecting) { x.target.classList.add('in'); seen.unobserve(x.target); } });
    }, { threshold: 0.15 });
    nodes.forEach(function (n, i) { n.classList.add('wait'); n.style.transitionDelay = i * 120 + 'ms'; seen.observe(n); });
  }
  function home() {
    var roomName = el('input', { maxlength: 40, placeholder: 'ชื่อห้อง เช่น ปีใหม่แผนกบัญชี', 'aria-label': 'ชื่อห้อง', autocomplete: 'off' });
    var button = el('button', { class: 'primary big' }, 'สร้างห้องจับของขวัญ');
    var code = el('input', { maxlength: 5, placeholder: 'รหัสห้อง', autocapitalize: 'characters', autocomplete: 'off', 'aria-label': 'รหัสห้อง' });
    var mine = rooms().map(loadRoom).filter(Boolean);
    function step(icon, title, text) {
      return el('li', {}, el('img', { src: asset('step-' + icon + '.webp'), alt: '', width: 420, height: 420, loading: 'lazy' }), el('h3', {}, icon + '. ' + title), el('p', {}, text));
    }
    document.body.className = 'home';
    app.replaceChildren(
      garland(),
      el('div', { class: 'hero' },
        el('div', { class: 'pitch' },
          el('p', { class: 'eyebrow' }, el('img', { src: asset('icon.png'), alt: '', width: 30, height: 30 }), 'จับของขวัญงานเลี้ยง ปาร์ตี้ปีใหม่'),
          el('h1', {}, letters('จับฉลาก'), letters('ของขวัญ', true)),
          el('p', { class: 'lead' }, 'สร้างห้อง ให้ทุกคน', LOCAL ? [mark('ใส่ชื่อ', 1), ' กับเบอร์ของขวัญ แล้ว'] : [mark('สแกน QR', 1), ' ลงทะเบียนของขวัญ แล้ว'], mark('จับต่อกันเป็นทอด ๆ', 0), ' ลุ้นสนุกไปด้วยกันบน', mark('จอเดียว', 2)),
          el('div', { class: 'start' }, el('form', { class: 'create', onsubmit: function (e) {
            e.preventDefault();
            button.disabled = true;
            api('create', { name: roomName.value }).then(function (r) {
              addRoom(Object.assign(blank(), { code: r.code, key: r.key, name: r.name }));
              location.href = '?r=' + r.code;
            }).catch(function (x) { button.disabled = false; fail(x); });
          } }, roomName, button),
          !LOCAL && el('form', { class: 'joinbar', onsubmit: function (e) {
            e.preventDefault();
            location.href = '?c=' + encodeURIComponent(code.value.trim().toUpperCase());
          } }, el('span', {}, 'มีรหัสห้องแล้ว?'), code, el('button', { class: 'gold' }, 'ไปลงทะเบียน')))),
        scene()),
      !mine.length ? '' : el('section', { class: 'my-rooms' },
        el('h2', {}, 'ห้องของฉัน'),
        el('ul', {}, mine.map(function (r) {
          return el('li', {}, el('a', { href: '?r=' + r.code },
            el('b', {}, r.name || 'ห้อง ' + r.code),
            el('small', {}, (LOCAL ? '' : 'รหัส ' + r.code + ' · ') + r.people.length + ' คน' + (r.picks.length ? ' · จับแล้ว ' + r.picks.length : ''))));
        }))),
      el('section', { class: 'how' },
        el('h2', {}, 'เล่นง่ายใน 3 ขั้น'),
        el('ol', {},
          step('1', 'สร้างห้อง', ['ตั้งชื่อห้อง แล้วเปิดขึ้น', el('b', { class: 'c1' }, 'จอใหญ่'), 'ในงาน']),
          step('2', 'ลงทะเบียน', [LOCAL ? 'ใส่ชื่อกับเบอร์ของขวัญ ' : 'สแกน QR ใส่ชื่อกับเบอร์ของขวัญ ', el('b', { class: 'c0' }, 'ชื่อและเบอร์ไม่ซ้ำกัน')]),
          step('3', 'จับต่อกัน', ['ใครจับได้ใคร รับของขวัญคนนั้น แล้ว', el('b', { class: 'c2' }, 'คนนั้นจับต่อ')]))));
    reveal(Array.prototype.slice.call(app.querySelectorAll('.how li')));
    // Unlist rooms the server no longer has. Their data stays in this browser, so ?r=CODE still shows drawn results.
    mine.forEach(function (r) {
      api('info', { code: r.code }).catch(function (x) {
        if (x.status !== 404) return;
        store.set('jabchalak_rooms', rooms().filter(function (c) { return c !== r.code; }));
        var link = app.querySelector('.my-rooms a[href="?r=' + r.code + '"]');
        if (!link) return;
        var list = link.closest('ul');
        link.parentNode.remove();
        if (!list.children.length) list.parentNode.remove();
      });
    });
  }

  /* ---------- step 1: register ---------- */
  function addPeople(people) {
    return hostApi('add', { people: people }).then(function (r) {
      return sync().then(function () { return r; });
    });
  }
  function register() {
    var name = el('input', { maxlength: 40, placeholder: 'ชื่อ เช่น นายกอไก่', autocomplete: 'off', 'aria-label': 'ชื่อ' });
    var gift = el('input', { maxlength: 4, class: 'gift-no', inputmode: 'numeric', placeholder: 'อัตโนมัติ', autocomplete: 'off', 'aria-label': 'เบอร์ของขวัญ' });
    var bulk = el('textarea', { rows: 4, placeholder: 'บรรทัดละ 1 ชื่อ ระบบจะใส่เบอร์ให้ตามลำดับ' });
    var qr = el('div', { class: 'qr' }), codeText = el('b', { class: 'code' }), link = el('p', { class: 'muted small url' }), warn = el('p', { class: 'warn', hidden: true });
    var count = el('h3'), list = el('ul', { class: 'people' }), few = el('p', { class: 'muted small' }, 'ต้องมีอย่างน้อย 2 คน');
    var start = el('button', { class: 'primary big', type: 'button', onclick: function () {
      state.started = true; save(); draw();
    } }, state.started ? 'กลับไปจับฉลาก' : 'เริ่มจับฉลาก');
    var joinUrl = '', listSig = null, known = null;

    function update() {
      var url = !LOCAL && state.code ? (base || location.href.split(/[?#]/)[0].replace(/\/(index\.html)?$/, '')) + '/?c=' + state.code : '';
      if (url && url !== joinUrl) {
        joinUrl = url;
        qr.innerHTML = QR.svg(url); // markup generated locally from the URL
        codeText.textContent = state.code;
        link.textContent = url;
        warn.hidden = !/^(localhost|127\.|\[::1\])/.test(new URL(url).host);
        warn.textContent = 'QR ยังชี้ไปที่ localhost มือถือจะเปิดไม่ได้ ให้ตั้งค่า base_url ใน config.php';
      }
      var sig = JSON.stringify(state.people);
      start.disabled = state.people.length < 2;
      few.hidden = !start.disabled;
      if (sig === listSig) return;
      count.replaceChildren('ลงทะเบียนแล้ว ', el('b', { class: 'total' }, state.people.length), ' คน');
      var before = known, arrivals = 0;
      known = new Set(state.people.map(function (p) { return p.id; }));
      listSig = sig;
      var involved = new Set([state.first]);
      state.picks.forEach(function (p) { involved.add(p.by); involved.add(p.got); });
      list.replaceChildren.apply(list, state.people.slice().reverse().map(function (p) {
        var fresh = before && !before.has(p.id);
        if (fresh) arrivals++;
        return el('li', { class: fresh ? 'fresh' : '' }, tag(p.gift), el('span', { class: 'name' }, p.name),
          !(state.started && involved.has(p.id)) && el('button', { class: 'x', type: 'button', 'aria-label': 'ลบ ' + p.name, onclick: function () {
            hostApi('remove', { id: p.id }).then(sync).catch(fail);
          } }, '×'));
      }));
      if (arrivals) { beep(659, 0, 0.2, 0.1); beep(988, 0.1, 0.3, 0.1); }
    }

    app.replaceChildren(
      garland(),
      topBar(),
      el('div', { class: LOCAL ? 'register solo' : 'register' },
        !LOCAL && el('section', { class: 'card invite' },
            qr,
            el('div', {},
              el('h2', {}, mark('สแกน', 2), ' เพื่อลงทะเบียน'),
              el('p', { class: 'muted' }, 'รหัสห้อง ', codeText),
              link,
              el('button', { class: 'ghost', type: 'button', onclick: function () {
                if (navigator.clipboard) navigator.clipboard.writeText(joinUrl).then(function () { toast('คัดลอกแล้ว'); });
                else prompt('คัดลอกลิงก์นี้', joinUrl);
              } }, 'คัดลอกลิงก์'),
              warn)),
        el('section', { class: 'card' },
            el('h2', {}, 'ลงทะเบียนของขวัญ'),
            el('form', { class: 'add', onsubmit: function (e) {
              e.preventDefault();
              addPeople([{ name: name.value, gift: gift.value }]).then(function (r) {
                if (r.errors.length) return toast(r.errors[0]);
                name.value = gift.value = '';
                name.focus();
              }).catch(fail);
            } },
              el('label', {}, 'ชื่อ', name),
              el('label', {}, 'เบอร์ของขวัญ', gift),
              el('button', { class: 'gold' }, 'เพิ่ม')),
            el('details', {}, el('summary', {}, 'เพิ่มหลายคนพร้อมกัน'), bulk,
              el('button', { class: 'ghost', type: 'button', onclick: function () {
                var people = bulk.value.split('\n').filter(function (l) { return l.trim(); }).map(function (l) { return { name: l }; });
                addPeople(people).then(function (r) {
                  bulk.value = '';
                  toast('เพิ่ม ' + r.added + ' คน' + (r.errors.length ? ' (ข้ามชื่อซ้ำ ' + r.errors.length + ')' : ''));
                }).catch(fail);
              } }, 'เพิ่มทั้งหมด')),
            count, list, start, few,
            el('button', { class: 'link', type: 'button', onclick: function () {
              if (!confirm('ลบห้องนี้ รวมรายชื่อและผลทั้งหมด?')) return;
              var done = function () { forgetRoom(state.code); location.href = HOME; };
              hostApi('wipe').then(done, done);
            } }, 'ลบห้องนี้'))));
    update();
    watch(update);
  }

  /* ---------- step 2: draw ---------- */
  function draw() {
    var label = el('p', { class: 'turn' });
    var roll = el('div', { class: 'roll', 'aria-live': 'polite' });
    var detail = el('p', { class: 'prize-line' });
    var inside = el('i', { class: 'body' });
    var box = el('div', { class: 'gift', 'aria-hidden': 'true', onclick: function () { if (!finished()) go.click(); } }, el('i', { class: 'base' }), inside, el('i', { class: 'front' }), el('i', { class: 'lid' }));
    var stage = el('section', { class: 'stage' }, label, box, roll, detail);
    var go = el('button', { class: 'primary big', type: 'button' });
    var chain = el('ol', { class: 'chain' });
    var count = el('p', { class: 'muted' });
    var undo = el('button', { class: 'ghost', type: 'button', onclick: function () {
      if (rolling) return;
      var what = state.picks.length ? 'ยกเลิกการจับครั้งล่าสุด?' : 'ยกเลิกการสุ่มคนแรก?';
      if (!confirm(what)) return;
      hostApi('lock', { closed: false }).then(function () {
        if (state.picks.length) state.picks.pop(); else state.first = null;
        save(); draw();
      }).catch(fail);
    } }, 'ย้อนหนึ่งครั้ง');

    function name(text) { roll.replaceChildren(letters(text)); }
    function say(node) { node.replaceChildren.apply(node, Array.prototype.slice.call(arguments, 1)); }
    function who(id) { return el('b', { class: 'accent' }, person(id).name); }
    function history(last) {
      chain.replaceChildren.apply(chain, state.picks.map(function (p) {
        var by = person(p.by), got = person(p.got);
        return el('li', { class: p === last ? 'fresh' : '' }, el('b', {}, by.name), ' ได้ของขวัญ ', tag(got.gift), ' จาก ', el('b', {}, got.name));
      }).reverse());
      tally();
    }
    function tally() { count.textContent = 'จับแล้ว ' + state.picks.length + ' จาก ' + state.people.length + ' คน'; }
    // Fetch every box up front, so a colour never appears half drawn.
    ['box-', 'front-', 'lid-'].forEach(function (part) {
      for (var g = 0; g < 5; g++) if (!LOCAL) new Image().src = 'assets/' + part + g + '.webp?v=29';
    });
    function paint(round) {
      var panel = stage.parentNode;
      if (panel) panel.className = 'card center panel p' + (round % 5);
    }
    // Show the situation as it stands. "last" is the pick that was just revealed.
    function show(last) {
      history(last);
      undo.disabled = state.first === null;
      go.disabled = false;
      stage.className = 'stage' + (last || finished() ? ' won' : '');
      // The box keeps its colour while it opens; the next draw brings the next colour.
      paint(state.picks.length - (last || finished() ? 1 : 0));
      inside.textContent = last || finished() ? person(state.picks[state.picks.length - 1].got).gift : '';
      if (state.first === null) {
        label.textContent = 'ใครจะได้จับเป็นคนแรก';
        name('?');
        detail.textContent = 'ผู้ร่วมจับ ' + state.people.length + ' คน';
        go.textContent = 'สุ่มหาคนแรก';
        return;
      }
      if (last) {
        var got = person(last.got);
        say(label, who(last.by), ' จับได้');
        name(got.name);
        say(detail, 'รับของขวัญ', mark('เบอร์ ' + got.gift, 'x'), ' ของ ', who(last.got));
      } else if (finished()) {
        label.textContent = 'จับครบทุกคนแล้ว';
        name('ครบแล้ว');
        detail.textContent = 'ทุกคนได้ของขวัญครบ สุขสันต์วันฉลอง';
      } else {
        label.textContent = 'ตาของ';
        name(person(current()).name);
        detail.textContent = state.picks.length ? '' : 'ได้จับเป็นคนแรก';
      }
      go.textContent = finished() ? 'บันทึกผลเป็น CSV' : person(current()).name + ' จับฉลาก';
    }
    // Names race by, slow down, everything holds its breath for a moment, then the box opens.
    var HUSH = 550;
    function animate(candidates, result, seconds, done) {
      rolling = true;
      go.disabled = undo.disabled = true;
      stage.className = 'stage rolling';
      paint(Math.max(0, state.picks.length - 1));
      inside.textContent = '';
      detail.textContent = '';
      var total = reducedMotion ? 0 : seconds * 1000, end = Date.now() + total;
      var stop = total && play('suspense', (total - HUSH) / 1000);
      function open() {
        if (!stage.isConnected) { rolling = false; return; }
        rolling = false;
        name(result.name);
        play('reveal');
        done();
        burstFrom(box, 60);
      }
      (function step(i) {
        var left = end - Date.now() - HUSH;
        if (!stage.isConnected) { rolling = false; if (stop) stop(); return; }
        if (left <= 0) {
          if (!total) return open();
          stage.classList.add('hush');
          setTimeout(open, HUSH);
          return;
        }
        stage.classList.toggle('peak', left < total * 0.4);
        roll.replaceChildren(el('b', { class: 'tick c' + i % 5 }, candidates[(i + randomInt(candidates.length)) % candidates.length].name));
        play('tick', 1 - left / total);
        var slow = Math.max(0, 1 - left / (total * 0.45));
        setTimeout(function () { step(i + 1); }, Math.min(left, 85 + 400 * slow * slow));
      })(0);
    }
    function drawFirst() {
      var starter = state.people[randomInt(state.people.length)];
      state.first = starter.id;
      save();
      label.textContent = 'กำลังสุ่มคนแรก...';
      animate(state.people, starter, 4.2, function () { show(); });
    }
    function drawNext() {
      var candidates = pool();
      var got = candidates[randomInt(candidates.length)];
      var pick = { by: current(), got: got.id };
      say(label, who(pick.by), ' กำลังจับ...');
      state.picks.push(pick);
      save();
      animate(candidates, got, 6.2, function () { show(pick); if (finished()) finale(); });
    }
    go.addEventListener('click', function () {
      if (rolling) return;
      if (finished()) return download();
      play();
      rolling = true;
      go.disabled = true;
      // Pick up late sign-ups first. Before the chain closes, stop registration so nobody is left outside it.
      sync().then(function () {
        if (state.first !== null && pool()[0].id === state.first) return hostApi('lock', { closed: true }).then(sync);
      }).then(function () {
        // The result is saved before the animation, so a refresh cannot re-roll it.
        rolling = false;
        if (state.first === null) drawFirst(); else drawNext();
      }).catch(function (e) { rolling = false; go.disabled = false; fail(e); });
    });

    var mute = el('button', { class: 'ghost', type: 'button', onclick: function () {
      muted = !muted; if (sound) sound.mute(muted); mute.textContent = muted ? 'เสียง: ปิด' : 'เสียง: เปิด';
    } }, muted ? 'เสียง: ปิด' : 'เสียง: เปิด');

    app.replaceChildren(
      garland(),
      el('header', { class: 'top' },
        el('a', { class: 'brand', href: HOME }, state.name || SITE),
        el('div', { class: 'tools' },
          el('button', { class: 'ghost', type: 'button', onclick: function () { if (!rolling) register(); } }, 'ลงทะเบียน / รายชื่อ'),
          mute,
          el('button', { class: 'ghost', type: 'button', onclick: function () {
            if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen();
          } }, 'เต็มจอ'))),
      el('div', { class: 'play' },
        el('div', { class: 'card center' }, stage, go),
        el('aside', { class: 'card' },
          el('h2', {}, 'สายจับฉลาก'), count, chain,
          el('div', { class: 'row' }, undo,
            el('button', { class: 'ghost', type: 'button', onclick: function () {
              if (rolling || !confirm('ล้างผลแล้วจับใหม่ทั้งหมด? (รายชื่อยังอยู่)')) return;
              hostApi('lock', { closed: false }).then(function () { state.first = null; state.picks = []; save(); draw(); }).catch(fail);
            } }, 'จับใหม่ทั้งหมด')))));
    show();
    watch(tally);
  }

  function download() {
    function cell(v) { // quote, and stop spreadsheet programs from reading a name as a formula
      v = String(v);
      if (/^[=+\-@\t]/.test(v)) v = "'" + v;
      return '"' + v.replace(/"/g, '""') + '"';
    }
    var rows = [['ลำดับ', 'ผู้จับ', 'ได้ของขวัญเบอร์', 'ของใคร']].concat(state.picks.map(function (p, i) {
      return [i + 1, person(p.by).name, person(p.got).gift, person(p.got).name];
    }));
    var url = URL.createObjectURL(new Blob(['\uFEFF' + rows.map(function (r) { return r.map(cell).join(','); }).join('\r\n')], { type: 'text/csv' }));
    el('a', { href: url, download: 'ผลจับฉลาก.csv' }).click();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  /* ---------- guest (phone, opened from the QR code) ---------- */
  function join(code) {
    var slot = 'jabchalak_me_' + code;
    var mine = null, roomName = '';
    try { mine = JSON.parse(localStorage.getItem(slot)); } catch (e) { /* ignore */ }
    function page() {
      app.replaceChildren(garland(), el('section', { class: 'narrow' }, Array.prototype.slice.call(arguments)));
    }
    function done(me, justNow) {
      page(el('h2', {}, 'ลงทะเบียนแล้ว'),
        el('p', { class: 'muted' }, el('b', { class: 'c1' }, me.name), ' · เบอร์ของขวัญของคุณคือ'),
        el('div', { class: 'bignum' }, letters(me.gift)),
        el('p', {}, mark('เขียนเบอร์นี้', 0), ' ติดไว้ที่กล่องของขวัญ แล้วรอจับฉลากได้เลย'),
        el('button', { class: 'link', type: 'button', onclick: form }, 'ลงทะเบียนให้คนอื่น'));
      if (justNow) burstFrom(app.querySelector('.bignum'), 50);
    }
    function form() {
      var name = el('input', { maxlength: 40, required: true, placeholder: 'ชื่อของคุณ', autocomplete: 'name' });
      var gift = el('input', { maxlength: 4, inputmode: 'numeric', class: 'gift-no', placeholder: 'เว้นว่างให้ระบบออกเบอร์ให้' });
      var error = el('p', { class: 'warn', role: 'alert', hidden: true });
      var button = el('button', { class: 'primary big' }, 'ลงทะเบียน');
      page(el('p', { class: 'badge' }, roomName || 'ห้อง ' + code),
        el('h2', {}, 'ลงทะเบียนของขวัญ'),
        el('form', { onsubmit: function (e) {
          e.preventDefault();
          button.disabled = true; error.hidden = true;
          api('join', { code: code, name: name.value, gift: gift.value }).then(function (r) {
            try { localStorage.setItem(slot, JSON.stringify(r.person)); } catch (x) { /* private mode */ }
            done(r.person, true);
          }).catch(function (x) {
            button.disabled = false; error.hidden = false; error.textContent = x.message;
          });
        } }, el('label', {}, 'ชื่อ', name), el('label', {}, 'เบอร์ของขวัญ', gift), error, button));
    }
    api('info', { code: code }).then(function (r) {
      roomName = r.name;
      if (mine) return done(mine);
      if (r.closed) return page(el('h2', {}, 'ปิดรับลงทะเบียนแล้ว'));
      form();
    }).catch(function (e) { page(el('h2', {}, e.message)); });
  }

  if (params.get('c')) join(params.get('c').toUpperCase());
  else if (params.get('r')) {
    var found = loadRoom(params.get('r').toUpperCase());
    if (!found) { location.replace(HOME); return; }
    state = found;
    if (state.started) draw(); else register();
  } else home();
})();
