-- Google の利用条件: 無期限に保存できるのは place_id だけ(緯度経度は30日まで)
ALTER TABLE shops DROP COLUMN address;
ALTER TABLE shops DROP COLUMN google_name;
ALTER TABLE shops DROP COLUMN google_status;
