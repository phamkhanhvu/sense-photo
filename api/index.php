<?php
/**
 * Sense AI Photo — API lưu ảnh sự kiện (chạy trên hosting PHP thường, không cần database).
 * Dữ liệu nằm trong thư mục ../data (không nằm trong git, không bị ghi đè khi deploy).
 */
declare(strict_types=1);

const VERSION = '1.1.0';
const GUARD = "<?php http_response_code(404); exit; ?>\n";
define('DATA', dirname(__DIR__) . '/data');

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');

// ---------- tiện ích ----------
function out(array $d, int $code = 200): void
{
    http_response_code($code);
    echo json_encode($d, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}
function fail(string $msg, int $code = 400): void
{
    out(['ok' => false, 'error' => $msg], $code);
}
function rd(string $f, $def = null)
{
    if (!is_file($f)) return $def;
    $s = (string) file_get_contents($f);
    if (strncmp($s, GUARD, strlen(GUARD)) === 0) $s = substr($s, strlen(GUARD));
    $j = json_decode($s, true);
    return $j === null ? $def : $j;
}
function wr(string $f, $d, bool $guard = true): void
{
    $tmp = $f . '.' . bin2hex(random_bytes(4)) . '.tmp.php';
    $json = json_encode($d, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    if (file_put_contents($tmp, ($guard ? GUARD : '') . $json, LOCK_EX) === false) {
        fail('Máy chủ không ghi được dữ liệu. Kiểm tra quyền ghi của thư mục data.', 500);
    }
    rename($tmp, $f);
}
function ensure_dir(string $d): void
{
    if (!is_dir($d) && !@mkdir($d, 0755, true) && !is_dir($d)) {
        fail('Máy chủ không tạo được thư mục lưu ảnh. Kiểm tra quyền ghi của thư mục photo.', 500);
    }
    if (!is_file($d . '/index.html')) @file_put_contents($d . '/index.html', '');
}
function ensure_data(): void
{
    ensure_dir(DATA);
    if (!is_file(DATA . '/.htaccess')) {
        @file_put_contents(DATA . '/.htaccess',
            "Options -Indexes\n<IfModule mod_authz_core.c>\n<FilesMatch \"\\.(php|tmp|lock)$\">\n  Require all denied\n</FilesMatch>\n</IfModule>\n");
    }
}
function lock()
{
    ensure_data();
    $h = fopen(DATA . '/.lock', 'c');
    if ($h) flock($h, LOCK_EX);
    return $h;
}
function body(): array
{
    static $b = null;
    if ($b !== null) return $b;
    $ct = $_SERVER['CONTENT_TYPE'] ?? '';
    if (stripos($ct, 'application/json') !== false) {
        $b = json_decode((string) file_get_contents('php://input'), true);
        if (!is_array($b)) $b = [];
    } else {
        $b = $_POST;
    }
    return $b;
}
function p(string $k, $def = '')
{
    $b = body();
    if (array_key_exists($k, $b)) return $b[$k];
    return $_GET[$k] ?? $def;
}
function ini_bytes(string $k): int
{
    $v = trim((string) ini_get($k));
    if ($v === '' || $v === '-1') return 0;
    $n = (float) $v;
    $u = strtolower(substr($v, -1));
    if ($u === 'g') $n *= 1073741824; elseif ($u === 'm') $n *= 1048576; elseif ($u === 'k') $n *= 1024;
    return (int) $n;
}
function need_post(): void
{
    if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') fail('Sai phương thức gọi.', 405);
}

// ---------- đăng nhập ----------
function cfg()
{
    static $c = null;
    if ($c === null) $c = rd(DATA . '/config.php', false);
    return $c;
}
function make_token(array $c): string
{
    $p = 'a.' . (time() + 14 * 86400);
    return $p . '.' . hash_hmac('sha256', $p, $c['secret']);
}
function is_admin(): bool
{
    $c = cfg();
    if (!$c) return false;
    $parts = explode('.', (string) ($_SERVER['HTTP_X_AUTH'] ?? ''));
    if (count($parts) !== 3 || $parts[0] !== 'a' || (int) $parts[1] < time()) return false;
    return hash_equals(hash_hmac('sha256', $parts[0] . '.' . $parts[1], $c['secret']), $parts[2]);
}
function need_admin(): void
{
    if (!is_admin()) fail('Cần đăng nhập quản trị.', 401);
}
function client_ip(): string
{
    return (string) ($_SERVER['REMOTE_ADDR'] ?? '0');
}

// ---------- sự kiện ----------
function events(): array
{
    return rd(DATA . '/events.php', []);
}
function valid_code($c): bool
{
    return is_string($c) && preg_match('/^[a-z0-9]{8}$/', $c) === 1;
}
function valid_id($c): bool
{
    return is_string($c) && preg_match('/^[a-f0-9]{12}$/', $c) === 1;
}
function u_len(string $s): int
{
    return function_exists('mb_strlen') ? mb_strlen($s, 'UTF-8') : strlen($s);
}
/** Tên sự kiện → đường dẫn không dấu: "Gala cuối năm 2026" → "gala-cuoi-nam-2026". */
function slugify(string $s): string
{
    $map = [
        'a' => 'àáạảãâầấậẩẫăằắặẳẵÀÁẠẢÃÂẦẤẬẨẪĂẰẮẶẲẴ', 'e' => 'èéẹẻẽêềếệểễÈÉẸẺẼÊỀẾỆỂỄ', 'i' => 'ìíịỉĩÌÍỊỈĨ',
        'o' => 'òóọỏõôồốộổỗơờớợởỡÒÓỌỎÕÔỒỐỘỔỖƠỜỚỢỞỠ', 'u' => 'ùúụủũưừứựửữÙÚỤỦŨƯỪỨỰỬỮ', 'y' => 'ỳýỵỷỹỲÝỴỶỸ', 'd' => 'đĐ',
    ];
    foreach ($map as $to => $chars) {
        $s = str_replace(preg_split('//u', $chars, -1, PREG_SPLIT_NO_EMPTY), $to, $s);
    }
    $s = (string) preg_replace('/[\x{0300}-\x{036f}]/u', '', $s); // dấu rời (chữ gõ kiểu tổ hợp)
    $s = strtolower($s);
    $s = trim((string) preg_replace('/[^a-z0-9]+/', '-', $s), '-');
    return trim(substr($s, 0, 60), '-');
}
function ev_dir(string $code): string
{
    return DATA . '/e/' . $code;
}
function get_event(): array
{
    $code = p('e');
    if (!valid_code($code)) fail('Mã sự kiện không hợp lệ.', 404);
    $all = events();
    if (!isset($all[$code])) fail('Không tìm thấy sự kiện.', 404);
    return $all[$code];
}
/** Quản trị, hoặc người có đường dẫn trạm của đúng sự kiện này. */
function need_event_access(array $ev): void
{
    if (is_admin()) return;
    $k = (string) ($_SERVER['HTTP_X_KEY'] ?? '');
    if ($k !== '' && hash_equals($ev['key'], $k)) return;
    fail('Không có quyền với sự kiện này.', 401);
}
function photos(string $code): array
{
    return rd(ev_dir($code) . '/photos.php', []);
}
function default_settings(): array
{
    return ['retouch' => 2, 'tone' => true, 'blur' => 2, 'eyes' => true, 'edge' => 2560,
        'logoPos' => 'br', 'logoScale' => 14, 'logoOpacity' => 100];
}
function clean_settings($in): array
{
    $s = default_settings();
    if (!is_array($in)) return $s;
    $s['retouch'] = max(0, min(3, (int) ($in['retouch'] ?? 2)));
    $s['blur'] = max(0, min(3, (int) ($in['blur'] ?? 2)));
    $s['tone'] = !empty($in['tone']);
    $s['eyes'] = !empty($in['eyes']);
    $edge = (int) ($in['edge'] ?? 2560);
    $s['edge'] = in_array($edge, [2048, 2560, 3200], true) ? $edge : 2560;
    $pos = (string) ($in['logoPos'] ?? 'br');
    $s['logoPos'] = in_array($pos, ['br', 'bl', 'tr', 'tl'], true) ? $pos : 'br';
    $s['logoScale'] = max(5, min(40, (int) ($in['logoScale'] ?? 14)));
    $s['logoOpacity'] = max(20, min(100, (int) ($in['logoOpacity'] ?? 100)));
    return $s;
}
/** album.json là file tĩnh khách đọc trực tiếp, nên xem album không tốn PHP. */
function rebuild_album(array $ev, array $photos): void
{
    $list = [];
    foreach ($photos as $ph) {
        if (!empty($ph['hidden'])) continue;
        $list[] = [$ph['id'], $ph['w'], $ph['h'], $ph['shot']];
    }
    ensure_dir(ev_dir($ev['code']));
    $doc = [
        'v' => 1, 'code' => $ev['code'], 'slug' => (string) ($ev['slug'] ?? ''),
        'name' => $ev['name'], 'date' => $ev['date'], 'logo' => (int) ($ev['logo'] ?? 0),
        'updated' => (int) round(microtime(true) * 1000), 'photos' => $list,
    ];
    wr(ev_dir($ev['code']) . '/album.json', $doc, false);
    // bản theo tên sự kiện, phục vụ đường dẫn /photo/<ten-su-kien>
    if (!empty($ev['slug'])) {
        ensure_dir(DATA . '/s');
        wr(DATA . '/s/' . $ev['slug'] . '.json', $doc, false);
    }
}
function public_event(array $ev, array $photos): array
{
    $bytes = 0; $hidden = 0;
    foreach ($photos as $ph) { $bytes += (int) ($ph['b'] ?? 0); if (!empty($ph['hidden'])) $hidden++; }
    return ['code' => $ev['code'], 'slug' => (string) ($ev['slug'] ?? ''), 'name' => $ev['name'], 'date' => $ev['date'], 'created' => $ev['created'],
        'logo' => (int) ($ev['logo'] ?? 0), 'settings' => clean_settings($ev['settings'] ?? null),
        'count' => count($photos), 'hidden' => $hidden, 'bytes' => $bytes];
}
function rrmdir(string $d): void
{
    if (!is_dir($d)) return;
    foreach (scandir($d) as $f) {
        if ($f === '.' || $f === '..') continue;
        $path = $d . '/' . $f;
        is_dir($path) ? rrmdir($path) : @unlink($path);
    }
    @rmdir($d);
}
function upload_error(?array $f): ?string
{
    if (!$f) return 'Thiếu file ảnh.';
    switch ($f['error']) {
        case UPLOAD_ERR_OK: return null;
        case UPLOAD_ERR_INI_SIZE:
        case UPLOAD_ERR_FORM_SIZE: return 'Ảnh lớn hơn giới hạn tải lên của máy chủ.';
        default: return 'Máy chủ nhận file bị lỗi (mã ' . $f['error'] . ').';
    }
}

// ---------- định tuyến ----------
$a = (string) ($_GET['a'] ?? '');

// POST vượt post_max_size thì PHP bỏ hết dữ liệu: báo rõ thay vì "thiếu file".
if (($_SERVER['REQUEST_METHOD'] ?? '') === 'POST' && empty($_POST) && empty($_FILES)
    && (int) ($_SERVER['CONTENT_LENGTH'] ?? 0) > 0
    && stripos((string) ($_SERVER['CONTENT_TYPE'] ?? ''), 'multipart/form-data') !== false) {
    fail('Ảnh lớn hơn giới hạn tải lên của máy chủ.', 413);
}

switch ($a) {
    case 'status':
        $limit = min(array_filter([ini_bytes('upload_max_filesize'), ini_bytes('post_max_size')]) ?: [0]);
        $writable = is_dir(DATA) ? is_writable(DATA) : is_writable(dirname(DATA));
        out(['ok' => true, 'version' => VERSION, 'setup' => cfg() !== false, 'admin' => is_admin(),
            'writable' => $writable, 'limit' => $limit]);

    case 'setup':
        need_post();
        $lk = lock();
        if (cfg() !== false) fail('Hệ thống đã được thiết lập. Hãy đăng nhập.', 409);
        $pw = (string) p('password');
        if (strlen($pw) < 8) fail('Mật khẩu cần ít nhất 8 ký tự.');
        $c = ['hash' => password_hash($pw, PASSWORD_DEFAULT), 'secret' => bin2hex(random_bytes(32)), 'created' => time()];
        wr(DATA . '/config.php', $c);
        out(['ok' => true, 'token' => make_token($c)]);

    case 'login':
        need_post();
        $c = cfg();
        if (!$c) fail('Hệ thống chưa được thiết lập.', 409);
        $lk = lock();
        $th = rd(DATA . '/throttle.php', []);
        $ip = client_ip(); $now = time();
        foreach ($th as $k => $v) { if ($v['t'] < $now - 900) unset($th[$k]); }
        if (isset($th[$ip]) && $th[$ip]['n'] >= 8) fail('Nhập sai quá nhiều lần. Thử lại sau 15 phút.', 429);
        if (!password_verify((string) p('password'), $c['hash'])) {
            $th[$ip] = ['n' => ($th[$ip]['n'] ?? 0) + 1, 't' => $now];
            wr(DATA . '/throttle.php', $th);
            fail('Mật khẩu không đúng.', 401);
        }
        unset($th[$ip]);
        wr(DATA . '/throttle.php', $th);
        out(['ok' => true, 'token' => make_token($c)]);

    case 'events':
        need_admin();
        $list = []; $total = 0;
        foreach (events() as $ev) {
            $pe = public_event($ev, photos($ev['code']));
            $pe['key'] = $ev['key'];
            $total += $pe['bytes'];
            $list[] = $pe;
        }
        usort($list, function ($x, $y) { return $y['created'] <=> $x['created']; });
        out(['ok' => true, 'events' => $list, 'bytes' => $total]);

    case 'event_save':
        need_post();
        need_admin();
        $name = trim((string) p('name'));
        $date = (string) p('date');
        if ($name === '' || u_len($name) > 120) fail('Nhập tên sự kiện (tối đa 120 ký tự).');
        if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $date)) fail('Ngày sự kiện không hợp lệ.');
        $lk = lock();
        $all = events();
        $code = p('e');
        if ($code === '' || $code === null) {
            $abc = 'abcdefghjkmnpqrstuvwxyz23456789';
            do {
                $code = '';
                for ($i = 0; $i < 8; $i++) $code .= $abc[random_int(0, strlen($abc) - 1)];
            } while (isset($all[$code]));
            // đường dẫn album theo tên sự kiện (hoặc theo ô người dùng tự sửa), không trùng sự kiện khác
            $want = trim((string) p('slug'));
            $slug = slugify($want !== '' ? $want : $name);
            if (strlen($slug) < 2 || in_array($slug, ['api', 'assets', 'data', 'tram', 'index'], true)) {
                $slug = ($slug !== '' ? $slug . '-' : 'album-') . substr($code, 0, 4);
            }
            $taken = array_column($all, 'slug');
            for ($base = $slug, $n = 2; in_array($slug, $taken, true); $n++) $slug = $base . '-' . $n;
            $all[$code] = ['code' => $code, 'slug' => $slug, 'key' => bin2hex(random_bytes(16)), 'created' => time(),
                'logo' => 0, 'settings' => default_settings()];
        } elseif (!valid_code($code) || !isset($all[$code])) {
            fail('Không tìm thấy sự kiện.', 404);
        }
        $all[$code]['name'] = $name;
        $all[$code]['date'] = $date;
        wr(DATA . '/events.php', $all);
        ensure_dir(DATA . '/e');
        rebuild_album($all[$code], photos($code));
        $pe = public_event($all[$code], photos($code));
        $pe['key'] = $all[$code]['key'];
        out(['ok' => true, 'event' => $pe]);

    case 'event_delete':
        need_post();
        need_admin();
        $ev = get_event();
        $lk = lock();
        $all = events();
        unset($all[$ev['code']]);
        wr(DATA . '/events.php', $all);
        rrmdir(ev_dir($ev['code']));
        if (!empty($ev['slug'])) @unlink(DATA . '/s/' . $ev['slug'] . '.json');
        out(['ok' => true]);

    case 'event':
        $ev = get_event();
        need_event_access($ev);
        $ph = photos($ev['code']);
        $pe = public_event($ev, $ph);
        if (is_admin()) $pe['key'] = $ev['key'];
        out(['ok' => true, 'event' => $pe, 'photos' => $ph]);

    case 'settings':
        need_post();
        $ev = get_event();
        need_event_access($ev);
        $lk = lock();
        $all = events();
        $all[$ev['code']]['settings'] = clean_settings(p('settings', null));
        wr(DATA . '/events.php', $all);
        out(['ok' => true, 'settings' => $all[$ev['code']]['settings']]);

    case 'logo':
        need_post();
        $ev = get_event();
        need_event_access($ev);
        $lk = lock();
        $all = events();
        $dir = ev_dir($ev['code']);
        ensure_dir($dir);
        if (p('remove') === '1') {
            @unlink($dir . '/logo.png');
            $all[$ev['code']]['logo'] = 0;
        } else {
            $f = $_FILES['logo'] ?? null;
            if ($e = upload_error($f)) fail($e);
            $info = @getimagesize($f['tmp_name']);
            if (!$info || $info[2] !== IMAGETYPE_PNG || $f['size'] > 3 * 1048576) fail('Logo phải là ảnh PNG dưới 3 MB.');
            if (!move_uploaded_file($f['tmp_name'], $dir . '/logo.png')) fail('Không lưu được logo.', 500);
            $all[$ev['code']]['logo'] = time();
        }
        wr(DATA . '/events.php', $all);
        rebuild_album($all[$ev['code']], photos($ev['code']));
        out(['ok' => true, 'logo' => $all[$ev['code']]['logo']]);

    case 'upload':
        need_post();
        $ev = get_event();
        need_event_access($ev);
        $f = $_FILES['photo'] ?? null;
        $t = $_FILES['thumb'] ?? null;
        if ($e = upload_error($f)) fail($e);
        if ($e = upload_error($t)) fail($e);
        $fi = @getimagesize($f['tmp_name']);
        $ti = @getimagesize($t['tmp_name']);
        if (!$fi || $fi[2] !== IMAGETYPE_JPEG || !$ti || $ti[2] !== IMAGETYPE_JPEG) fail('File tải lên không phải ảnh JPEG.');
        if ($f['size'] > 16 * 1048576 || $t['size'] > 1048576) fail('Ảnh quá lớn.');
        $meta = json_decode((string) ($_POST['meta'] ?? '{}'), true);
        if (!is_array($meta)) $meta = [];
        $src = substr((string) ($meta['src'] ?? ''), 0, 300);

        $lk = lock();
        $code = $ev['code'];
        $list = photos($code);
        if ($src !== '') {
            foreach ($list as $ph) {
                if (($ph['src'] ?? '') === $src) out(['ok' => true, 'id' => $ph['id'], 'dup' => true]);
            }
        }
        $dir = ev_dir($code);
        ensure_dir($dir); ensure_dir($dir . '/f'); ensure_dir($dir . '/t');
        do { $id = bin2hex(random_bytes(6)); } while (is_file("$dir/f/$id.jpg"));
        if (!move_uploaded_file($f['tmp_name'], "$dir/f/$id.jpg") || !move_uploaded_file($t['tmp_name'], "$dir/t/$id.jpg")) {
            @unlink("$dir/f/$id.jpg");
            fail('Máy chủ không lưu được ảnh (có thể hết dung lượng hosting).', 500);
        }
        $flags = [];
        foreach ((array) ($meta['flags'] ?? []) as $fl) { if (in_array($fl, ['blur', 'eyes'], true)) $flags[] = $fl; }
        $shot = (int) ($meta['shot'] ?? 0);
        if ($shot <= 0 || $shot > time() + 86400) $shot = time();
        $list[] = ['id' => $id, 'w' => (int) $fi[0], 'h' => (int) $fi[1], 'shot' => $shot, 'up' => time(),
            'b' => (int) $f['size'] + (int) $t['size'], 'src' => $src,
            'name' => substr(basename((string) ($meta['name'] ?? '')), 0, 120), 'flags' => $flags, 'hidden' => false];
        wr("$dir/photos.php", $list);
        rebuild_album($ev, $list);
        out(['ok' => true, 'id' => $id]);

    case 'photo_update':
    case 'photo_delete':
        need_post();
        $ev = get_event();
        need_event_access($ev);
        $id = p('id');
        if (!valid_id($id)) fail('Mã ảnh không hợp lệ.');
        $lk = lock();
        $code = $ev['code'];
        $dir = ev_dir($code);
        $list = photos($code);
        $found = false;
        foreach ($list as $i => $ph) {
            if ($ph['id'] !== $id) continue;
            $found = true;
            if ($a === 'photo_delete') {
                @unlink("$dir/f/$id.jpg");
                @unlink("$dir/t/$id.jpg");
                array_splice($list, $i, 1);
            } else {
                $list[$i]['hidden'] = !empty(p('hidden'));
            }
            break;
        }
        if (!$found) fail('Không tìm thấy ảnh.', 404);
        wr("$dir/photos.php", $list);
        rebuild_album($ev, $list);
        out(['ok' => true]);

    default:
        fail('Không có chức năng này.', 404);
}
