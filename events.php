<?php
// Trang các sự kiện (sensegroup.vn/photo/), dựng sẵn trên máy chủ để Google và mọi công cụ tìm kiếm đọc được
// cả khi không chạy JavaScript. Trình duyệt sau đó dùng assets/events.js để tìm nhanh theo tên.
// Album từng sự kiện (index.html) vẫn giữ noindex vì có ảnh khuôn mặt khách.
$q = $_GET;
if (isset($q['e']) || isset($q['s'])) { // mã QR cũ dạng /photo/?e=<mã>
    header('Location: index.html?' . http_build_query(array_intersect_key($q, ['e' => 1, 's' => 1])), true, 302);
    exit;
}
$ROOT = 'https://sensegroup.vn/photo/';
$en = ($q['lang'] ?? '') === 'en'; // bản tiếng Anh: /photo/?lang=en
$self = $en ? $ROOT . '?lang=en' : $ROOT;
$raw = @file_get_contents(__DIR__ . '/data/events.json');
$doc = $raw ? json_decode($raw, true) : null;
$list = is_array($doc) && isset($doc['events']) && is_array($doc['events']) ? $doc['events'] : [];
$h = function ($s) { return htmlspecialchars((string) $s, ENT_QUOTES, 'UTF-8'); };
$date = function ($d) use ($en) {
    if (!preg_match('/^(\d{4})-(\d{2})-(\d{2})$/', (string) $d, $m)) return '';
    return $en ? date('F', mktime(0, 0, 0, (int) $m[2], 1)) . ' ' . (int) $m[3] . ', ' . $m[1] : (int) $m[3] . ' tháng ' . (int) $m[2] . ', ' . $m[1];
};
$link = function ($e) use ($ROOT) { return !empty($e['slug']) ? $ROOT . rawurlencode($e['slug']) : $ROOT . 'index.html?e=' . rawurlencode($e['code']); };
$cover = function ($e) use ($ROOT) { return !empty($e['cover']) ? $ROOT . 'data/e/' . rawurlencode($e['code']) . '/t/' . rawurlencode($e['cover']) . '.jpg' : ''; };
$title = $en ? 'Event photos in Da Lat – find yours with a selfie | Sense Group' : 'Ảnh sự kiện Đà Lạt – Tìm ảnh của bạn bằng selfie | Sense Group';
$desc = $en ? 'See and download photos from events and festivals in Da Lat shot by Sense Group: the Flower Festival, concerts, conferences. Type the event name, upload one selfie to find the photos you are in, and download the originals for free.' : 'Xem và tải ảnh các sự kiện, lễ hội ở Đà Lạt do Sense Group chụp: Festival Hoa, đêm nhạc, hội nghị. Gõ tên sự kiện, tải một tấm selfie là lọc ra ảnh có bạn, tải ảnh gốc miễn phí.';
$names = array_slice(array_map(function ($e) { return $e['name']; }, $list), 0, 6);
if ($names) $desc .= ($en ? ' Events: ' : ' Có: ') . implode('; ', $names) . '.';
$ogImg = $list ? $cover($list[0]) : '';
$ld = [
    '@context' => 'https://schema.org', '@type' => 'CollectionPage', 'name' => 'Ảnh sự kiện Sense Group', 'description' => $desc, 'inLanguage' => $en ? 'en' : 'vi', 'url' => $self,
    'publisher' => ['@type' => 'Organization', 'name' => 'Sense Group', 'url' => 'https://www.sensegroup.vn'],
    'mainEntity' => ['@type' => 'ItemList', 'numberOfItems' => count($list), 'itemListElement' => array_map(function ($e, $i) use ($link, $cover) {
        $it = ['@type' => 'ImageGallery', 'name' => $e['name'], 'url' => $link($e), 'numberOfItems' => (int) $e['n']];
        if (!empty($e['date'])) $it['datePublished'] = $e['date'];
        if ($cover($e)) $it['image'] = $cover($e);
        return ['@type' => 'ListItem', 'position' => $i + 1, 'item' => $it];
    }, $list, array_keys($list))],
];
header('Content-Type: text/html; charset=utf-8');
header('Cache-Control: no-cache');
?><!DOCTYPE html>
<html lang="<?= $en ? 'en' : 'vi' ?>">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="index, follow, max-image-preview:large">
<meta name="theme-color" content="#ffffff">
<title><?= $h($title) ?></title>
<meta name="description" content="<?= $h($desc) ?>">
<link rel="canonical" href="<?= $h($self) ?>">
<link rel="alternate" hreflang="vi" href="<?= $h($ROOT) ?>">
<link rel="alternate" hreflang="en" href="<?= $h($ROOT) ?>?lang=en">
<link rel="alternate" hreflang="x-default" href="<?= $h($ROOT) ?>">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Sense Group">
<meta property="og:locale" content="<?= $en ? 'en_US' : 'vi_VN' ?>">
<meta property="og:title" content="<?= $h($title) ?>">
<meta property="og:description" content="<?= $h($desc) ?>">
<meta property="og:url" content="<?= $h($self) ?>">
<?php if ($ogImg): ?><meta property="og:image" content="<?= $h($ogImg) ?>">
<meta name="twitter:card" content="summary_large_image">
<?php endif; ?>
<script type="application/ld+json"><?= json_encode($ld, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_HEX_TAG) ?></script>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=Montserrat:wght@700;800&display=swap" rel="stylesheet">
<link rel="stylesheet" href="assets/events.css?v=2">
</head>
<body class="dir">
<div id="app">
  <header class="hero">
    <div class="hero-in">
      <a class="brand" href="https://www.sensegroup.vn">Sense Group</a>
      <h1><?= $en ? 'Your photos from events in Da Lat' : 'Ảnh của bạn ở các sự kiện Đà Lạt' ?></h1>
      <p class="lead"><?= $en ? 'Type the name of the event you went to. In the album, one selfie is enough to pick out the photos you are in, and download the originals.' : 'Gõ tên sự kiện bạn đã đến. Trong album, một tấm selfie là đủ để lọc ra những ảnh có bạn, tải về đúng bản gốc.' ?></p>
      <p><a href="<?= $h($en ? $ROOT : $ROOT . '?lang=en') ?>" lang="<?= $en ? 'vi' : 'en' ?>"><?= $en ? 'Tiếng Việt' : 'English' ?></a></p>
    </div>
  </header>
  <main class="body">
    <section class="evs" aria-label="Các sự kiện">
