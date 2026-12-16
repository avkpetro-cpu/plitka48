<?php
declare(strict_types=1);

/**
 * Read-only gallery for a regular PHP hosting account.
 * Upload photographs to public/works; no database or saved index is needed.
 * AVIF detection depends on the PHP version's getimagesize support.
 */

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store, max-age=0');
header('Pragma: no-cache');
header('X-Content-Type-Options: nosniff');

$method = strtoupper($_SERVER['REQUEST_METHOD'] ?? 'GET');

if ($method !== 'GET' && $method !== 'HEAD') {
    header('Allow: GET, HEAD');
    http_response_code(405);
    echo '{"images":[],"count":0,"error":"Method not allowed"}';
    exit;
}

$directory = dirname(__DIR__) . DIRECTORY_SEPARATOR . 'works';
$images = [];
$allowedTypes = [
    'jpg' => 'image/jpeg',
    'jpeg' => 'image/jpeg',
    'png' => 'image/png',
    'webp' => 'image/webp',
    'avif' => 'image/avif',
];

// The gallery cannot be redirected outside the public directory by a symlink.
$names = !is_link($directory) && is_dir($directory) ? @scandir($directory) : false;

if (is_array($names)) {
    usort($names, static function (string $left, string $right): int {
        $natural = strnatcasecmp($left, $right);
        return $natural !== 0 ? $natural : strcmp($left, $right);
    });

    foreach ($names as $name) {
        if ($name === '' || $name[0] === '.') {
            continue;
        }

        $extension = strtolower(pathinfo($name, PATHINFO_EXTENSION));
        if (!isset($allowedTypes[$extension])) {
            continue;
        }

        $path = $directory . DIRECTORY_SEPARATOR . $name;
        if (is_link($path) || !is_file($path) || !is_readable($path)) {
            continue;
        }

        // Check the file contents, not only its extension. Files being uploaded
        // or files removed during the scan are safely omitted until next time.
        $size = @getimagesize($path);
        if (!is_array($size)
            || ($size[0] ?? 0) < 1
            || ($size[1] ?? 0) < 1
            || ($size['mime'] ?? '') !== $allowedTypes[$extension]
        ) {
            continue;
        }

        $images[] = [
            'src' => 'works/' . rawurlencode($name),
            'alt' => 'Работа Олега',
            'name' => $name,
        ];
    }
}

$body = json_encode(
    ['images' => $images, 'count' => count($images)],
    JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE
);

if ($body === false) {
    http_response_code(500);
    $body = '{"images":[],"count":0,"error":"Could not encode gallery"}';
}

if ($method !== 'HEAD') {
    echo $body;
}
