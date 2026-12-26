// Stands in for api.php in the single-file version. Same rules, stored in this browser.
window.JC_LOCAL = function (action, data) {
  'use strict';
  var MAX = 300;
  function fail(message, status) { var e = new Error(message); e.status = status || 409; return Promise.reject(e); }
  function read(code) { try { return JSON.parse(localStorage.getItem('jabchalak_db_' + code)); } catch (e) { return null; } }
  function write(code, room) { localStorage.setItem('jabchalak_db_' + code, JSON.stringify(room)); }
  function cleanName(v) { return Array.from(String(v || '').replace(/[\p{C}\s]+/gu, ' ').trim()).slice(0, 40).join(''); }
  function nameKey(v) { return v.replace(/\s+/gu, '').toLowerCase(); }
  function cleanGift(v) {
    v = String(v === undefined || v === null ? '' : v).trim().replace(/[๐-๙]/g, function (d) { return d.charCodeAt(0) - 0x0E50; });
    if (v === '') return '';
    var m = /^0*([1-9]\d{0,3})$/.exec(v);
    return m ? m[1] : null;
  }
  function add(room, p) {
    var name = cleanName(p.name), gift = cleanGift(p.gift), used = {};
    if (!name) return 'ใส่ชื่อก่อนนะ';
    if (gift === null) return 'เบอร์ของขวัญต้องเป็นตัวเลข 1-9999';
    if (room.people.length >= MAX) return 'ลงทะเบียนเต็มแล้ว';
    for (var i = 0; i < room.people.length; i++) {
      if (nameKey(room.people[i].name) === nameKey(name)) return 'ชื่อ “' + name + '” ลงทะเบียนแล้ว';
      used[room.people[i].gift] = true;
    }
    if (gift === '') { var n = 1; while (used[n]) n++; gift = String(n); }
    else if (used[gift]) return 'เบอร์ ' + gift + ' มีคนใช้แล้ว';
    room.people.push({ id: ++room.seq, name: name, gift: gift });
    return null;
  }
  function ok(out) { return Promise.resolve(Object.assign({ ok: true }, out)); }
  try {
    if (action === 'create') {
      var letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', code;
      do {
        code = Array.from(crypto.getRandomValues(new Uint8Array(5)), function (b) { return letters[b % letters.length]; }).join('');
      } while (read(code));
      var name = cleanName(data.name);
      write(code, { name: name, seq: 0, closed: false, people: [] });
      return ok({ code: code, key: 'local', name: name });
    }
    var room = read(data.code);
    if (action === 'wipe') { localStorage.removeItem('jabchalak_db_' + data.code); return ok(); }
    if (!room) return fail('ไม่พบห้องนี้ในเครื่อง', 404);
    if (action === 'info') return ok({ closed: room.closed, name: room.name });
    if (action === 'list') return ok({ people: room.people, closed: room.closed, base: '' });
    var out = {};
    if (action === 'add') {
      if (room.closed) return fail('จับครบแล้ว เพิ่มคนไม่ได้');
      out = { added: 0, errors: [] };
      (data.people || []).slice(0, 500).forEach(function (p) {
        var error = add(room, p);
        if (error) out.errors.push(error); else out.added++;
      });
    } else if (action === 'remove') room.people = room.people.filter(function (p) { return p.id !== data.id; });
    else if (action === 'lock') room.closed = !!data.closed;
    else return fail('ไม่รู้จักคำสั่งนี้');
    write(data.code, room);
    return ok(out);
  } catch (e) {
    return fail('เบราว์เซอร์นี้บันทึกข้อมูลไม่ได้', 500);
  }
};