<?php foreach ($list as $e): $c = $cover($e); $d = $date($e['date'] ?? ''); ?>
      <a class="ev" href="<?= $h($link($e)) ?>">
        <span class="ev-img"><?php if ($c): ?><img src="<?= $h($c) ?>" alt="Ảnh sự kiện <?= $h($e['name']) ?>" loading="lazy" decoding="async"><?php endif; ?></span>
        <span class="ev-name"><?= $h($e['name']) ?></span>
        <span class="ev-meta"><?php if ($d): ?><span><?= $h($d) ?></span><?php endif; ?><span><?= number_format((int) $e['n'], 0, $en ? '.' : ',', $en ? ',' : '.') . ($en ? ' photos' : ' ảnh') ?></span><?php if (!empty($e['faces'])): ?><span class="ev-face"><?= $en ? 'Searchable by selfie' : 'Tìm được bằng selfie' ?></span><?php endif; ?></span>
      </a>
<?php endforeach; ?>
    </section>
  </main>
  <footer class="foot">
    <p>Ảnh do <a href="https://www.sensegroup.vn">Sense Group</a> chụp tại sự kiện. Không thấy sự kiện của bạn? Quét mã QR ở khu vực chụp ảnh, hoặc hỏi nhân viên Sense.</p>
    <p><a href="privacy.html">Quyền riêng tư</a></p>
  </footer>
</div>
<script type="module">
import { renderDirectory } from './assets/events.js?v=4';
renderDirectory(document.getElementById('app'), new URL('./', location.href).href.replace(/events\.php$/, ''));
</script>
</body>
</html>
