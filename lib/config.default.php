<?php
// Default settings. To change them, copy config.sample.php to config.php and edit that file.
return [
    'base_url'       => '',                       // e.g. http://192.168.1.10/jabchalak (used for the QR code)
    'data_dir'       => __DIR__ . '/../data',
    'room_ttl'       => 604800,                   // seconds of inactivity before an event is deleted
    'rooms_per_hour' => 30,                       // per IP
    'max_members'    => 300,
];
