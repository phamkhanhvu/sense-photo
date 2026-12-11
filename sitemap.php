<?php
// Sơ đồ trang cho công cụ tìm kiếm: chỉ trang các sự kiện (album từng sự kiện giữ kín vì có ảnh khuôn mặt khách).
$raw = @file_get_contents(__DIR__ . '/data/events.json');
$doc = $raw ? json_decode($raw, true) : null;
$ms = is_array($doc) && !empty($doc['updated']) ? (int) $doc['updated'] : time() * 1000;
header('Content-Type: application/xml; charset=utf-8');
echo '<?xml version="1.0" encoding="UTF-8"?>' . "\n";
?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://sensegroup.vn/photo/</loc><lastmod><?= gmdate('Y-m-d\TH:i:s\Z', intdiv($ms, 1000)) ?></lastmod><changefreq>daily</changefreq><priority>0.8</priority></url>
  <url><loc>https://sensegroup.vn/photo/?lang=en</loc><lastmod><?= gmdate('Y-m-d\TH:i:s\Z', intdiv($ms, 1000)) ?></lastmod><changefreq>daily</changefreq><priority>0.6</priority></url>
</urlset>
