<?php
require __DIR__ . '/lib/store.php';

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');

function out(array $data = []): never
{
    echo json_encode(['ok' => true] + $data, JSON_UNESCAPED_UNICODE);
    exit;
}

function clean_name($value): string
{
    $value = is_string($value) ? trim(preg_replace('/[\p{C}\s]+/u', ' ', $value) ?? '') : '';
    return mb_substr($value, 0, 40);
}

// Names that differ only in spacing or letter case count as the same person.
function name_key(string $name): string
{
    return mb_strtolower(preg_replace('/\s+/u', '', $name));
}

// Gift numbers are 1-9999; Thai digits and leading zeros are normalised so "๐๗" equals "7".
function clean_gift($value): ?string
{
    $value = trim(is_string($value) || is_int($value) ? (string)$value : '');
    $value = strtr($value, ['๐' => '0', '๑' => '1', '๒' => '2', '๓' => '3', '๔' => '4', '๕' => '5', '๖' => '6', '๗' => '7', '๘' => '8', '๙' => '9']);
    if ($value === '') {
        return '';
    }
    return preg_match('/^0*([1-9]\d{0,3})$/', $value, $m) ? $m[1] : null;
}

// Must run inside jc_update() so two phones cannot take the same name or number.
function add_person(array &$room, $name, $gift): array|string
{
    $name = clean_name($name);
    $gift = clean_gift($gift);
    if ($name === '') {
        return 'ใส่ชื่อก่อนนะ';
    }
    if ($gift === null) {
        return 'เบอร์ของขวัญต้องเป็นตัวเลข 1-9999';
    }
    if (count($room['people']) >= jc_config()['max_members']) {
        return 'ลงทะเบียนเต็มแล้ว';
    }
    $used = [];
    foreach ($room['people'] as $p) {
        if (name_key($p['name']) === name_key($name)) {
            return 'ชื่อ “' . $name . '” ลงทะเบียนแล้ว';
        }
        $used[$p['gift']] = true;
    }
    if ($gift === '') {
        for ($n = 1; isset($used[$n]); $n++);
        $gift = (string)$n;
    } elseif (isset($used[$gift])) {
        return 'เบอร์ ' . $gift . ' มีคนใช้แล้ว';
    }
    $person = ['id' => ++$room['seq'], 'name' => $name, 'gift' => $gift];
    $room['people'][] = $person;
    return $person;
}

// Address for the QR code. Phones cannot open localhost, so use this machine's network address.
function join_base(): string
{
    if (jc_config()['base_url'] !== '') {
        return rtrim(jc_config()['base_url'], '/');
    }
    if (!preg_match('/^(localhost|127(\.\d+){3}|\[::1\])(:\d{1,5})?$/i', $_SERVER['HTTP_HOST'] ?? '', $m)) {
        return '';
    }
    $ip = '';
    // Connecting a UDP socket sends nothing; it only reveals which local address the default route uses.
    $socket = @stream_socket_client('udp://192.0.2.1:53', $errno, $error, 1);
    if ($socket) {
        $ip = preg_replace('/:\d+$/', '', (string)stream_socket_get_name($socket, false));
        fclose($socket);
    }
    $usable = fn($a) => filter_var($a, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4) && !preg_match('/^(0\.|127\.|169\.254\.)/', $a);
    if (!$usable($ip)) {
        $ip = current(array_filter(gethostbynamel(gethostname()) ?: [], $usable)) ?: '';
    }
    if ($ip === '') {
        return '';
    }
    $scheme = !empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off' ? 'https' : 'http';
    return $scheme . '://' . $ip . ($m[3] ?? '') . rtrim(str_replace('\\', '/', dirname($_SERVER['SCRIPT_NAME'])), '/');
}

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    jc_fail('ต้องเรียกแบบ POST', 405);
}
// A custom header forces a CORS preflight, so other websites cannot post here.
if (($_SERVER['HTTP_X_JABCHALAK'] ?? '') !== '1') {
    jc_fail('คำขอไม่ถูกต้อง', 403);
}
$in = json_decode(file_get_contents('php://input', false, null, 0, 100000), true);
if (!is_array($in)) {
    jc_fail('ข้อมูลไม่ถูกต้อง');
}
$action = $in['action'] ?? '';

if ($action === 'create') {
    jc_cleanup();
    jc_rate_limit();
    $key = bin2hex(random_bytes(16));
    $name = clean_name($in['name'] ?? '');
    $code = jc_create(['name' => $name, 'hostKey' => $key, 'touched' => time(), 'rev' => 1, 'seq' => 0, 'closed' => false, 'people' => []]);
    out(['code' => $code, 'key' => $key, 'name' => $name]);
}

$code = strtoupper(is_string($in['code'] ?? null) ? $in['code'] : '');
if (!jc_valid_code($code)) {
    jc_fail('รหัสงานไม่ถูกต้อง');
}
$room = jc_load($code);
if (!$room) {
    jc_fail('ไม่พบงานนี้ หรือหมดอายุแล้ว', 404);
}

// Guests: they can register, but never see the list.
if ($action === 'info') {
    out(['closed' => $room['closed'], 'name' => $room['name'] ?? '']);
}
if ($action === 'join') {
    $result = jc_update($code, function (array &$room) use ($in) {
        if ($room['closed']) {
            return 'ปิดรับลงทะเบียนแล้ว';
        }
        return add_person($room, $in['name'] ?? '', $in['gift'] ?? '');
    });
    if (is_string($result)) {
        jc_fail($result, 409);
    }
    out(['person' => $result]);
}

// Everything below is for the host.
if (!is_string($in['key'] ?? null) || !hash_equals($room['hostKey'], $in['key'])) {
    jc_fail('ไม่มีสิทธิ์จัดการงานนี้', 403);
}

if ($action === 'list') {
    // Reading also keeps the event alive while the host screen is open.
    if (time() - $room['touched'] > 3600) {
        jc_update($code, fn(array &$r) => null);
    }
    out(['people' => $room['people'], 'closed' => $room['closed'], 'base' => join_base()]);
}
if ($action === 'wipe') {
    @unlink(jc_room_file($code));
    out();
}

$result = jc_update($code, function (array &$room) use ($action, $in) {
    switch ($action) {
        case 'add':
            if ($room['closed']) {
                return 'จับครบแล้ว เพิ่มคนไม่ได้';
            }
            $added = 0;
            $errors = [];
            foreach (array_slice((array)($in['people'] ?? []), 0, 500) as $p) {
                $r = add_person($room, $p['name'] ?? '', $p['gift'] ?? '');
                is_string($r) ? $errors[] = $r : $added++;
            }
            return ['added' => $added, 'errors' => $errors];
        case 'remove':
            $room['people'] = array_values(array_filter($room['people'], fn($p) => $p['id'] !== ($in['id'] ?? 0)));
            return [];
        case 'lock':
            $room['closed'] = !empty($in['closed']);
            return [];
    }
    return 'ไม่รู้จักคำสั่งนี้';
});
if (is_string($result)) {
    jc_fail($result, 409);
}
out($result);
