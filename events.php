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
$raw = @file_get_contents(__DIR__ . '/data/events.json');
$doc = $raw ? json_decode($raw, true) : null;
$list = is_array($doc) && isset($doc['events']) && is_array($doc['events']) ? $doc['events'] : [];
$h = function ($s) { return htmlspecialchars((string) $s, ENT_QUOTES, 'UTF-8'); };
$date = function ($d) { return preg_match('/^(\d{4})-(\d{2})-(\d{2})$/', (string) $d, $m) ? "$m[3].$m[2].$m[1]" : ''; };
$link = function ($e) use ($ROOT) { return !empty($e['slug']) ? $ROOT . rawurlencode($e['slug']) : $ROOT . 'index.html?e=' . rawurlencode($e['code']); };
$cover = function ($e) use ($ROOT) { return !empty($e['cover']) ? $ROOT . 'data/e/' . rawurlencode($e['code']) . '/t/' . rawurlencode($e['cover']) . '.jpg' : ''; };
$title = 'Ảnh sự kiện Đà Lạt – Tìm ảnh của bạn bằng selfie | Sense Group';
$desc = 'Xem và tải ảnh các sự kiện, lễ hội ở Đà Lạt do Sense Group chụp: Festival Hoa, đêm nhạc, hội nghị. Gõ tên sự kiện, tải một tấm selfie là lọc ra ảnh có bạn, tải ảnh gốc miễn phí.';
$names = array_slice(array_map(function ($e) { return $e['name']; }, $list), 0, 6);
if ($names) $desc .= ' Có: ' . implode('; ', $names) . '.';
$ogImg = $list ? $cover($list[0]) : '';
$ld = [
    '@context' => 'https://schema.org', '@type' => 'CollectionPage', 'name' => 'Ảnh sự kiện Sense Group', 'url' => $ROOT,
    'description' => $desc, 'inLanguage' => 'vi',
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
<html lang="vi">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="index, follow, max-image-preview:large">
<meta name="theme-color" content="#ffffff">
<title><?= $h($title) ?></title>
<meta name="description" content="<?= $h($desc) ?>">
<link rel="canonical" href="<?= $h($ROOT) ?>">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Sense Group">
<meta property="og:locale" content="vi_VN">
<meta property="og:title" content="<?= $h($title) ?>">
<meta property="og:description" content="<?= $h($desc) ?>">
<meta property="og:url" content="<?= $h($ROOT) ?>">
<?php if ($ogImg): ?><meta property="og:image" content="<?= $h($ogImg) ?>">
<meta name="twitter:card" content="summary_large_image">
<?php endif; ?>
<script type="application/ld+json"><?= json_encode($ld, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_HEX_TAG) ?></script>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Noto+Serif+Display:ital,wght@0,400;0,500;1,400&display=swap" rel="stylesheet">
<link rel="stylesheet" href="assets/app.css?v=8">
</head>
<body class="album dir">
<div class="stripe"></div>
<main id="app">
  <header class="album-head">
    <div class="invite">
      <h1>Ảnh sự kiện</h1>
      <div class="rule" aria-hidden="true"></div>
      <p class="meta"><span>SENSE GROUP</span><span>ĐÀ LẠT</span></p>
      <p class="hint">Gõ tên sự kiện bạn đã tham dự, mở album rồi bấm "Tìm ảnh có tôi" để lọc ảnh có mình bằng một tấm selfie.</p>
    </div>
  </header>
  <p class="dir-count"><?= count($list) ?> sự kiện</p>
  <section class="evs" aria-label="Các sự kiện">
<?php foreach ($list as $e): $c = $cover($e); $d = $date($e['date'] ?? ''); ?>
    <a class="ev" href="<?= $h($link($e)) ?>">
      <span class="ev-img"><?php if ($c): ?><img src="<?= $h($c) ?>" alt="Ảnh sự kiện <?= $h($e['name']) ?>" loading="lazy" decoding="async"><?php endif; ?></span>
      <span class="ev-body">
        <span class="ev-name"><?= $h($e['name']) ?></span>
        <span class="ev-meta"><?php if ($d): ?><span><?= $d ?></span><?php endif; ?><span><?= number_format((int) $e['n'], 0, ',', '.') ?> ảnh</span></span>
        <?php if (!empty($e['faces'])): ?><span class="ev-tag">Tìm ảnh bằng selfie</span><?php endif; ?>
      </span>
    </a>
<?php endforeach; ?>
  </section>
  <footer class="album-foot">
    <div class="sign" aria-hidden="true"></div>
    <p>Ảnh sự kiện do <a href="https://www.sensegroup.vn">Sense Group</a> thực hiện.</p>
    <p>Không thấy sự kiện của bạn? Bạn quét mã QR tại khu vực chụp ảnh, hoặc hỏi nhân viên Sense.</p>
    <p><a href="privacy.html">Chính sách quyền riêng tư</a></p>
  </footer>
</main>
<script type="module">
import { renderDirectory } from './assets/events.js?v=2';
renderDirectory(document.getElementById('app'), new URL('./', location.href).href.replace(/events\.php$/, ''));
</script>
</body>
</html>
