<?php
/**
 * Sense AI Photo — API lưu ảnh sự kiện (chạy trên hosting PHP thường, không cần database).
 * Dữ liệu nằm trong thư mục ../data (không nằm trong git, không bị ghi đè khi deploy).
 */
declare(strict_types=1);

const VERSION = '1.13.0';
const CAP_DEFAULT_GB = 3; // trần dung lượng cho toàn bộ ảnh sự kiện, để không lấn chỗ các website khác trên cùng hosting
const FACE_T = 0.46; // bộ cũ 128 số: khoảng cách tối đa; kết quả còn lọc theo ảnh khớp nhất (xem case 'find')
const ARC_T = 0.30;  // ArcFace 512 số: độ giống cosin tối thiểu để coi là cùng người
const ARC_GAP = 0.18; // ArcFace: chỉ giữ ảnh giống không kém ảnh khớp nhất quá mức này
const GUARD = "<?php http_response_code(404); exit; ?>\n";
define('DATA', dirname(__DIR__) . '/data');

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');
date_default_timezone_set('Asia/Ho_Chi_Minh');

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
function cap_bytes(): int
{
    $c = cfg();
    $gb = is_array($c) ? (float) ($c['capGb'] ?? CAP_DEFAULT_GB) : CAP_DEFAULT_GB;
    return (int) ($gb * 1073741824);
}
/** Tổng dung lượng ảnh của mọi sự kiện đang lưu trên hosting. */
function total_bytes(array $all): int
{
    $sum = 0;
    foreach ($all as $ev) {
        if (isset($ev['bytes'])) { $sum += (int) $ev['bytes']; continue; }
        foreach (photos((string) $ev['code']) as $ph) $sum += (int) ($ph['b'] ?? 0);
    }
    return $sum;
}
function sum_b(array $photos): int
{
    $n = 0;
    foreach ($photos as $ph) $n += (int) ($ph['b'] ?? 0);
    return $n;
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
/** Đường dẫn album theo tên, không trùng sự kiện khác và không đụng tên thư mục của ứng dụng. */
function unique_slug(string $want, string $code, array $all): string
{
    $slug = slugify($want);
    if (strlen($slug) < 2 || in_array($slug, ['api', 'assets', 'data', 'tram', 'index'], true)) {
        $slug = ($slug !== '' ? $slug . '-' : 'album-') . substr($code, 0, 4);
    }
    $taken = array_column($all, 'slug');
    for ($base = $slug, $n = 2; in_array($slug, $taken, true); $n++) $slug = $base . '-' . $n;
    return $slug;
}
/** Sự kiện tạo trước khi có đường dẫn theo tên thì được đặt bù. Đường dẫn cũ ?e=<mã> vẫn chạy. Người gọi phải đang giữ khoá. */
function backfill_slugs(): void
{
    $all = events();
    $changed = false;
    foreach ($all as $k => $ev) {
        if (!empty($ev['slug'])) continue;
        $all[$k]['slug'] = unique_slug((string) $ev['name'], (string) $ev['code'], $all);
        rebuild_album($all[$k], photos((string) $ev['code']));
        $changed = true;
    }
    if ($changed) wr(DATA . '/events.php', $all);
}
/** Chuyển một lần: tìm ảnh bằng selfie nay bật sẵn. Sự kiện đã tạo mà chưa có ảnh nào cũng được bật theo;
 *  sự kiện đã có ảnh thì giữ nguyên, vì ảnh xử lý lúc còn tắt không tìm được bằng selfie. */
function migrate_faces(): void
{
    $c = cfg();
    if (!empty($c['migFaces'])) return;
    $lk = lock();
    $all = events();
    foreach ($all as $k => $ev) {
        $ph = photos((string) $ev['code']);
        if (count($ph) > 0 || !empty($ev['expired']) || !empty($ev['settings']['faces'])) continue;
        $all[$k]['settings'] = clean_settings(array_merge((array) ($ev['settings'] ?? []), ['faces' => true]));
        rebuild_album($all[$k], $ph);
    }
    wr(DATA . '/events.php', $all);
    $c = cfg();
    $c['migFaces'] = 1;
    wr(DATA . '/config.php', $c);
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
    return ['retouch' => 2, 'tone' => true, 'blur' => 2, 'eyes' => true, 'edge' => 2048,
        'logoPos' => 'br', 'logoScale' => 14, 'logoOpacity' => 100,
        'faces' => true, 'share' => '', 'keepDays' => 7, 'promo' => true, 'raw' => false, 'link' => false, 'listed' => true];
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
    $s['faces'] = !empty($in['faces']);
    $s['listed'] = !array_key_exists('listed', $in) || !empty($in['listed']); // hiện trên trang các sự kiện
    $s['link'] = !empty($in['link']); // ảnh đã chỉnh sẵn trên Drive: album liên kết thẳng tới Drive, hosting chỉ giữ ảnh nhỏ
    $s['raw'] = !empty($in['raw']); // đưa ảnh lên nguyên bản: không chỉnh màu, mịn da, logo, khung, không lọc ảnh mờ/nhắm mắt
    $s['promo'] = !array_key_exists('promo', $in) || !empty($in['promo']); // banner tải app DalatEvent trong album
    $share = trim((string) preg_replace('/\s+/u', ' ', (string) ($in['share'] ?? '')));
    $s['share'] = function_exists('mb_substr') ? mb_substr($share, 0, 200, 'UTF-8') : substr($share, 0, 200);
    // bộ màu theo máy chụp: khoá là tên máy ('*' là bộ mặc định cho máy chưa chỉnh riêng)
    $s['looks'] = new stdClass();
    $looks = [];
    foreach ((array) ($in['looks'] ?? []) as $k => $l) {
        $k = (string) $k;
        if (!is_array($l) || count($looks) >= 30) continue;
        if ($k !== '*' && !preg_match('/^[\p{L}\p{N} ._()+#-]{1,60}$/u', $k)) continue;
        $o = ['auto' => !empty($l['auto'])];
        foreach (['exp', 'con', 'hi', 'sh', 'warm', 'tint', 'sat'] as $f) $o[$f] = max(-100, min(100, (int) ($l[$f] ?? 0)));
        $o['skin'] = max(0, min(100, (int) ($l['skin'] ?? 65)));
        $name = trim((string) ($l['name'] ?? ''));
        $o['name'] = function_exists('mb_substr') ? mb_substr($name, 0, 80, 'UTF-8') : substr($name, 0, 80);
        $looks[$k] = $o;
    }
    if ($looks) $s['looks'] = $looks;
    $kd = (int) ($in['keepDays'] ?? 7);
    $s['keepDays'] = in_array($kd, [0, 7, 30, 90], true) ? $kd : 7;
    return $s;
}
/** album.json là file tĩnh khách đọc trực tiếp, nên xem album không tốn PHP. */
function rebuild_album(array $ev, array $photos): void
{
    $list = [];
    foreach ($photos as $ph) {
        if (!empty($ph['hidden'])) continue;
        $row = [(string) $ph['id'], $ph['w'], $ph['h'], $ph['shot']];
        if (!empty($ph['gid'])) $row[] = (string) $ph['gid'];
        $list[] = $row;
    }
    ensure_dir(ev_dir($ev['code']));
    $st = clean_settings($ev['settings'] ?? null);
    $doc = [
        'v' => 1, 'code' => $ev['code'], 'slug' => (string) ($ev['slug'] ?? ''),
        'name' => $ev['name'], 'date' => $ev['date'], 'logo' => (int) ($ev['logo'] ?? 0),
        'faces' => $st['faces'], 'share' => $st['share'], 'promo' => $st['promo'],
        'updated' => (int) round(microtime(true) * 1000), 'photos' => $list,
    ];
    // ảnh liên kết từ Drive: khách tải toàn bộ ảnh gốc thẳng từ thư mục Drive
    if ($st['link'] && !empty($ev['driveSrc'])) $doc['folder'] = (string) $ev['driveSrc'];
    if (!empty($ev['expired'])) { $doc['expired'] = true; $doc['photos'] = []; $doc['faces'] = false; unset($doc['folder']); }
    wr(ev_dir($ev['code']) . '/album.json', $doc, false);
    list_index($ev['code'], $st['listed'] && empty($doc['expired']) && $list ? [
        'code' => $ev['code'], 'slug' => (string) ($ev['slug'] ?? ''), 'name' => $ev['name'], 'date' => $ev['date'],
        'n' => count($list), 'cover' => cover_of($list), 'faces' => $st['faces'], 'updated' => $doc['updated'],
    ] : null);
    // bản theo tên sự kiện, phục vụ đường dẫn /photo/<ten-su-kien>
    if (!empty($ev['slug'])) {
        ensure_dir(DATA . '/s');
        wr(DATA . '/s/' . $ev['slug'] . '.json', $doc, false);
    }
}
/** Ảnh bìa cho trang các sự kiện: ảnh ngang ở khoảng giữa album (thường đẹp hơn ảnh đầu hay cuối buổi). */
function cover_of(array $list): string
{
    $n = count($list);
    for ($k = 0; $k < $n; $k++) {
        $row = $list[(intdiv($n, 3) + $k) % $n];
        if ($row[1] >= $row[2]) return (string) $row[0];
    }
    return (string) $list[intdiv($n, 3)][0];
}

/** Trang các sự kiện đọc data/events.json (công khai): thêm, sửa hoặc gỡ một sự kiện trong đó. */
function list_index(string $code, ?array $entry): void
{
    $f = DATA . '/events.json';
    $cur = is_file($f) ? json_decode((string) @file_get_contents($f), true) : null;
    $items = is_array($cur) && isset($cur['events']) && is_array($cur['events']) ? $cur['events'] : [];
    $items = array_values(array_filter($items, function ($e) use ($code) { return ($e['code'] ?? '') !== $code; }));
    if ($entry) $items[] = $entry;
    usort($items, function ($a, $b) { return [$b['date'], $b['updated']] <=> [$a['date'], $a['updated']]; });
    wr($f, ['v' => 1, 'updated' => (int) round(microtime(true) * 1000), 'events' => $items], false);
}

/** Số ảnh chưa có bản trên Google Drive (chỉ tính khi sự kiện đã nối Drive). */
function drive_left(array $ev, array $photos): int
{
    if (empty($ev['drive'])) return 0;
    $n = 0;
    foreach ($photos as $ph) { if (empty($ph['g'])) $n++; }
    return $n;
}
/** Thời điểm ảnh của sự kiện sẽ tự bị xoá khỏi hosting (0 = không tự xoá). Tính từ lần hoạt động gần nhất. */
function event_expires(array $ev, array $photos): int
{
    $kd = clean_settings($ev['settings'] ?? null)['keepDays'];
    if (!$kd || !empty($ev['expired'])) return 0;
    // Sự kiện đã nối Google Drive mà còn ảnh chưa chép sang: giữ thêm (tối đa 30 ngày) để không mất ảnh.
    if ($kd < 30 && drive_left($ev, $photos) > 0) $kd = 30;
    $last = max((int) strtotime($ev['date'] . ' 23:59:59'), (int) $ev['created']);
    foreach ($photos as $ph) $last = max($last, (int) ($ph['up'] ?? 0));
    return $last + $kd * 86400;
}
/** Xoá ảnh của các sự kiện đã quá hạn lưu. Người gọi phải đang giữ khoá. */
function cleanup_expired(): void
{
    $all = events();
    $changed = false;
    foreach ($all as $k => $ev) {
        $code = (string) $ev['code'];
        $ph = photos($code);
        $exp = event_expires($ev, $ph);
        if (!$exp || $exp > time()) continue;
        $dir = ev_dir($code);
        rrmdir("$dir/f"); rrmdir("$dir/t");
        @unlink("$dir/faces.php"); @unlink("$dir/photos.php");
        $all[$k]['expired'] = time();
        $all[$k]['expiredCount'] = count($ph);
        $all[$k]['bytes'] = 0;
        rebuild_album($all[$k], []);
        $changed = true;
    }
    if ($changed) wr(DATA . '/events.php', $all);
}
function maybe_cleanup(): void
{
    $mark = DATA . '/.cleanup';
    if (is_file($mark) && filemtime($mark) > time() - 3600) return;
    $lk = lock();
    @touch($mark);
    cleanup_expired();
}
function public_event(array $ev, array $photos): array
{
    $bytes = 0; $hidden = 0;
    foreach ($photos as $ph) { $bytes += (int) ($ph['b'] ?? 0); if (!empty($ph['hidden'])) $hidden++; }
    return ['code' => $ev['code'], 'slug' => (string) ($ev['slug'] ?? ''), 'name' => $ev['name'], 'date' => $ev['date'], 'created' => $ev['created'],
        'logo' => (int) ($ev['logo'] ?? 0), 'frameL' => (int) ($ev['frameL'] ?? 0), 'frameP' => (int) ($ev['frameP'] ?? 0),
        'settings' => clean_settings($ev['settings'] ?? null),
        'count' => count($photos), 'hidden' => $hidden, 'bytes' => $bytes,
        'expires' => event_expires($ev, $photos), 'expired' => (int) ($ev['expired'] ?? 0), 'expiredCount' => (int) ($ev['expiredCount'] ?? 0),
        'drive' => isset($ev['drive']) && is_array($ev['drive']) ? $ev['drive'] : null,
        'driveLeft' => drive_left($ev, $photos), 'driveSrc' => (string) ($ev['driveSrc'] ?? '')];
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
        migrate_faces();
        $lk = lock();
        backfill_slugs();
        // chuyển một lần: hạn lưu mặc định cũ 30 ngày → 7 ngày cho các sự kiện đã tạo
        $c = cfg();
        if (empty($c['mig7'])) {
            $all = events();
            foreach ($all as $k => $e) {
                if ((int) ($e['settings']['keepDays'] ?? 30) === 30) $all[$k]['settings']['keepDays'] = 7;
            }
            wr(DATA . '/events.php', $all);
            $c['mig7'] = 1;
            wr(DATA . '/config.php', $c);
        }
        cleanup_expired();
        // lập trang các sự kiện lần đầu cho các album đã có
        if (!is_file(DATA . '/events.json')) foreach (events() as $ev) rebuild_album($ev, photos($ev['code']));
        $list = []; $total = 0;
        foreach (events() as $ev) {
            $pe = public_event($ev, photos($ev['code']));
            $pe['key'] = $ev['key'];
            $total += $pe['bytes'];
            $list[] = $pe;
        }
        usort($list, function ($x, $y) { return $y['created'] <=> $x['created']; });
        $c = cfg();
        out(['ok' => true, 'events' => $list, 'bytes' => $total, 'cap' => cap_bytes(), 'hasGkey' => !empty($c['gkey'])]);

    case 'gkey': // quản trị dán khoá đọc Google Drive (API key đã giới hạn cho sensegroup.vn)
        need_post();
        need_admin();
        $key = trim((string) p('key'));
        if ($key !== '' && !preg_match('/^AIza[0-9A-Za-z_-]{30,60}$/', $key)) fail('Khoá không đúng dạng. Khoá Google bắt đầu bằng "AIza".');
        $lk = lock();
        $c = cfg();
        $c['gkey'] = $key;
        wr(DATA . '/config.php', $c);
        out(['ok' => true, 'hasGkey' => $key !== '']);

    case 'drive_src': // thư mục Google Drive làm nguồn ảnh của sự kiện
        need_post();
        $ev = get_event();
        need_event_access($ev);
        $folder = (string) p('folder');
        if ($folder !== '' && !preg_match('/^[A-Za-z0-9_-]{10,100}$/', $folder)) fail('Thư mục Drive không hợp lệ.');
        $lk = lock();
        $all = events();
        $all[$ev['code']]['driveSrc'] = $folder;
        wr(DATA . '/events.php', $all);
        rebuild_album($all[$ev['code']], photos($ev['code'])); // nút tải toàn bộ trỏ đúng thư mục mới
        out(['ok' => true]);

    case 'cap': // quản trị đặt trần dung lượng ảnh sự kiện
        need_post();
        need_admin();
        $gb = (int) p('gb');
        if (!in_array($gb, [1, 2, 3, 5, 8, 12], true)) fail('Mức giới hạn không hợp lệ.');
        $lk = lock();
        $c = cfg();
        $c['capGb'] = $gb;
        wr(DATA . '/config.php', $c);
        out(['ok' => true, 'cap' => $gb * 1073741824]);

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
            $slug = unique_slug($want !== '' ? $want : $name, $code, $all);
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
        list_index($ev['code'], null);
        out(['ok' => true]);

    case 'event':
        $ev = get_event();
        need_event_access($ev);
        migrate_faces();
        $ev = get_event();
        if (empty($ev['slug'])) {
            $lk = lock();
            backfill_slugs();
            $ev = get_event();
        }
        $ph = photos($ev['code']);
        $pe = public_event($ev, $ph);
        if (is_admin()) $pe['key'] = $ev['key'];
        $c = cfg();
        out(['ok' => true, 'event' => $pe, 'photos' => $ph, 'usage' => ['bytes' => total_bytes(events()), 'cap' => cap_bytes()],
            'gkey' => (string) ($c['gkey'] ?? '')]);

    case 'settings':
        need_post();
        $ev = get_event();
        need_event_access($ev);
        $lk = lock();
        $all = events();
        $new = clean_settings(p('settings', null));
        // chỉ quản trị mới đổi được thời hạn tự xoá ảnh
        if (!is_admin()) $new['keepDays'] = clean_settings($ev['settings'] ?? null)['keepDays'];
        $all[$ev['code']]['settings'] = $new;
        wr(DATA . '/events.php', $all);
        rebuild_album($all[$ev['code']], photos($ev['code']));
        out(['ok' => true, 'settings' => $new]);

    case 'logo':
        need_post();
        $ev = get_event();
        need_event_access($ev);
        $lk = lock();
        $all = events();
        $dir = ev_dir($ev['code']);
        ensure_dir($dir);
        // kind: logo | framel (khung ảnh ngang) | framep (khung ảnh dọc)
        $kinds = ['logo' => ['logo.png', 'logo', 3], 'framel' => ['frame-l.png', 'frameL', 12], 'framep' => ['frame-p.png', 'frameP', 12]];
        $kind = (string) p('kind', 'logo');
        if (!isset($kinds[$kind])) fail('Loại hình không hợp lệ.');
        list($fname, $field, $maxMb) = $kinds[$kind];
        if (p('remove') === '1') {
            @unlink("$dir/$fname");
            $all[$ev['code']][$field] = 0;
        } else {
            $f = $_FILES['logo'] ?? null;
            if ($e = upload_error($f)) fail($e);
            $info = @getimagesize($f['tmp_name']);
            if (!$info || $info[2] !== IMAGETYPE_PNG || $f['size'] > $maxMb * 1048576) fail("Hình phải là ảnh PNG dưới $maxMb MB.");
            if (!move_uploaded_file($f['tmp_name'], "$dir/$fname")) fail('Không lưu được hình.', 500);
            $all[$ev['code']][$field] = time();
        }
        wr(DATA . '/events.php', $all);
        rebuild_album($all[$ev['code']], photos($ev['code']));
        out(['ok' => true, 'field' => $field, 'v' => $all[$ev['code']][$field]]);

    case 'upload':
        need_post();
        $ev = get_event();
        need_event_access($ev);
        if (!empty($ev['expired'])) fail('Sự kiện này đã hết hạn lưu, ảnh đã được xoá. Hãy tạo sự kiện mới.', 410);
        $meta = json_decode((string) ($_POST['meta'] ?? '{}'), true);
        if (!is_array($meta)) $meta = [];
        // ảnh liên kết từ Google Drive: không có ảnh lớn, album mở ảnh thẳng từ Drive
        $gid = (string) ($meta['gid'] ?? '');
        if (!preg_match('/^[A-Za-z0-9_-]{10,100}$/', $gid)) $gid = '';
        $f = $gid === '' ? ($_FILES['photo'] ?? null) : null;
        $t = $_FILES['thumb'] ?? null;
        if ($gid === '' && ($e = upload_error($f))) fail($e);
        if ($e = upload_error($t)) fail($e);
        $ti = @getimagesize($t['tmp_name']);
        if ($gid === '') {
            $fi = @getimagesize($f['tmp_name']);
            if (!$fi || $fi[2] !== IMAGETYPE_JPEG) fail('File tải lên không phải ảnh JPEG.');
            if ($f['size'] > 16 * 1048576) fail('Ảnh quá lớn.');
        } else {
            $fi = [max(1, min(20000, (int) ($meta['w'] ?? 0))), max(1, min(20000, (int) ($meta['h'] ?? 0)))];
            if ($fi[0] <= 1 || $fi[1] <= 1) fail('Thiếu kích thước ảnh.');
            $f = ['size' => 0];
        }
        if (!$ti || $ti[2] !== IMAGETYPE_JPEG) fail('File tải lên không phải ảnh JPEG.');
        if ($t['size'] > 1048576) fail('Ảnh quá lớn.');
        $src = substr((string) ($meta['src'] ?? ''), 0, 300);
        $cam = (string) ($meta['cam'] ?? '');
        if (!preg_match('/^[\p{L}\p{N} ._()+#-]{1,60}$/u', $cam)) $cam = '';
        $camName = function_exists('mb_substr') ? mb_substr((string) ($meta['camName'] ?? ''), 0, 80, 'UTF-8') : '';
        $replace = !empty($meta['replace']);

        $lk = lock();
        $code = $ev['code'];
        $list = photos($code);
        $all = events();
        $cap = cap_bytes();
        if (total_bytes($all) + (int) $f['size'] + (int) $t['size'] > $cap) {
            fail('Ảnh sự kiện đã dùng hết ' . round($cap / 1073741824, 1) . ' GB được phép trên hosting. Tải album cũ về rồi xoá sự kiện cũ, sau đó bấm "Thử lại".', 507);
        }
        $dir = ev_dir($code);
        $old = null;
        if ($src !== '') {
            foreach ($list as $i => $ph) {
                if (($ph['src'] ?? '') !== $src) continue;
                if (!$replace) out(['ok' => true, 'id' => $ph['id'], 'dup' => true]);
                // chỉnh lại ảnh đã đăng: ảnh mới thay ảnh cũ, mang mã mới để máy khách không giữ ảnh cũ trong bộ nhớ đệm
                $old = $ph;
                array_splice($list, $i, 1);
                @unlink("$dir/f/{$ph['id']}.jpg");
                @unlink("$dir/t/{$ph['id']}.jpg");
                if (is_file("$dir/faces.php")) { $fc = rd("$dir/faces.php", []); unset($fc[$ph['id']]); wr("$dir/faces.php", $fc); }
                break;
            }
        }
        ensure_dir($dir); ensure_dir($dir . '/f'); ensure_dir($dir . '/t');
        do { $id = bin2hex(random_bytes(6)); } while (is_file("$dir/f/$id.jpg"));
        if (($gid === '' && !move_uploaded_file($f['tmp_name'], "$dir/f/$id.jpg")) || !move_uploaded_file($t['tmp_name'], "$dir/t/$id.jpg")) {
            @unlink("$dir/f/$id.jpg");
            fail('Máy chủ không lưu được ảnh (có thể hết dung lượng hosting).', 500);
        }
        $flags = [];
        foreach ((array) ($meta['flags'] ?? []) as $fl) { if (in_array($fl, ['blur', 'eyes'], true)) $flags[] = $fl; }
        $shot = (int) ($meta['shot'] ?? 0);
        if ($shot <= 0 || $shot > time() + 86400) $shot = time();
        $list[] = ['id' => $id, 'w' => (int) $fi[0], 'h' => (int) $fi[1], 'shot' => $shot, 'up' => time(),
            'b' => (int) $f['size'] + (int) $t['size'], 'src' => $src,
            'name' => substr(basename((string) ($meta['name'] ?? '')), 0, 120), 'flags' => $flags, 'hidden' => $old ? !empty($old['hidden']) : false,
            'cam' => $cam, 'camName' => $camName];
        // ảnh liên kết: đã nằm trên Drive nên coi như đã chép sang Drive (g)
        if ($gid !== '') { $list[count($list) - 1]['gid'] = $gid; $list[count($list) - 1]['g'] = $gid; }
        wr("$dir/photos.php", $list);
        $all[$code]['bytes'] = sum_b($list);
        wr(DATA . '/events.php', $all);
        // đặc trưng khuôn mặt (128 byte mỗi mặt) để khách tìm ảnh bằng selfie; chỉ lưu khi sự kiện bật tính năng này
        if (clean_settings($ev['settings'] ?? null)['faces']) {
            $fd = [];
            foreach ((array) ($meta['fd'] ?? []) as $b) {
                if (!is_string($b) || strlen($b) > 800) continue;
                $n = strlen((string) base64_decode($b, true));
                if ($n === 128 || $n === 512) $fd[] = $b; // 128: bộ nhận diện cũ; 512: ArcFace
                if (count($fd) >= 40) break;
            }
            if ($fd) {
                $faces = rd("$dir/faces.php", []);
                $faces[$id] = $fd;
                wr("$dir/faces.php", $faces);
            }
        }
        rebuild_album($ev, $list);
        out(['ok' => true, 'id' => $id, 'replaced' => $old ? $old['id'] : null]);

    case 'photos_clear': // xoá hết ảnh trong album, giữ nguyên sự kiện, mã QR và cài đặt
        need_post();
        $ev = get_event();
        need_event_access($ev);
        $lk = lock();
        $code = $ev['code'];
        $dir = ev_dir($code);
        $n = count(photos($code));
        foreach (['f', 't'] as $sub) {
            if (!is_dir("$dir/$sub")) continue;
            foreach (scandir("$dir/$sub") as $f) if (substr($f, -4) === '.jpg') @unlink("$dir/$sub/$f");
        }
        wr("$dir/photos.php", []);
        wr("$dir/faces.php", []);
        $all = events();
        $all[$code]['bytes'] = 0;
        wr(DATA . '/events.php', $all);
        rebuild_album($all[$code], []);
        out(['ok' => true, 'deleted' => $n]);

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
                $faces = rd("$dir/faces.php", []);
                if (isset($faces[$id])) { unset($faces[$id]); wr("$dir/faces.php", $faces); }
            } else {
                $b = body();
                if (array_key_exists('hidden', $b)) $list[$i]['hidden'] = !empty($b['hidden']);
                else $onlyDrive = true;
                // mã file trên Google Drive, để biết ảnh nào đã chép sang Drive
                if (isset($b['g']) && is_string($b['g']) && preg_match('/^[A-Za-z0-9_-]{10,100}$/', $b['g'])) $list[$i]['g'] = $b['g'];
            }
            break;
        }
        if (!$found) fail('Không tìm thấy ảnh.', 404);
        wr("$dir/photos.php", $list);
        if (!empty($onlyDrive)) out(['ok' => true]); // album của khách không đổi, khỏi ghi lại
        $all = events();
        $all[$code]['bytes'] = sum_b($list);
        wr(DATA . '/events.php', $all);
        rebuild_album($ev, $list);
        out(['ok' => true]);

    case 'drive_set': // trạm báo thư mục Google Drive của sự kiện
        need_post();
        $ev = get_event();
        need_event_access($ev);
        $folder = (string) p('folder');
        $link = (string) p('link');
        if (!preg_match('/^[A-Za-z0-9_-]{10,100}$/', $folder) || strpos($link, 'https://drive.google.com/') !== 0 || strlen($link) > 300) fail('Thư mục Drive không hợp lệ.');
        $lk = lock();
        $all = events();
        $all[$ev['code']]['drive'] = ['folder' => $folder, 'link' => $link];
        wr(DATA . '/events.php', $all);
        out(['ok' => true]);

    case 'find': // khách gửi đặc trưng khuôn mặt từ ảnh selfie; dữ liệu khuôn mặt của album không rời máy chủ
        need_post();
        $ev = get_event();
        if (!clean_settings($ev['settings'] ?? null)['faces'] || !empty($ev['expired'])) fail('Sự kiện này chưa bật tìm ảnh bằng selfie.', 403);
        $d = p('d', null);
        $dim = is_array($d) ? count($d) : 0;
        if ($dim !== 128 && $dim !== 512) fail('Dữ liệu khuôn mặt không hợp lệ.');
        $scale = $dim === 512 ? 500 : 200;
        $qv = [];
        foreach ($d as $v) {
            if (!is_numeric($v)) fail('Dữ liệu khuôn mặt không hợp lệ.');
            $qv[] = max(-127, min(127, (int) round(((float) $v) * $scale)));
        }
        $hidden = [];
        foreach (photos($ev['code']) as $ph) { if (!empty($ph['hidden'])) $hidden[(string) $ph['id']] = 1; }
        $faces = rd(ev_dir($ev['code']) . '/faces.php', []);
        $hits = [];
        $withDim = 0; $other = 0;
        $limit = (FACE_T * 200) * (FACE_T * 200);
        foreach ($faces as $id => $list) {
            $id = (string) $id;
            $best = null; $has = false;
            foreach ($list as $b) {
                $raw = (string) base64_decode($b);
                if (strlen($raw) !== $dim) { $other++; continue; }
                $has = true;
                if (isset($hidden[$id])) continue;
                $a = unpack('c' . $dim, $raw);
                if ($dim === 512) {
                    $dot = 0;
                    for ($i = 0; $i < 512; $i++) $dot += $a[$i + 1] * $qv[$i];
                    $sim = $dot / 250000; // 500 × 500
                    if ($best === null || $sim > $best) $best = $sim;
                } else {
                    $sum = 0;
                    for ($i = 0; $i < 128; $i++) { $t = $a[$i + 1] - $qv[$i]; $sum += $t * $t; if ($sum > $limit) break; }
                    if ($best === null || $sum < $best) $best = $sum;
                }
            }
            if ($has) $withDim++;
            if ($best === null) continue;
            if ($dim === 512) { if ($best >= ARC_T) $hits[] = [$id, round($best, 3)]; }
            elseif ($best <= $limit) $hits[] = [$id, round(sqrt($best) / 200, 3)];
        }
        // album chỉ có đặc trưng kiểu khác: báo trang album tính lại selfie bằng bộ tương ứng
        if (!$withDim && $other) out(['ok' => true, 'ids' => [], 'dist' => [], 'photosWithFaces' => 0, 'need' => $dim === 512 ? 128 : 512]);
        if ($dim === 512) {
            usort($hits, function ($x, $y) { return $y[1] <=> $x[1]; });
            // từ 0,40 trở lên (ArcFace) gần như chắc cùng người nên luôn giữ; vùng 0,30–0,40 chỉ giữ khi không kém ảnh khớp nhất quá ARC_GAP
            if ($hits) { $cap = min(0.40, $hits[0][1] - ARC_GAP); $hits = array_values(array_filter($hits, function ($h) use ($cap) { return $h[1] >= $cap; })); }
        } else {
            usort($hits, function ($x, $y) { return $x[1] <=> $y[1]; });
            // chỉ giữ ảnh khớp gần bằng ảnh khớp nhất
            if ($hits) { $cap = $hits[0][1] + 0.12; $hits = array_values(array_filter($hits, function ($h) use ($cap) { return $h[1] <= $cap; })); }
        }
        $faces = array_fill(0, $withDim, 1);
        out(['ok' => true, 'ids' => array_column($hits, 0), 'dist' => array_column($hits, 1), 'photosWithFaces' => count($faces)]);

    case 'hit': // lượt mở album, xem, lưu, chia sẻ do trang album gửi gộp về
        need_post();
        $j = json_decode((string) file_get_contents('php://input'), true);
        $code = is_array($j) ? ($j['e'] ?? '') : '';
        if (!valid_code($code) || !is_dir(ev_dir($code))) out(['ok' => true]);
        $n = [];
        foreach (['open', 'view', 'save', 'share', 'find', 'app'] as $k) {
            $v = (int) ($j['n'][$k] ?? 0);
            if ($v > 0) $n[$k] = min($v, 500);
        }
        $pp = [];
        foreach ((array) ($j['p'] ?? []) as $id => $arr) {
            $id = (string) $id;
            if (!valid_id($id) || !is_array($arr)) continue;
            $pp[$id] = [min(50, max(0, (int) ($arr[0] ?? 0))), min(50, max(0, (int) ($arr[1] ?? 0))), min(50, max(0, (int) ($arr[2] ?? 0)))];
            if (count($pp) >= 200) break;
        }
        $vis = substr((string) preg_replace('/[^a-z0-9]/', '', strtolower((string) ($j['v'] ?? ''))), 0, 16);
        if ($n) {
            $f = ev_dir($code) . '/hits.php';
            if (!is_file($f)) file_put_contents($f, GUARD, LOCK_EX);
            if (filesize($f) < 20 * 1048576) {
                file_put_contents($f, json_encode(['t' => time(), 'v' => $vis, 'n' => $n, 'p' => (object) $pp]) . "\n", FILE_APPEND | LOCK_EX);
            }
        }
        maybe_cleanup();
        out(['ok' => true]);

    case 'report':
        $ev = get_event();
        need_event_access($ev);
        $ph = photos($ev['code']);
        $tot = ['open' => 0, 'view' => 0, 'save' => 0, 'share' => 0, 'find' => 0, 'app' => 0];
        $vis = []; $hours = []; $pp = [];
        $f = ev_dir($ev['code']) . '/hits.php';
        if (is_file($f) && ($h = fopen($f, 'r'))) {
            fgets($h); // dòng chặn truy cập
            while (($line = fgets($h)) !== false) {
                $j = json_decode($line, true);
                if (!is_array($j)) continue;
                if (!empty($j['v'])) $vis[(string) $j['v']] = 1;
                $hk = date('Y-m-d H', (int) ($j['t'] ?? 0));
                foreach ($tot as $k => $_) {
                    $c = (int) ($j['n'][$k] ?? 0);
                    if (!$c) continue;
                    $tot[$k] += $c;
                    if (!isset($hours[$hk])) $hours[$hk] = ['open' => 0, 'view' => 0, 'save' => 0, 'share' => 0, 'find' => 0, 'app' => 0];
                    $hours[$hk][$k] += $c;
                }
                foreach ((array) ($j['p'] ?? []) as $id => $a) {
                    $id = (string) $id;
                    if (!isset($pp[$id])) $pp[$id] = [0, 0, 0];
                    for ($i = 0; $i < 3; $i++) $pp[$id][$i] += (int) ($a[$i] ?? 0);
                }
            }
            fclose($h);
        }
        ksort($hours);
        $hlist = [];
        foreach ($hours as $hk => $c) $hlist[] = ['h' => (string) $hk] + $c;
        $shown = []; $flag = ['blur' => 0, 'eyes' => 0]; $first = 0; $last = 0;
        foreach ($ph as $x) {
            if (empty($x['hidden'])) $shown[(string) $x['id']] = 1;
            foreach ((array) ($x['flags'] ?? []) as $fl) { if (isset($flag[$fl])) $flag[$fl]++; }
            $u = (int) ($x['up'] ?? 0);
            if ($u && (!$first || $u < $first)) $first = $u;
            if ($u > $last) $last = $u;
        }
        $top = [];
        foreach ($pp as $id => $a) {
            if (isset($shown[$id])) $top[] = ['id' => $id, 'view' => $a[0], 'save' => $a[1], 'share' => $a[2]];
        }
        usort($top, function ($x, $y) {
            return [$y['save'] + $y['share'], $y['view']] <=> [$x['save'] + $x['share'], $x['view']];
        });
        $pe = public_event($ev, $ph);
        unset($pe['settings']);
        out(['ok' => true, 'event' => $pe, 'totals' => $tot, 'visitors' => count($vis), 'hours' => $hlist,
            'top' => array_slice($top, 0, 12), 'flagged' => $flag, 'firstUp' => $first, 'lastUp' => $last, 'now' => time()]);

    default:
        fail('Không có chức năng này.', 404);
}
