<?php
// Room storage: one file per room under data/. No database needed.
// Files start with a PHP exit guard so they cannot be read over HTTP even without .htaccess.

const JC_GUARD = "<?php exit; ?>\n";

function jc_config(): array
{
    static $cfg = null;
    if ($cfg === null) {
        $cfg = require __DIR__ . '/config.default.php';
        if (is_file(__DIR__ . '/../config.php')) {
            $cfg = array_merge($cfg, require __DIR__ . '/../config.php');
        }
    }
    return $cfg;
}

function jc_data_dir(): string
{
    $dir = jc_config()['data_dir'];
    if (!is_dir($dir)) {
        @mkdir($dir, 0775, true);
    }
    return $dir;
}

function jc_room_file(string $code): string
{
    return jc_data_dir() . '/room_' . $code . '.php';
}

function jc_valid_code($code): bool
{
    return is_string($code) && preg_match('/^[A-HJ-NP-Z2-9]{5}$/', $code) === 1;
}

function jc_read_handle($fh): ?array
{
    rewind($fh);
    $raw = stream_get_contents($fh);
    $data = json_decode(substr($raw, strlen(JC_GUARD)), true);
    return is_array($data) ? $data : null;
}

function jc_load(string $code): ?array
{
    $fh = @fopen(jc_room_file($code), 'r');
    if (!$fh) {
        return null;
    }
    flock($fh, LOCK_SH);
    $room = jc_read_handle($fh);
    flock($fh, LOCK_UN);
    fclose($fh);
    if ($room && time() - $room['touched'] > jc_config()['room_ttl']) {
        return null;
    }
    return $room;
}

// Locked read-modify-write. $fn receives the room by reference and returns the response.
function jc_update(string $code, callable $fn)
{
    $fh = @fopen(jc_room_file($code), 'r+');
    if (!$fh) {
        jc_fail('ไม่พบห้องนี้ หรือห้องหมดอายุแล้ว', 404);
    }
    flock($fh, LOCK_EX);
    $room = jc_read_handle($fh);
    if (!$room || time() - $room['touched'] > jc_config()['room_ttl']) {
        jc_fail('ไม่พบห้องนี้ หรือห้องหมดอายุแล้ว', 404);
    }
    $result = $fn($room);
    $room['touched'] = time();
    $room['rev']++;
    ftruncate($fh, 0);
    rewind($fh);
    fwrite($fh, JC_GUARD . json_encode($room, JSON_UNESCAPED_UNICODE));
    fflush($fh);
    flock($fh, LOCK_UN);
    fclose($fh);
    return $result;
}

function jc_create(array $room): string
{
    $abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    for ($try = 0; $try < 20; $try++) {
        $code = '';
        for ($i = 0; $i < 5; $i++) {
            $code .= $abc[random_int(0, strlen($abc) - 1)];
        }
        $fh = @fopen(jc_room_file($code), 'x');
        if ($fh) {
            $room['code'] = $code;
            fwrite($fh, JC_GUARD . json_encode($room, JSON_UNESCAPED_UNICODE));
            fclose($fh);
            return $code;
        }
    }
    jc_fail('สร้างห้องไม่สำเร็จ ตรวจสิทธิ์เขียนของโฟลเดอร์ data', 500);
}

function jc_cleanup(): void
{
    $ttl = jc_config()['room_ttl'];
    foreach (glob(jc_data_dir() . '/{room,rate}_*.php', GLOB_BRACE) ?: [] as $file) {
        if (time() - filemtime($file) > $ttl) {
            @unlink($file);
        }
    }
}

// Simple per-IP limit on room creation.
function jc_rate_limit(): void
{
    $file = jc_data_dir() . '/rate_' . md5($_SERVER['REMOTE_ADDR'] ?? '') . '.php';
    $hits = [];
    if (is_file($file)) {
        $hits = json_decode(substr(file_get_contents($file), strlen(JC_GUARD)), true) ?: [];
    }
    $hits = array_values(array_filter($hits, fn($t) => time() - $t < 3600));
    if (count($hits) >= jc_config()['rooms_per_hour']) {
        jc_fail('สร้างห้องบ่อยเกินไป รอสักครู่แล้วลองใหม่', 429);
    }
    $hits[] = time();
    @file_put_contents($file, JC_GUARD . json_encode($hits), LOCK_EX);
}

function jc_fail(string $message, int $status = 400): never
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode(['ok' => false, 'error' => $message], JSON_UNESCAPED_UNICODE);
    exit;
}
